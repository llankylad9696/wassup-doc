import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {searchProviderPage} from "./provider_clients.mjs";

const TERM_KINDS = new Set(["entity", "place", "period", "collection"]);
const MEDIA_TYPES = new Set(["video", "image", "document"]);
const POLICY_VERSION = "ArchivePullPolicyV1";

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function sha256(value) {
  return crypto.createHash("sha256").update(String(value), "utf8").digest("hex");
}

function validatePolicy(policy) {
  if (!policy || typeof policy !== "object" || policy.schemaVersion !== POLICY_VERSION) throw new TypeError("archive pull policy schemaVersion is invalid");
  for (const [name, value] of [["maxItemsPerProvider", policy.maxItemsPerProvider], ["maxPagesPerQuery", policy.maxPagesPerQuery], ["pageSize", policy.pageSize], ["rawResponseMaxBytes", policy.rawResponseMaxBytes]]) {
    if (!Number.isSafeInteger(value) || value < 1) throw new TypeError(`archive pull policy ${name} must be a positive integer`);
  }
  if (!Array.isArray(policy.providers) || !policy.providers.length || new Set(policy.providers).size !== policy.providers.length || policy.providers.some(id => typeof id !== "string" || !/^[a-z0-9-]+$/.test(id))) {
    throw new TypeError("archive pull policy providers must be an ordered list of unique provider ids");
  }
  if (policy.mediaTypeParams !== undefined) {
    if (!policy.mediaTypeParams || typeof policy.mediaTypeParams !== "object" || Array.isArray(policy.mediaTypeParams)) throw new TypeError("archive pull policy mediaTypeParams must be an object");
    for (const [providerId, providerMediaParams] of Object.entries(policy.mediaTypeParams)) {
      if (!/^[a-z0-9-]+$/.test(providerId) || !providerMediaParams || typeof providerMediaParams !== "object" || Array.isArray(providerMediaParams)) {
        throw new TypeError(`archive pull policy mediaTypeParams provider ${providerId} must map a valid provider id to media types`);
      }
      for (const [mediaType, params] of Object.entries(providerMediaParams)) {
        if (!MEDIA_TYPES.has(mediaType) || !params || typeof params !== "object" || Array.isArray(params) || Object.values(params).some(value => typeof value !== "string")) {
          throw new TypeError(`archive pull policy mediaTypeParams ${providerId}.${mediaType} must contain string query parameters`);
        }
      }
    }
  }
  if (!policy.templates || typeof policy.templates !== "object" || Array.isArray(policy.templates)) throw new TypeError("archive pull policy templates are required");
  for (const providerId of policy.providers) {
    const providerTemplates = policy.templates[providerId];
    if (!providerTemplates || typeof providerTemplates !== "object" || Array.isArray(providerTemplates)) throw new TypeError(`archive pull policy templates are missing ${providerId}`);
    for (const kind of TERM_KINDS) {
      const params = providerTemplates[kind];
      if (!params || typeof params !== "object" || Array.isArray(params) || !Object.keys(params).length || Object.values(params).some(value => typeof value !== "string")) {
        throw new TypeError(`archive pull policy template ${providerId}.${kind} must contain string query parameters`);
      }
    }
  }
}

function normalizeTerms(terms) {
  if (!Array.isArray(terms)) throw new TypeError("archive pull terms must be an array");
  return terms.map((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new TypeError(`archive pull term ${index} must be an object`);
    const term = String(entry.term ?? "").trim().replace(/\s+/g, " ");
    const kind = String(entry.kind ?? "");
    if (!term || !TERM_KINDS.has(kind)) throw new TypeError(`archive pull term ${index} requires a nonempty term and supported kind`);
    const hasFrom = entry.from !== undefined && entry.from !== null && String(entry.from).trim() !== "";
    const hasTo = entry.to !== undefined && entry.to !== null && String(entry.to).trim() !== "";
    if (hasFrom !== hasTo) throw new TypeError(`archive pull term ${index} must provide both from and to`);
    let from;
    let to;
    if (hasFrom) {
      from = String(entry.from).trim();
      to = String(entry.to).trim();
      if (!/^\d{1,4}$/.test(from) || !/^\d{1,4}$/.test(to) || Number(from) > Number(to)) throw new TypeError(`archive pull term ${index} has an invalid year range`);
    }
    const hasRecordGroup = entry.recordGroupNumber !== undefined && entry.recordGroupNumber !== null && String(entry.recordGroupNumber).trim() !== "";
    if (hasRecordGroup && kind !== "collection") throw new TypeError(`archive pull term ${index} may use recordGroupNumber only for a collection`);
    const normalized = {...entry, term, kind};
    if (hasFrom) Object.assign(normalized, {from, to});
    else { delete normalized.from; delete normalized.to; }
    if (hasRecordGroup) normalized.recordGroupNumber = String(entry.recordGroupNumber).trim();
    else delete normalized.recordGroupNumber;
    return normalized;
  });
}

function phraseContent(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/"/g, "\\\"");
}

function renderParams(providerId, term) {
  const providerTemplate = term.policyTemplates?.[providerId]?.[term.kind];
  if (!providerTemplate) throw new TypeError(`archive pull template is missing ${providerId}.${term.kind}`);
  const phrase = phraseContent(term.term);
  const params = {};
  for (const [name, template] of Object.entries(providerTemplate)) params[name] = template.replaceAll("<t>", phrase);
  if (providerId === "internet-archive" && term.from !== undefined) params.q += ` AND year:[${term.from} TO ${term.to}]`;
  if (providerId === "nara" && term.kind === "collection" && term.recordGroupNumber) params.recordGroupNumber = term.recordGroupNumber;
  return params;
}

function buildQueryPlan({terms, policy, mediaTypes = ["video", "image", "document"]} = {}) {
  validatePolicy(policy);
  const normalizedTerms = normalizeTerms(terms);
  if (!Array.isArray(mediaTypes) || mediaTypes.some(type => !MEDIA_TYPES.has(type))) throw new TypeError("archive pull mediaTypes must contain only video, image, or document");
  const orderedMediaTypes = [...new Set(mediaTypes)];
  const queryById = new Map();
  for (const providerId of policy.providers) {
    for (const mediaType of orderedMediaTypes) {
      for (const normalizedTerm of normalizedTerms) {
        const term = {...normalizedTerm, policyTemplates: policy.templates};
        const params = {...renderParams(providerId, term), ...(policy.mediaTypeParams?.[providerId]?.[mediaType] || {})};
        const queryId = sha256(`${providerId}\0${mediaType}\0${canonicalJson(params)}`);
        let entry = queryById.get(queryId);
        if (!entry) {
          entry = {query: {queryId, providerId, mediaType, nativeQuery: {params}}, termRecords: []};
          queryById.set(queryId, entry);
        }
        entry.termRecords.push(normalizedTerm);
      }
    }
  }
  return [...queryById.values()];
}

export function buildPullQueries({terms, policy, mediaTypes = ["video", "image", "document"]} = {}) {
  return buildQueryPlan({terms, policy, mediaTypes}).map(entry => entry.query);
}

function safeError(error, env = {}) {
  let code = String(error?.code || "PROVIDER_ERROR");
  let message = String(error?.message || error || "provider request failed");
  const secrets = Object.values(env || {}).filter(value => typeof value === "string" && value.length >= 4).sort((a, b) => b.length - a.length);
  for (const secret of secrets) {
    code = code.split(secret).join("[redacted]");
    message = message.split(secret).join("[redacted]");
  }
  message = message.replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [redacted]")
    .replace(/([?&](?:api[_-]?key|access[_-]?token|token|key)=)[^&\s]+/gi, "$1[redacted]")
    .slice(0, 1000);
  return {code: code.slice(0, 120), message};
}

function assertInsideRoot(root, target, label) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  if (!relative || relative === ".") return path.resolve(target);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error(`${label} must stay inside root`);
  return path.resolve(target);
}

function byteLength(value) {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

function boundedRawResult(result, maxBytes) {
  const exact = JSON.stringify(result);
  if (Buffer.byteLength(exact, "utf8") <= maxBytes) return exact;
  const sourceCandidates = Array.isArray(result?.candidates) ? result.candidates : [];
  const partial = {
    truncated: true,
    ...(result?.rawResponseHash ? {rawResponseHash: result.rawResponseHash} : {}),
    ...(result?.responseShape ? {responseShape: result.responseShape} : {}),
    ...(Number.isFinite(Number(result?.totalAvailable)) ? {totalAvailable: Number(result.totalAvailable)} : {}),
    ...(result?.page && typeof result.page === "object" ? {page: result.page} : {}),
    ...(result?.paginationContract && typeof result.paginationContract === "object" ? {paginationContract: result.paginationContract} : {}),
    candidates: [],
  };
  if (byteLength(partial) > maxBytes) {
    delete partial.paginationContract;
    delete partial.page;
    delete partial.responseShape;
    delete partial.totalAvailable;
  }
  if (byteLength(partial) > maxBytes) {
    const minimal = {truncated: true, candidates: []};
    if (byteLength(minimal) > maxBytes) throw new Error("rawResponseMaxBytes is too small for the truncation marker");
    return JSON.stringify(minimal);
  }
  for (const candidate of sourceCandidates) {
    partial.candidates.push(candidate);
    if (byteLength(partial) > maxBytes) partial.candidates.pop();
    else continue;
    break;
  }
  return JSON.stringify(partial);
}

function itemIdentity(candidate, providerId) {
  const recordId = candidate?.providerRecordId
    ?? candidate?.providerItemId
    ?? candidate?.candidateV2?.providerItemId
    ?? candidate?.candidateId
    ?? candidate?.candidateV2?.candidateId
    ?? candidate?.id;
  if (typeof recordId !== "string" && typeof recordId !== "number") return null;
  const normalized = String(recordId).trim();
  return normalized ? `${providerId}\0${normalized}` : null;
}

function nextCursor(result) {
  const value = result?.page?.nextCursor ?? result?.paginationContract?.cursor ?? result?.next ?? null;
  return value === "" ? null : value;
}

function activeEpisodeId(root) {
  const file = path.join(root, "build", "production_mode.json");
  if (!fs.existsSync(file)) return null;
  try {
    const mode = JSON.parse(fs.readFileSync(file, "utf8"));
    const value = mode.episodeId ?? mode.episode ?? mode.activeEpisodeId ?? mode.production?.episodeId ?? null;
    return typeof value === "string" && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

export async function pullArchive({root = process.cwd(), terms, policy, env = process.env, searchPage = searchProviderPage, rawDir, budget} = {}) {
  void budget;
  const base = path.resolve(root);
  const normalizedTerms = normalizeTerms(terms);
  const plan = buildQueryPlan({terms: normalizedTerms, policy});
  if (typeof searchPage !== "function") throw new TypeError("archive pull searchPage must be a function");
  if (!rawDir) throw new TypeError("archive pull rawDir is required");
  const rawRoot = assertInsideRoot(base, path.isAbsolute(rawDir) ? rawDir : path.join(base, rawDir), "rawDir");
  const queries = [];
  const itemByIdentity = new Map();
  const providerItemCounts = new Map(policy.providers.map(providerId => [providerId, new Set()]));
  for (const {query, termRecords} of plan) {
    const record = {...query, pages: 0, items: 0, totalAvailable: 0, error: null};
    const queryItemIds = new Set();
    const providerIds = providerItemCounts.get(query.providerId);
    const searchTerm = termRecords[0]?.term || "";
    const matchedTerms = [...new Set(termRecords.map(row => row.term))];
    let cursor = null;
    const cursors = new Set();
    let stopped = false;
    while (record.pages < policy.maxPagesPerQuery && providerIds.size < policy.maxItemsPerProvider && !stopped) {
      let pageResult;
      try {
        pageResult = await searchPage(query.providerId, searchTerm, {
          limit: policy.pageSize,
          mediaType: query.mediaType,
          env,
          root: base,
          nativeQuery: query.nativeQuery,
          cursor,
          queryKind: "archival",
          requirementId: query.queryId,
          item: {id: query.queryId, name: searchTerm, mediaType: query.mediaType},
          episodeId: activeEpisodeId(base),
          disableProviderCache: true,
        });
        if (!pageResult || typeof pageResult !== "object" || !Array.isArray(pageResult.candidates)) throw Object.assign(new Error("provider page is missing normalized candidates"), {code: "PROVIDER_SHAPE_ERROR"});
        record.pages++;
        const available = Number(pageResult.totalAvailable);
        if (Number.isFinite(available) && available >= 0) record.totalAvailable = Math.max(record.totalAvailable, Math.floor(available));
        const providerRawDir = path.join(rawRoot, query.providerId);
        fs.mkdirSync(providerRawDir, {recursive: true});
        const rawPath = path.join(providerRawDir, `${query.queryId}-p${record.pages}.json`);
        const rawJson = boundedRawResult(pageResult, policy.rawResponseMaxBytes);
        fs.writeFileSync(rawPath, rawJson, "utf8");
        for (const candidate of pageResult.candidates) {
          const identity = itemIdentity(candidate, query.providerId);
          if (!identity) throw Object.assign(new Error("provider candidate is missing providerRecordId/candidateId identity"), {code: "PROVIDER_SHAPE_ERROR"});
          queryItemIds.add(identity);
          if (providerIds.has(identity)) {
            const prior = itemByIdentity.get(identity);
            prior.matchedTerms = [...new Set([...prior.matchedTerms, ...matchedTerms])];
            prior.queryIds = [...new Set([...prior.queryIds, query.queryId])];
            continue;
          }
          if (providerIds.size >= policy.maxItemsPerProvider) break;
          providerIds.add(identity);
          itemByIdentity.set(identity, {...candidate, matchedTerms: [...matchedTerms], queryIds: [query.queryId]});
        }
        record.items = queryItemIds.size;
        const following = nextCursor(pageResult);
        if (following === null || following === undefined) stopped = true;
        else if (String(following) === String(cursor) || cursors.has(String(following))) {
          // A repeated cursor is the provider's end of results, not a failure (2026-10-20 live probe: commons-agency, nasa-svs).
          record.note = "cursor-repeat-end";
          stopped = true;
        } else {
          cursors.add(String(following));
          cursor = following;
        }
      } catch (error) {
        record.error = safeError(error, env);
        stopped = true;
      }
    }
    queries.push(record);
  }
  const pull = {
    schemaVersion: "ArchivePullV1",
    episodeId: activeEpisodeId(base),
    createdAt: new Date().toISOString(),
    policyHash: sha256(canonicalJson(policy)),
    terms: normalizedTerms.map(({policyTemplates, ...term}) => term),
    queries,
    items: [...itemByIdentity.values()],
    summary: {providers: {}, notes: []},
  };
  pull.summary = summarizePull(pull);
  return pull;
}

export function summarizePull(pull) {
  if (!pull || !Array.isArray(pull.queries) || !Array.isArray(pull.items)) throw new TypeError("archive pull summary requires queries and items arrays");
  const providerIds = [...new Set(pull.queries.map(row => row.providerId).filter(Boolean))];
  const providers = {};
  for (const providerId of providerIds) {
    const providerQueries = pull.queries.filter(row => row.providerId === providerId);
    const providerItems = pull.items.filter(row => row.providerId === providerId || row.candidateV2?.providerId === providerId);
    const mediaCounts = {video: 0, image: 0, document: 0};
    const rightsBasis = {};
    for (const item of providerItems) {
      const mediaType = item.mediaType || item.candidateV2?.mediaType;
      if (Object.hasOwn(mediaCounts, mediaType)) mediaCounts[mediaType]++;
      const basis = item.rightsBasis ?? item.candidateV2?.rights?.basis ?? item.rights?.basis ?? item.rightsStatus ?? item.license ?? "unknown";
      const key = typeof basis === "string" && basis.trim() ? basis.trim() : "unknown";
      rightsBasis[key] = (rightsBasis[key] || 0) + 1;
    }
    providers[providerId] = {
      queries: providerQueries.length,
      items: providerItems.length,
      ...mediaCounts,
      rightsBasis,
      errors: providerQueries.filter(row => row.error).length,
    };
  }
  return {providers, notes: Array.isArray(pull.summary?.notes) ? pull.summary.notes : []};
}
