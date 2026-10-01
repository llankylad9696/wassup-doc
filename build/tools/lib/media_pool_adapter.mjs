import crypto from "node:crypto";
import {candidateBatchPoolBinding} from "./batch_hash.mjs";
import {mediaTypeFallbackLadder} from "./sourcing_policy.mjs";
import {
  EMPTY_PLACEMENT_HASH,
  FLOW_IDS,
  MAX_ITEMS_PER_REQUEST,
  OVERFLOW_CANDIDATE_ORDERING,
  SLICE_ORDERING,
  computePoolHash,
  computeSliceSha256,
  hashCanonical,
  resolveMediaFlow,
} from "./media_flow_identity.mjs";

const SHA256 = /^[a-f0-9]{64}$/;
const PROJECTION_FIELDS = Object.freeze([
  "flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256",
  "coverageProjectionVersion", "coverageEntities", "coverageEntitiesSha256",
]);
const cmp = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const uniqueSorted = values => [...new Set(values)].sort(cmp);
const sha = value => crypto.createHash("sha256").update(String(value)).digest("hex");

function requireText(value, label) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(`${label} must be non-empty text`);
  return value.trim();
}

function requireHash(value, label) {
  if (!SHA256.test(String(value || ""))) throw new TypeError(`${label} must be lowercase SHA-256 hex`);
  return value;
}

function flowSelection(plan) {
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) throw new TypeError("S12 requires a media plan object");
  const selection = Object.hasOwn(plan, "flowId")
    ? resolveMediaFlow({requestedFlowId: plan.flowId})
    : resolveMediaFlow();
  if (!selection.ok) {
    const error = new Error(selection.reason.message);
    error.code = selection.code;
    error.reason = selection.reason;
    throw error;
  }
  return selection;
}

/** Resolve the frozen S12 flow. Omitted flow identity remains the exact legacy route. */
export function selectS12Flow(plan) {
  return flowSelection(plan).flowId;
}

/** Route through the existing legacy producer unless pool-first was explicitly selected. */
export async function dispatchS12CandidateFlow({plan, legacy, pool} = {}) {
  if (typeof legacy !== "function" || typeof pool !== "function") throw new TypeError("S12 requires both candidate-flow handlers");
  const flowId = selectS12Flow(plan);
  return flowId === FLOW_IDS.LEGACY ? legacy() : pool();
}

function sourcePlanFor(plan) {
  const source = structuredClone(plan);
  for (const field of PROJECTION_FIELDS) delete source[field];
  source.flowId = FLOW_IDS.POOL_FIRST;
  return source;
}

/** Validate the deterministic W102 projection without changing the W101 selector. */
export function validatePoolPlan(plan) {
  if (!plan || plan.flowId !== FLOW_IDS.POOL_FIRST) throw new Error("pool-first S12 requires an explicitly pool-first S09 plan");
  if (!/^EP\d{3}$/i.test(String(plan.episode || ""))) throw new Error("pool-first S12 requires the active episode identity from the plan");
  for (const field of ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageEntitiesSha256"]) requireHash(plan[field], `plan.${field}`);
  if (!Number.isInteger(plan.coverageProjectionVersion) || plan.coverageProjectionVersion < 1) throw new Error("pool-first S12 requires a positive coverageProjectionVersion");
  if (!Array.isArray(plan.items) || plan.items.length === 0) throw new Error("pool-first S12 requires the retained schema-v3 slot items");
  if (!Array.isArray(plan.coverageEntities) || plan.coverageEntities.length === 0) throw new Error("pool-first S12 requires coverageEntities");
  if (hashCanonical(plan.coverageEntities) !== plan.coverageEntitiesSha256) throw new Error("pool-first S12 coverageEntitiesSha256 is stale");
  if (hashCanonical(sourcePlanFor(plan)) !== plan.sourcePlanSha256) throw new Error("pool-first S12 sourcePlanSha256 is stale");

  const slotByAllocation = new Map();
  for (const item of plan.items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("pool-first S12 found a malformed schema-v3 slot");
    const allocationId = requireText(item.allocationId, "slot.allocationId");
    if (!slotByAllocation.has(allocationId)) slotByAllocation.set(allocationId, []);
    slotByAllocation.get(allocationId).push(item);
  }
  const seenEntities = new Set();
  let priorEntityId = null;
  for (const entity of plan.coverageEntities) {
    const entityId = requireText(entity?.entityId, "coverageEntities.entityId");
    if (seenEntities.has(entityId)) throw new Error(`duplicate coverage entity ${entityId}`);
    if (priorEntityId !== null && entityId <= priorEntityId) throw new Error("coverageEntities must be sorted by entityId");
    seenEntities.add(entityId);
    priorEntityId = entityId;
    if (!Array.isArray(entity.allocationIds) || entity.allocationIds.length === 0) throw new Error(`coverage entity ${entityId} has no allocation aliases`);
    if (new Set(entity.allocationIds).size !== entity.allocationIds.length) throw new Error(`coverage entity ${entityId} repeats an allocation alias`);
    for (const allocationId of entity.allocationIds) if (!slotByAllocation.has(allocationId)) throw new Error(`coverage entity ${entityId} references unknown allocation ${allocationId}`);
  }
  return {slotByAllocation, entitiesById: new Map(plan.coverageEntities.map(entity => [entity.entityId, entity]))};
}

/** Produce a metadata-only seed inventory; S12 itself owns pool acquisition. */
export function createPoolCoverageInventory(plan) {
  validatePoolPlan(plan);
  const entities = Object.fromEntries(plan.coverageEntities.map(entity => [entity.entityId, {
    entityId: entity.entityId,
    type: entity.type,
    normalizedLabel: entity.normalizedLabel,
    priority: entity.priority,
    evidenceClass: entity.evidenceClass,
    sourceIds: [...entity.sourceIds],
    claimIds: [...entity.claimIds],
    beatIds: [...entity.beatIds],
    allocationIds: [...entity.allocationIds],
  }]));
  return {
    schemaVersion: 2,
    episode: plan.episode,
    flowId: FLOW_IDS.POOL_FIRST,
    flowIdentitySha256: plan.flowIdentitySha256,
    sourcePlanSha256: plan.sourcePlanSha256,
    sourceLedgerSha256: plan.sourceLedgerSha256,
    coverageEntitiesSha256: plan.coverageEntitiesSha256,
    entities,
  };
}

function normalizedSearchText(value) {
  return String(value || "").normalize("NFKC").replace(/\s+/g, " ").trim();
}

function sourceQueries(provider, slot, pass, queryJobsForSlot) {
  const rows = queryJobsForSlot
    ? queryJobsForSlot(provider, slot, pass)
    : (pass.queries || []).map(query => ({query, queryPass: pass.pass, queryRole: pass.role}));
  if (!Array.isArray(rows)) throw new TypeError("provider query shaper must return an array");
  return rows.map(row => {
    if (!row || typeof row !== "object") throw new TypeError("provider query shaper returned a malformed row");
    const rawQuery = requireText(row.query, "provider query");
    const label = requireText(slot.__coverageEntityLabel, "coverage entity label");
    const query = normalizedSearchText(row.queryRole === "narrative-stock-context" ? rawQuery : `${label} ${rawQuery}`);
    const queryPass = Number(row.queryPass ?? pass.pass);
    if (!Number.isInteger(queryPass) || queryPass < 1) throw new TypeError("provider query pass must be a positive integer");
    const queryRole = requireText(row.queryRole || pass.role, "provider query role");
    return {...row, query, queryPass, queryRole};
  });
}

/** Build sorted entity/media/provider/pass requests and retain each originating allocation. */
export function buildPoolSearchJobs({plan, providersFor, queryJobsForSlot, isApiSlot = () => true, maxResults = 80} = {}) {
  const {slotByAllocation} = validatePoolPlan(plan);
  if (typeof providersFor !== "function") throw new TypeError("pool-first S12 requires a provider resolver");
  const itemLimit = Number(maxResults);
  if (!Number.isInteger(itemLimit) || itemLimit < 1 || itemLimit > MAX_ITEMS_PER_REQUEST) throw new RangeError(`pool-first request limit must be between 1 and ${MAX_ITEMS_PER_REQUEST}`);

  const matrix = new Map();
  for (const entity of plan.coverageEntities) {
    const linkedSlots = entity.allocationIds.flatMap(allocationId => slotByAllocation.get(allocationId) || []).filter(isApiSlot);
    if (!linkedSlots.length) continue;
    const mediaTypes = uniqueSorted(linkedSlots.flatMap(slot => {
      const primary = requireText(slot.mediaType, `slot ${slot.name || slot.allocationId}.mediaType`);
      return [primary, ...mediaTypeFallbackLadder(primary, slot)];
    }));
    for (const mediaType of mediaTypes) {
      // Document providers return a visual page or document preview. Keep the search
      // endpoint typed as `document` for query planning, while the candidate pool and
      // downstream review stages consume its preview as an image.
      const outputMediaType = new Set(["map", "document"]).has(mediaType) ? "image" : mediaType;
      if (!new Set(["image", "video", "map", "model3d", "document"]).has(mediaType)) throw new Error(`pool-first S12 has no core harvest adapter for media type ${mediaType}`);
      const slots = linkedSlots.filter(slot => slot.mediaType === mediaType || mediaTypeFallbackLadder(slot.mediaType, slot).includes(mediaType))
        .map(slot => ({...slot, mediaType}))
        .sort((a, b) => cmp(a.name || a.allocationId, b.name || b.allocationId));
      const providers = providersFor({entity, mediaType, slots});
      if (!Array.isArray(providers) || providers.length === 0) throw new Error(`pool-first S12 has no preflight-authorized provider for ${entity.entityId}/${mediaType}`);
      const providerMap = new Map();
      for (const provider of providers) {
        const providerId = requireText(provider?.id, "provider.id");
        const capabilities = provider.capabilities || [];
        if (capabilities.length && !capabilities.includes(mediaType)) continue;
        if (providerMap.has(providerId)) continue;
        providerMap.set(providerId, provider);
      }
      if (providerMap.size === 0) throw new Error(`pool-first S12 has no media-compatible provider for ${entity.entityId}/${mediaType}`);

      const passMap = new Map();
      for (const slot of slots) {
        if (!Array.isArray(slot.searchPasses) || slot.searchPasses.length === 0) throw new Error(`pool-first slot ${slot.name || slot.allocationId} has no searchPasses`);
        for (const pass of slot.searchPasses) {
          if (!pass || !Number.isInteger(Number(pass.pass)) || Number(pass.pass) < 1 || !Array.isArray(pass.queries) || !pass.queries.length) {
            throw new Error(`pool-first slot ${slot.name || slot.allocationId} has a malformed search pass`);
          }
          const passId = String(Number(pass.pass));
          if (!passMap.has(passId)) passMap.set(passId, {pass: Number(pass.pass), role: requireText(pass.role, "search pass role"), slots: []});
          const aggregate = passMap.get(passId);
          if (aggregate.role !== pass.role) throw new Error(`pool-first entity ${entity.entityId} has conflicting roles for pass ${passId}`);
          aggregate.slots.push(slot);
        }
      }

      for (const provider of [...providerMap.values()].sort((a, b) => cmp(a.id, b.id))) {
        for (const pass of [...passMap.values()].sort((a, b) => a.pass - b.pass)) {
          for (const slot of [...new Set(pass.slots)].sort((a, b) => cmp(a.name || a.allocationId, b.name || b.allocationId))) {
            const slotForQueries = {...slot, __coverageEntityLabel: entity.normalizedLabel};
            const slotPass = slot.searchPasses.find(row => Number(row.pass) === pass.pass);
            for (const query of sourceQueries(provider, slotForQueries, slotPass, queryJobsForSlot)) {
              const resultLimit = Number(query.resultLimit || itemLimit);
              const descriptor = {
                entityId: entity.entityId,
                mediaType: outputMediaType,
                searchMediaType: mediaType,
                providerId: provider.id,
                passId: String(query.queryPass),
                queryRole: query.queryRole,
                query: query.query,
                queryKind: query.queryKind || null,
                operation: query.operation || null,
                endpoint: query.endpoint || null,
                originAllocationId: slot.allocationId,
              };
              const queryHash = hashCanonical({
                entityId: descriptor.entityId,
                mediaType: descriptor.mediaType,
                searchMediaType: descriptor.searchMediaType,
                providerId: descriptor.providerId,
                passId: descriptor.passId,
                queryRole: descriptor.queryRole,
                query: descriptor.query,
                maxResults: resultLimit,
                queryKind: descriptor.queryKind,
                operation: descriptor.operation,
                endpoint: descriptor.endpoint,
              });
              const {originAllocationId, ...dedupeDescriptor} = descriptor;
              const key = hashCanonical({...dedupeDescriptor, queryHash});
              const job = {
                ...descriptor,
                provider,
                sourceSlot: slot,
                originAllocationIds: [slot.allocationId],
                queryHash,
                requestId: key,
                maxResults: resultLimit,
              };
              const prior = matrix.get(key);
              if (prior) prior.originAllocationIds = uniqueSorted([...prior.originAllocationIds, slot.allocationId]);
              else matrix.set(key, job);
            }
          }
        }
      }
    }
  }

  const jobs = [...matrix.values()].map(job => ({
    ...job,
    originAllocationIds: uniqueSorted(job.originAllocationIds),
  })).sort((a, b) => cmp(a.entityId, b.entityId) || cmp(a.mediaType, b.mediaType) || cmp(a.providerId, b.providerId) || cmp(a.passId, b.passId) || cmp(a.queryHash, b.queryHash));
  if (jobs.length === 0) throw new Error("pool-first S12 produced no entity-first provider/pass requests");
  return jobs;
}

function safeCandidate(candidate, job) {
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) throw new TypeError(`provider ${job.providerId} returned a malformed candidate`);
  const id = requireText(candidate.id, `provider ${job.providerId} candidate.id`);
  const providerId = requireText(candidate.provider || job.providerId, `candidate ${id}.provider`);
  if (providerId !== job.providerId) throw new Error(`provider result ${id} has mismatched provider identity`);
  const mediaType = requireText(candidate.mediaType || job.mediaType, `candidate ${id}.mediaType`);
  if (mediaType !== job.mediaType) throw new Error(`provider result ${id} has mismatched media type`);
  const result = {};
  for (const field of [
    "id", "provider", "providerId", "providerAssetId", "sourceUrl", "title", "description", "mediaType", "format", "assetType",
    "sizeBytes", "polygonCount", "hints", "providerMetadata", "previewUrl", "downloadUrl", "recordUrl", "creator", "date",
    "width", "height", "duration", "rawRights", "license", "rightsStatus", "attribution", "rights", "downloadLocation",
    "relevanceQueryTerms", "relevanceMatchedTerms", "relevanceNormalizedMatches", "relevanceTermCount", "relevanceMatchedTermCount",
    "relevanceCoverage", "relevanceScore", "relevanceWarning",
  ]) {
    if (Object.hasOwn(candidate, field)) result[field] = candidate[field];
  }
  result.id = id;
  result.provider = providerId;
  result.providerId = String(candidate.providerId || id.slice(providerId.length + 1));
  result.mediaType = mediaType;
  result.query = job.query;
  result.queryPass = Number(job.passId);
  result.queryRole = job.queryRole;
  return result;
}

function deferFor(error, job, now) {
  const status = Number(error?.status || error?.response?.status || 0);
  const message = String(error?.message || error || "").toLowerCase();
  const retryAfterMs = Math.max(0, Number(error?.retryAfterMs || 0));
  let deferClass = null;
  if (status === 429 || status === 403 && /rate.?limit|quota/.test(message)) deferClass = "quota";
  else if (status >= 500 || error?.name === "AbortError" || ["ECONNRESET", "ETIMEDOUT", "EAI_AGAIN", "ECONNREFUSED"].includes(error?.code) || /fetch failed|socket|transport|timed out/.test(message)) deferClass = "transport";
  if (!deferClass) return null;
  return {
    kind: "provider-defer",
    providerId: job.providerId,
    requestId: job.requestId,
    deferClass,
    eligibleAt: new Date(now() + Math.max(retryAfterMs, deferClass === "quota" ? 60_000 : 30_000)).toISOString(),
  };
}

function checkpointPayload(base, completedJobs, deferredJobs, failedJobs, updatedAt) {
  const value = {
    schemaVersion: 1,
    kind: "pool-harvest-checkpoint.v1",
    status: "interrupted-not-usable",
    ...base,
    completedJobs: Object.fromEntries([...completedJobs].sort(([a], [b]) => cmp(a, b))),
    deferredJobs: Object.fromEntries([...deferredJobs].sort(([a], [b]) => cmp(a, b))),
    failedJobs: Object.fromEntries([...failedJobs].sort(([a], [b]) => cmp(a, b))),
    updatedAt,
  };
  value.checkpointSha256 = hashCanonical(value);
  return value;
}

function readCheckpoint(priorCheckpoint, identitySha256, requestIds) {
  if (priorCheckpoint == null) return {completed: new Map(), deferred: new Map(), failed: new Map()};
  if (!priorCheckpoint || priorCheckpoint.schemaVersion !== 1 || priorCheckpoint.kind !== "pool-harvest-checkpoint.v1" ||
      priorCheckpoint.status !== "interrupted-not-usable" || !SHA256.test(String(priorCheckpoint.checkpointSha256 || ""))) {
    throw new Error("pool-first S12 checkpoint is malformed; refusing reuse");
  }
  const {checkpointSha256, ...body} = priorCheckpoint;
  if (hashCanonical(body) !== checkpointSha256) throw new Error("pool-first S12 checkpoint checksum is stale; refusing reuse");
  if (priorCheckpoint.inputIdentitySha256 !== identitySha256) return {completed: new Map(), deferred: new Map(), failed: new Map()};
  const known = new Set(requestIds);
  const readRows = (rows, status) => {
    const values = Object.entries(rows || {});
    if (!rows || typeof rows !== "object" || Array.isArray(rows)) throw new Error("pool-first S12 checkpoint request map is malformed");
    for (const [requestId, row] of values) if (!known.has(requestId) || !row || row.status !== status) throw new Error("pool-first S12 checkpoint contains an unknown or malformed request");
    return new Map(values);
  };
  const completed = readRows(priorCheckpoint.completedJobs, "complete");
  const deferred = readRows(priorCheckpoint.deferredJobs, "deferred");
  const failed = readRows(priorCheckpoint.failedJobs, "failed");
  for (const key of completed.keys()) if (deferred.has(key) || failed.has(key)) throw new Error("pool-first S12 checkpoint repeats a request outcome");
  for (const [requestId, row] of deferred) {
    if (!Number.isFinite(Date.parse(row.defer?.eligibleAt || ""))) throw new Error(`pool-first S12 checkpoint defer ${requestId} has no eligibility time`);
  }
  return {completed, deferred, failed};
}

function ensureHash(value, label) {
  if (!SHA256.test(String(value || ""))) throw new Error(`${label} did not produce lowercase SHA-256`);
  return value;
}

async function runSearchJob(job, {search, hashCandidateContent, priorHashes, hashPromises, now}) {
  const response = await search(job);
  if (!response || !Array.isArray(response.candidates) || !Number.isFinite(Number(response.totalAvailable ?? response.candidates.length))) {
    throw Object.assign(new Error("provider returned an invalid normalized result envelope"), {code: "INVALID_PROVIDER_RESPONSE"});
  }
  if (response.candidates.length > MAX_ITEMS_PER_REQUEST) throw Object.assign(new Error("provider response exceeds the frozen per-request candidate cap"), {code: "PROVIDER_RESPONSE_OVER_CAP"});
  const candidates = [];
  const seen = new Set();
  for (const raw of response.candidates) {
    const candidate = safeCandidate(raw, job);
    if (seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    let contentSha256 = priorHashes.get(candidate.id);
    if (!contentSha256) {
      if (typeof hashCandidateContent !== "function") throw Object.assign(new Error(`candidate ${candidate.id} has no byte-hash resolver`), {code: "CONTENT_HASH_RESOLVER_REQUIRED"});
      let pendingHash = hashPromises.get(candidate.id);
      if (!pendingHash) {
        pendingHash = Promise.resolve().then(() => hashCandidateContent(candidate, job)).then(value => {
          const verified = ensureHash(value, `candidate ${candidate.id} content hash`);
          priorHashes.set(candidate.id, verified);
          return verified;
        });
        hashPromises.set(candidate.id, pendingHash);
      }
      contentSha256 = await pendingHash;
    }
    candidates.push({...candidate, contentSha256});
  }
  candidates.sort((a, b) => cmp(a.id, b.id));
  return {
    status: "complete",
    requestId: job.requestId,
    queryHash: job.queryHash,
    entityId: job.entityId,
    mediaType: job.mediaType,
    providerId: job.providerId,
    passId: job.passId,
    queryRole: job.queryRole,
    query: job.query,
    originAllocationIds: [...job.originAllocationIds],
    totalAvailable: Number(response.totalAvailable ?? candidates.length),
    responseShape: String(response.responseShape || "normalized"),
    next: response.next || null,
    candidateCount: candidates.length,
    candidates,
    completedAt: new Date(now()).toISOString(),
  };
}

function requestIdentity(jobs) {
  return hashCanonical(jobs.map(({requestId, queryHash}) => ({requestId, queryHash})));
}

function collectProviderPassMatrix(jobs, completed) {
  const groups = new Map();
  for (const job of jobs) {
    const key = JSON.stringify([job.providerId, job.passId]);
    if (!groups.has(key)) groups.set(key, {providerId: job.providerId, passId: job.passId, requests: []});
    const result = completed.get(job.requestId);
    groups.get(key).requests.push({
      requestId: job.requestId,
      entityId: job.entityId,
      mediaType: job.mediaType,
      searchMediaType: job.searchMediaType,
      queryHash: job.queryHash,
      queryRole: job.queryRole,
      originAllocationIds: [...job.originAllocationIds],
      returnedCount: result.candidateCount,
    });
  }
  return [...groups.values()].map(row => ({
    ...row,
    status: "complete",
    requests: row.requests.sort((a, b) => cmp(a.entityId, b.entityId) || cmp(a.searchMediaType || a.mediaType, b.searchMediaType || b.mediaType) || cmp(a.queryHash, b.queryHash)),
    returnedCount: row.requests.reduce((sum, request) => sum + request.returnedCount, 0),
  })).sort((a, b) => cmp(a.providerId, b.providerId) || cmp(a.passId, b.passId));
}

function mergeCandidateRecords(jobs, completed, plan, slotByAllocation) {
  const entityMedia = new Map();
  const candidateMap = new Map();
  const passByRequest = new Map(jobs.map(job => [job.requestId, job]));
  for (const job of jobs) {
    const result = completed.get(job.requestId);
    const groupKey = JSON.stringify([job.entityId, job.mediaType]);
    if (!entityMedia.has(groupKey)) entityMedia.set(groupKey, {entityId: job.entityId, mediaType: job.mediaType, candidateIds: new Set(), requests: []});
    const group = entityMedia.get(groupKey);
    group.requests.push(result);
    for (const row of result.candidates) {
      const existing = candidateMap.get(row.id);
      const metadataHash = hashCanonical({
        contentSha256: row.contentSha256,
        provider: row.provider,
        providerId: row.providerId,
        mediaType: row.mediaType,
        recordUrl: row.recordUrl || "",
        rawRights: row.rawRights || "",
        license: row.license || "",
        rightsStatus: row.rightsStatus || "unknown",
        rights: row.rights || null,
        attribution: row.attribution || "",
      });
      if (existing && existing.metadataHash !== metadataHash) throw new Error(`candidate ${row.id} changed content or rights identity between provider passes`);
      if (!existing) candidateMap.set(row.id, {candidate: row, metadataHash, lineage: [], entityMediaKeys: new Set()});
      const stored = candidateMap.get(row.id);
      stored.lineage.push({
        requestId: job.requestId,
        entityId: job.entityId,
        mediaType: job.mediaType,
        providerId: job.providerId,
        queryHash: job.queryHash,
        queryPass: Number(job.passId),
        queryRole: job.queryRole,
        originAllocationIds: [...job.originAllocationIds],
      });
      stored.entityMediaKeys.add(groupKey);
      group.candidateIds.add(row.id);
    }
  }

  const allCandidates = [...candidateMap.entries()].sort(([a], [b]) => cmp(a, b)).map(([id, stored]) => {
    const lineage = stored.lineage.sort((a, b) => cmp(a.entityId, b.entityId) || cmp(a.mediaType, b.mediaType) || cmp(a.providerId, b.providerId) || a.queryPass - b.queryPass || cmp(a.queryHash, b.queryHash));
    const aliases = [];
    for (const key of [...stored.entityMediaKeys].sort(cmp)) {
      const [entityId, mediaType] = JSON.parse(key);
      const entity = plan.coverageEntities.find(row => row.entityId === entityId);
      if (!entity) throw new Error(`candidate ${id} references unknown coverage entity ${entityId}`);
      for (const allocationId of entity.allocationIds) {
        for (const slot of slotByAllocation.get(allocationId) || []) {
          if ((slot.mediaType !== mediaType && !mediaTypeFallbackLadder(slot.mediaType, slot).includes(mediaType)) || !Number.isFinite(Number(slot.rung))) continue;
          const relevantLineage = lineage.filter(row => row.entityId === entityId && row.mediaType === mediaType);
          aliases.push({
            allocationId,
            coverageEntityId: entityId,
            beatId: slot.scriptBeatId || slot.beatId,
            queryLineage: relevantLineage.map(row => ({
              providerId: row.providerId,
              queryHash: row.queryHash,
              queryPass: row.queryPass,
              queryRole: row.queryRole,
              sourceAllocationIds: row.originAllocationIds,
            })),
          });
        }
      }
    }
    const uniqueAliases = new Map(aliases.map(alias => [hashCanonical(alias), alias]));
    const rightsEvidenceSha256 = hashCanonical({
      candidateId: id,
      providerId: stored.candidate.provider,
      providerItemId: stored.candidate.providerId,
      recordUrl: stored.candidate.recordUrl || "",
      rawRights: stored.candidate.rawRights || "",
      license: stored.candidate.license || "",
      rightsStatus: stored.candidate.rightsStatus || "unknown",
      rights: stored.candidate.rights || null,
      attribution: stored.candidate.attribution || "",
    });
    return {
      ...stored.candidate,
      contentSha256: stored.candidate.contentSha256,
      rightsEvidenceSha256,
      allocationAliases: [...uniqueAliases.values()].sort((a, b) => cmp(a.allocationId, b.allocationId) || cmp(a.coverageEntityId, b.coverageEntityId)),
      queryLineage: lineage,
      coverageEntityIds: uniqueSorted(lineage.map(row => row.entityId)),
    };
  });
  return {entityMedia, allCandidates, passByRequest};
}

function createPoolSlices({entityMedia, allCandidates, rightsSnapshotSha256, plan}) {
  const byId = new Map(allCandidates.map(candidate => [candidate.id, candidate]));
  const slices = [];
  const overflowGaps = [];
  const orderedGroups = [...entityMedia.values()].sort((a, b) => cmp(a.entityId, b.entityId) || cmp(a.mediaType, b.mediaType));
  for (const group of orderedGroups) {
    const rows = [...group.candidateIds].map(id => byId.get(id)).sort((a, b) => cmp(
      hashCanonical({entityId: group.entityId, mediaType: group.mediaType, candidateId: a.id, contentSha256: a.contentSha256}),
      hashCanonical({entityId: group.entityId, mediaType: group.mediaType, candidateId: b.id, contentSha256: b.contentSha256}),
    ));
    if (rows.length === 0) {
      const requests = group.requests.map(row => ({requestId: row.requestId, candidateCount: row.candidateCount})).sort((a, b) => cmp(a.requestId, b.requestId));
      overflowGaps.push({
        entityId: group.entityId,
        mediaType: group.mediaType,
        inputPoolSha256: hashCanonical({flowIdentitySha256: plan.flowIdentitySha256, sourcePlanSha256: plan.sourcePlanSha256, coverageEntitiesSha256: plan.coverageEntitiesSha256, requests}),
        includedCandidateIds: [],
        omittedCandidateIds: [],
        ordering: OVERFLOW_CANDIDATE_ORDERING,
        reason: "true-empty",
        nextFrontier: {frontierId: `none:${group.entityId}:${group.mediaType}`, kind: "none"},
      });
      continue;
    }
    const items = rows.map(candidate => ({
      poolItemId: hashCanonical({entityId: group.entityId, mediaType: group.mediaType, candidateId: candidate.id, contentSha256: candidate.contentSha256}),
      candidateId: candidate.id,
      contentSha256: candidate.contentSha256,
      rightsStatus: String(candidate.rightsStatus || "unknown"),
      rightsEvidenceSha256: candidate.rightsEvidenceSha256,
      rightsSnapshotSha256,
    })).sort((a, b) => cmp(a.poolItemId, b.poolItemId));
    for (let offset = 0; offset < items.length; offset += MAX_ITEMS_PER_REQUEST) {
      const page = items.slice(offset, offset + MAX_ITEMS_PER_REQUEST);
      const sliceId = `${group.mediaType}-${String(Math.floor(offset / MAX_ITEMS_PER_REQUEST) + 1).padStart(4, "0")}`;
      slices.push({
        entityId: group.entityId,
        sliceId,
        ordering: SLICE_ORDERING,
        items: page,
        itemCount: page.length,
        sliceSha256: computeSliceSha256(page),
      });
    }
  }
  slices.sort((a, b) => cmp(a.entityId, b.entityId) || cmp(a.sliceId, b.sliceId));
  overflowGaps.sort((a, b) => cmp(a.entityId, b.entityId) || cmp(a.mediaType, b.mediaType) || cmp(a.reason, b.reason) || cmp(a.nextFrontier.frontierId, b.nextFrontier.frontierId));
  return {slices, overflowGaps, poolHash: computePoolHash({slices, overflowGaps})};
}

function assembleBatch({plan, jobs, completed, producerAgent, producerRunId, planPath, planContentSha256, isApiSlot}) {
  const {slotByAllocation} = validatePoolPlan(plan);
  const {entityMedia, allCandidates} = mergeCandidateRecords(jobs, completed, plan, slotByAllocation);
  const rightsRows = allCandidates.map(candidate => ({
    candidateId: candidate.id,
    rightsStatus: String(candidate.rightsStatus || "unknown"),
    rightsEvidenceSha256: candidate.rightsEvidenceSha256,
  })).sort((a, b) => cmp(a.candidateId, b.candidateId));
  const rightsSnapshotSha256 = hashCanonical({flowIdentitySha256: plan.flowIdentitySha256, rows: rightsRows});
  const {slices, overflowGaps, poolHash} = createPoolSlices({entityMedia, allCandidates, rightsSnapshotSha256, plan});
  const providerPassMatrix = collectProviderPassMatrix(jobs, completed);
  const items = {};
  const sourceItems = plan.items.filter(item => item && Number.isInteger(Number(item.rung)) && item.name && item.allocationId && isApiSlot(item));
  for (const item of sourceItems.sort((a, b) => cmp(a.name, b.name))) {
    const aliases = allCandidates.filter(candidate => candidate.allocationAliases.some(alias => alias.allocationId === item.allocationId));
    const entityIds = plan.coverageEntities.filter(entity => entity.allocationIds.includes(item.allocationId)).map(entity => entity.entityId);
    const fallbackTypes = mediaTypeFallbackLadder(item.mediaType, item);
    const itemJobs = jobs.filter(job => entityIds.includes(job.entityId) && (job.mediaType === item.mediaType || fallbackTypes.includes(job.searchMediaType) || fallbackTypes.includes(job.mediaType)));
    const expectedProviders = uniqueSorted(itemJobs.map(job => job.providerId));
    const candidates = aliases.filter(candidate => candidate.mediaType === item.mediaType || fallbackTypes.includes(candidate.mediaType)).map(candidate => ({...candidate})).sort((a, b) => cmp(a.id, b.id));
    const queries = uniqueSorted(itemJobs.map(job => job.query));
    items[item.name] = {
      episode: plan.episode,
      beatId: item.beatId,
      allocationId: item.allocationId,
      rung: Number(item.rung),
      tier: item.tier,
      lane: item.lane,
      productionClass: item.productionClass,
      sourcingProfile: item.sourcingProfile || "contextual-default",
      evidenceIntent: item.evidenceIntent || item.creativeIntent?.evidenceIntent || null,
      timelineStartSec: item.timelineStartSec,
      timelineEndSec: item.timelineEndSec,
      fallbackLadder: item.fallbackLadder,
      excludedTierRationales: item.excludedTierRationales || {},
      outcome: item.outcome || "selected",
      fallbackTerminal: item.fallbackTerminal || null,
      intendedUse: item.intendedUse,
      narrativeContext: item.narrativeContext,
      visualIntent: item.visualIntent || item.intendedUse,
      mustShow: item.mustShow,
      mustAvoid: item.mustAvoid,
      mediaType: item.mediaType,
      ...(item.minWidth == null ? {} : {minWidth: item.minWidth}),
      searchPasses: item.searchPasses,
      queries,
      expectedProviders,
      providersAttempted: itemJobs.map(job => {
        const result = completed.get(job.requestId);
        return {
          provider: job.providerId,
          query: job.query,
          queryPass: Number(job.passId),
          queryRole: job.queryRole,
          returnedCount: result.candidateCount,
          totalAvailable: result.totalAvailable,
          next: result.next,
          responseShape: result.responseShape,
          status: "ok",
          queryHash: job.queryHash,
          requestId: job.requestId,
        };
      }).sort((a, b) => cmp(a.provider, b.provider) || a.queryPass - b.queryPass || cmp(a.queryHash, b.queryHash)),
      unavailableProviders: [],
      allocationAliases: uniqueSorted(candidates.flatMap(candidate => candidate.allocationAliases.map(alias => hashCanonical(alias)))).map(aliasHash => candidates.flatMap(candidate => candidate.allocationAliases).find(alias => hashCanonical(alias) === aliasHash)),
      candidates,
    };
  }
  if (Object.keys(items).length === 0) throw new Error("pool-first S12 cannot publish a batch without slot aliases");
  return {
    schemaVersion: 2,
    episode: plan.episode,
    producerAgent,
    producerRunId,
    plan: planPath,
    // W104-A's planSha256 is the immutable source-plan identity in pool-first. The full current
    // serialized plan remains independently bound by planContentSha256 for timing-safe reuse.
    planSha256: plan.sourcePlanSha256,
    planContentSha256,
    flowId: FLOW_IDS.POOL_FIRST,
    flowIdentitySha256: plan.flowIdentitySha256,
    sourcePlanSha256: plan.sourcePlanSha256,
    sourceLedgerSha256: plan.sourceLedgerSha256,
    coverageProjectionVersion: plan.coverageProjectionVersion,
    coverageEntitiesSha256: plan.coverageEntitiesSha256,
    poolHash,
    rightsSnapshotSha256,
    placementHash: EMPTY_PLACEMENT_HASH,
    providerPassMatrix,
    poolBatchComplete: true,
    poolSlices: slices,
    overflowGaps,
    generatedAt: new Date().toISOString(),
    items,
    providerFailures: [],
  };
}

/** Harvest S12 by coverage entity; network, byte hashing, clock, and checkpoint writes are injected. */
export async function harvestPoolFirst({
  plan,
  providersFor,
  queryJobsForSlot,
  isApiSlot,
  search,
  hashCandidateContent,
  priorCheckpoint = null,
  writeCheckpoint = () => {},
  maxResults = 80,
  concurrency = 4,
  defaultProviderConcurrency = 2,
  providerConcurrency = {},
  now = Date.now,
  producerAgent = "unknown",
  producerRunId = "",
  planPath = "build/media_plan.json",
  planSha256 = "",
  planContentSha256 = "",
}) {
  const {slotByAllocation} = validatePoolPlan(plan);
  if (typeof search !== "function") throw new TypeError("pool-first S12 requires a provider search adapter");
  if (typeof hashCandidateContent !== "function") throw new TypeError("pool-first S12 requires a candidate byte-hash adapter");
  const isApi = typeof isApiSlot === "function" ? isApiSlot : () => true;
  const jobs = buildPoolSearchJobs({plan, providersFor, queryJobsForSlot, isApiSlot: isApi, maxResults});
  const inputIdentitySha256 = hashCanonical({
    flowId: FLOW_IDS.POOL_FIRST,
    episode: plan.episode,
    flowIdentitySha256: plan.flowIdentitySha256,
    sourcePlanSha256: plan.sourcePlanSha256,
    sourceLedgerSha256: plan.sourceLedgerSha256,
    coverageEntitiesSha256: plan.coverageEntitiesSha256,
    requestSetSha256: requestIdentity(jobs),
  });
  const base = {
    inputIdentitySha256,
    flowId: FLOW_IDS.POOL_FIRST,
    episode: plan.episode,
    flowIdentitySha256: plan.flowIdentitySha256,
    sourcePlanSha256: plan.sourcePlanSha256,
    sourceLedgerSha256: plan.sourceLedgerSha256,
    coverageEntitiesSha256: plan.coverageEntitiesSha256,
  };
  const prior = readCheckpoint(priorCheckpoint, inputIdentitySha256, jobs.map(job => job.requestId));
  const completed = prior.completed;
  const deferred = prior.deferred;
  const failed = prior.failed;
  const priorHashes = new Map();
  const hashPromises = new Map();
  for (const row of completed.values()) for (const candidate of row.candidates || []) {
    const priorHash = priorHashes.get(candidate.id);
    if (priorHash && priorHash !== candidate.contentSha256) throw new Error(`pool-first checkpoint has conflicting hashes for candidate ${candidate.id}`);
    priorHashes.set(candidate.id, candidate.contentSha256);
  }

  const persist = () => writeCheckpoint(checkpointPayload(base, completed, deferred, failed, new Date(now()).toISOString()));
  const pending = [];
  const currentTime = now();
  for (const job of jobs) {
    if (completed.has(job.requestId)) continue;
    if (deferred.has(job.requestId) && Date.parse(deferred.get(job.requestId).defer.eligibleAt) > currentTime) continue;
    deferred.delete(job.requestId);
    failed.delete(job.requestId);
    pending.push(job);
  }
  persist();

  const maxGlobal = Math.max(1, Math.min(32, Number.isInteger(concurrency) ? concurrency : 1));
  const providerCap = providerId => Math.max(1, Math.min(maxGlobal,
    Number(providerConcurrency?.[providerId]) || Number(defaultProviderConcurrency) || 2));
  let active = 0;
  const activeByProvider = new Map();
  await new Promise(resolve => {
    const pump = () => {
      while (active < maxGlobal && pending.length) {
        const index = pending.findIndex(job => (activeByProvider.get(job.providerId) || 0) < providerCap(job.providerId));
        if (index < 0) break;
        const [job] = pending.splice(index, 1);
        active += 1;
        activeByProvider.set(job.providerId, (activeByProvider.get(job.providerId) || 0) + 1);
        Promise.resolve().then(async () => {
          try {
            const row = await runSearchJob(job, {search, hashCandidateContent, priorHashes, hashPromises, now});
            completed.set(job.requestId, row);
          } catch (error) {
            const defer = deferFor(error, job, now);
            if (defer) deferred.set(job.requestId, {status: "deferred", defer});
            else failed.set(job.requestId, {status: "failed", failure: {kind: "provider-or-content-error", providerId: job.providerId, requestId: job.requestId, code: String(error?.code || "POOL_HARVEST_FAILED")}});
          }
          persist();
        }).finally(() => {
          active -= 1;
          activeByProvider.set(job.providerId, activeByProvider.get(job.providerId) - 1);
          if (!pending.length && !active) resolve();
          else pump();
        });
      }
      if (!pending.length && !active) resolve();
    };
    pump();
  });

  const failures = [...deferred.values()].map(row => row.defer).concat([...failed.values()].map(row => row.failure));
  if (failures.length) {
    const status = deferred.size ? "deferred" : "failed";
    const latestEligibleAt = [...deferred.values()].map(row => row.defer.eligibleAt).sort(cmp).at(-1) || null;
    return {status, batch: null, providerFailures: failures.sort((a, b) => cmp(a.providerId, b.providerId) || cmp(a.requestId, b.requestId)), latestEligibleAt, checkpoint: checkpointPayload(base, completed, deferred, failed, new Date(now()).toISOString())};
  }
  if (completed.size !== jobs.length) throw new Error("pool-first S12 pass matrix is incomplete; refusing batch publication");

  // Validate that every request did in fact complete before forming any publishable identity.
  const providerPassMatrix = collectProviderPassMatrix(jobs, completed);
  if (!providerPassMatrix.length || providerPassMatrix.some(row => row.status !== "complete" || row.requests.some(request => !completed.has(request.requestId)))) {
    throw new Error("pool-first S12 provider/pass matrix is incomplete; refusing batch publication");
  }
  const batch = assembleBatch({plan, jobs, completed, producerAgent, producerRunId, planPath, planContentSha256, isApiSlot: isApi});
  // The source plan's active allocations must remain discoverable even when their provider class
  // returned no candidates; the typed true-empty overflow rows record that exact case.
  for (const item of plan.items) if (isApi(item) && !Object.hasOwn(batch.items, item.name)) throw new Error(`pool-first S12 omitted API slot ${item.name}`);
  return {status: "succeeded", batch, providerFailures: [], checkpoint: checkpointPayload(base, completed, deferred, failed, new Date(now()).toISOString())};
}

/** Invoke one atomic publisher only for a complete pool batch. */
export function publishCompletePoolBatch(result, publish) {
  if (typeof publish !== "function") throw new TypeError("pool batch publisher is required");
  if (result?.status !== "succeeded" || !result.batch?.poolBatchComplete || result.batch.complete === false) {
    const error = new Error("pool-first S12 batch is incomplete and cannot be published");
    error.code = result?.status === "deferred" ? "S12_POOL_HARVEST_DEFERRED" : "S12_POOL_HARVEST_INCOMPLETE";
    error.defer = result?.status === "deferred" ? {eligibleAt: result.latestEligibleAt, providers: result.providerFailures} : undefined;
    throw error;
  }
  const matrix = result.batch.providerPassMatrix;
  if (!Array.isArray(matrix) || !matrix.length || matrix.some(row => row?.status !== "complete" || !Array.isArray(row.requests) || !row.requests.length || row.requests.some(request => !request?.requestId)))
    throw new Error("pool-first S12 batch has no complete provider/pass matrix; refusing publication");
  candidateBatchPoolBinding(result.batch);
  return publish(result.batch);
}

/** Reusable only when both the current immutable plan identity and complete-pass batch agree. */
export function poolBatchMatchesPlan(batch, plan) {
  try {
    validatePoolPlan(plan);
    return batch?.flowId === FLOW_IDS.POOL_FIRST && batch.poolBatchComplete === true &&
      batch.flowIdentitySha256 === plan.flowIdentitySha256 && batch.sourcePlanSha256 === plan.sourcePlanSha256 &&
      batch.sourceLedgerSha256 === plan.sourceLedgerSha256 && batch.coverageEntitiesSha256 === plan.coverageEntitiesSha256 &&
      Array.isArray(batch.providerPassMatrix) && batch.providerPassMatrix.length > 0 &&
      batch.providerPassMatrix.every(row => row?.status === "complete");
  } catch {
    return false;
  }
}

export const poolAdapterInternals = Object.freeze({sha, safeCandidate, requestIdentity});
