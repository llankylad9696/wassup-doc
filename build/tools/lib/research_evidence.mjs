import crypto from "node:crypto";
import {requestUserAgent} from "./http.mjs";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import {renameWithRetry} from "./files.mjs";

export const MAX_RESEARCH_QUERIES = 20;
export const MAX_SEARCH_RESULTS_PER_QUERY = 3;
export const MAX_RESEARCH_SOURCE_PAGES = MAX_RESEARCH_QUERIES * MAX_SEARCH_RESULTS_PER_QUERY;
export const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
export const SOURCE_TIMEOUT_MS = 15_000;
const STATUSES = ["verified", "disputed", "unverifiable"];
const CLAIM_KEYS = new Set(["id", "query_id", "status", "claim", "safe_wording", "support", "reason"]);
const SOURCE_KEYS = new Set(["id", "title", "url", "publisher", "tier", "type", "locator", "accessed", "supports", "notes"]);
const SEARCH_RESULT_KEYS = new Set(["title", "url", "publisher", "tier", "type", "primaryOfficial"]);
const QUERY_RESULT_KEYS = new Set(["queryId", "status", "claimIds", "reason"]);
const SUPPORT_KEYS = new Set(["source_id", "source_url", "quoted_passage", "locator", "source_tier", "confidence", "access_date"]);

export class ResearchDeltaError extends Error {
  constructor(message, code = "RESEARCH_DELTA_INVALID") {
    super(message);
    this.name = "ResearchDeltaError";
    this.code = code;
  }
}

export class ResearchTransportError extends Error {
  constructor(message, {status = null, url = null} = {}) {
    super(message);
    this.name = "ResearchTransportError";
    this.code = "RESEARCH_TRANSPORT_RETRYABLE";
    this.classification = "provider-retryable";
    this.status = status;
    this.url = url;
  }
}

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const nonEmpty = value => typeof value === "string" && value.trim().length > 0;
const onlyKeys = (value, keys, label) => {
  if (!isObject(value)) throw new ResearchDeltaError(`${label} must be an object`);
  const unknown = Object.keys(value).filter(key => !keys.has(key));
  if (unknown.length) throw new ResearchDeltaError(`${label} has unknown field(s): ${unknown.join(", ")}`);
};
const canonicalUrl = (value, label) => {
  if (!nonEmpty(value)) throw new ResearchDeltaError(`${label} must be a non-empty HTTPS URL`);
  let parsed;
  try { parsed = new URL(value); } catch { throw new ResearchDeltaError(`${label} is not a valid URL`); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new ResearchDeltaError(`${label} must use HTTPS and may not contain credentials`);
  if (isNonPublicHost(parsed.hostname)) throw new ResearchDeltaError(`${label} must use a public host`);
  parsed.hash = "";
  return parsed.href;
};
function isNonPublicHost(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".test")) return true;
  const family = net.isIP(host);
  if (family === 4) {
    const [a, b] = host.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  if (family === 6) return host === "::1" || host === "::" || /^fe[89ab]/i.test(host) || /^f[cd]/i.test(host) || host.startsWith("::ffff:127.");
  return false;
}

function normalizePassage(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}
function decodeEntities(value) {
  return String(value || "").replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_match, entity) => {
    const key = entity.toLowerCase();
    if (key === "amp") return "&";
    if (key === "lt") return "<";
    if (key === "gt") return ">";
    if (key === "quot") return '"';
    if (key === "apos") return "'";
    if (key === "nbsp") return " ";
    const numeric = key.startsWith("#x") ? Number.parseInt(key.slice(2), 16) : Number.parseInt(key.slice(1), 10);
    try { return Number.isFinite(numeric) && numeric > 0 ? String.fromCodePoint(numeric) : ""; } catch { return ""; }
  });
}
export function htmlToResearchText(source) {
  return normalizePassage(decodeEntities(String(source || "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")));
}

async function bodyTextLimited(response, url) {
  const type = String(response.headers?.get?.("content-type") || "text/html").toLowerCase();
  if (!(type.includes("text/html") || type.includes("application/xhtml+xml") || type.includes("text/plain"))) {
    return {ok: false, reason: `unsupported source content type ${type.split(";")[0] || "unknown"}`};
  }
  let body;
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_SOURCE_BYTES) {
          await reader.cancel().catch(() => {});
          return {ok: false, reason: `source exceeded ${MAX_SOURCE_BYTES} byte limit`};
        }
        chunks.push(Buffer.from(value));
      }
    } catch (error) {
      throw new ResearchTransportError(`could not read source response: ${error.message}`, {url});
    }
    body = Buffer.concat(chunks).toString("utf8");
  } else {
    try { body = await response.text(); }
    catch (error) { throw new ResearchTransportError(`could not read source response: ${error.message}`, {url}); }
    if (Buffer.byteLength(body, "utf8") > MAX_SOURCE_BYTES) return {ok: false, reason: `source exceeded ${MAX_SOURCE_BYTES} byte limit`};
  }
  return {ok: true, text: type.includes("text/plain") ? normalizePassage(body) : htmlToResearchText(body)};
}

async function fetchResearchPage(url, fetchImpl) {
  let current = canonicalUrl(url, "source URL");
  for (let hop = 0; hop <= 3; hop++) {
    let response;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error("source fetch timed out")), SOURCE_TIMEOUT_MS);
      try {
        response = await fetchImpl(current, {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: {accept: "text/html,application/xhtml+xml,text/plain;q=0.9", "user-agent": requestUserAgent()},
        });
      } finally { clearTimeout(timer); }
    } catch (error) {
      throw new ResearchTransportError(`source fetch failed: ${error.message}`, {url: current});
    }
    const status = Number(response?.status || 0);
    if (status >= 300 && status < 400) {
      const location = response.headers?.get?.("location");
      if (!location || hop === 3) return {ok: false, reason: "source redirects could not be resolved within the limit"};
      current = canonicalUrl(new URL(location, current).href, "redirect URL");
      continue;
    }
    if ([408, 425, 429].includes(status) || status >= 500) {
      throw new ResearchTransportError(`source server returned retryable HTTP ${status}`, {status, url: current});
    }
    if (status === 0 || status < 200 || status >= 300) return {ok: false, reason: `source returned HTTP ${status || "unknown"}`};
    return {...await bodyTextLimited(response, current), finalUrl: current};
  }
  return {ok: false, reason: "source redirect limit exceeded"};
}

function assertExistingLedgers(claimsLedger, sourcesLedger) {
  if (!isObject(claimsLedger) || claimsLedger.schema !== "claim-ledger.v1" || !Array.isArray(claimsLedger.claims) || !isObject(claimsLedger.status_definitions) || !isObject(sourcesLedger) || sourcesLedger.schema !== "source-register.v1" || !Array.isArray(sourcesLedger.sources))
    throw new ResearchDeltaError("channel research ledgers must be claim-ledger.v1 (claims[]) and source-register.v1 (sources[])");
  for (const status of STATUSES) if (!nonEmpty(claimsLedger.status_definitions[status])) throw new ResearchDeltaError(`claim ledger has no definition for status ${status}`);
  const claimById = new Map(), sourceById = new Map(), sourceByUrl = new Map();
  for (const claim of claimsLedger.claims) {
    if (!isObject(claim) || !nonEmpty(claim.id) || claimById.has(claim.id) || !STATUSES.includes(claim.status)) throw new ResearchDeltaError(`existing claim ledger has an invalid or duplicate claim id: ${claim?.id || "(missing)"}`);
    if (!Array.isArray(claim.support)) throw new ResearchDeltaError(`existing claim ${claim.id} must contain support[]`);
    claimById.set(claim.id, claim);
  }
  for (const source of sourcesLedger.sources) {
    if (!isObject(source) || !nonEmpty(source.id) || sourceById.has(source.id)) throw new ResearchDeltaError(`existing source ledger has an invalid or duplicate source id: ${source?.id || "(missing)"}`);
    const url = canonicalUrl(source.url, `existing source ${source.id} URL`);
    if (sourceByUrl.has(url)) throw new ResearchDeltaError(`existing source ledger repeats URL ${url}`);
    if (!Array.isArray(source.supports)) throw new ResearchDeltaError(`existing source ${source.id} must contain supports[]`);
    sourceById.set(source.id, source);
    sourceByUrl.set(url, source);
  }
  for (const claim of claimsLedger.claims) {
    if (claim.status === "verified" && !claim.support.length) throw new ResearchDeltaError(`existing verified claim ${claim.id} has no support`);
    for (const row of claim.support) {
      if (!isObject(row) || !sourceById.has(row.source_id) || canonicalUrl(row.source_url, `existing claim ${claim.id} support URL`) !== canonicalUrl(sourceById.get(row.source_id).url, `existing source ${row.source_id} URL`))
        throw new ResearchDeltaError(`existing claim ${claim.id} has a missing or mismatched source reference`);
      if (claim.status === "verified" && (!nonEmpty(row.quoted_passage) || !nonEmpty(row.locator))) throw new ResearchDeltaError(`existing verified claim ${claim.id} has incomplete quote support`);
      if (!sourceById.get(row.source_id).supports.includes(claim.id)) throw new ResearchDeltaError(`existing source ${row.source_id} does not cross-reference claim ${claim.id}`);
    }
  }
  for (const source of sourcesLedger.sources) {
    for (const claimId of source.supports) {
      const claim = claimById.get(claimId);
      if (!claim) throw new ResearchDeltaError(`existing source ${source.id} references missing claim ${claimId}`);
      if (!claim.support.some(row => row.source_id === source.id)) throw new ResearchDeltaError(`existing source ${source.id} references claim ${claimId} without a reciprocal support row`);
    }
  }
  const counts = countStatuses(claimsLedger.claims);
  if (isObject(claimsLedger.status_counts) && Object.keys(claimsLedger.status_counts).some(status => !STATUSES.includes(status))) throw new ResearchDeltaError("existing claim ledger status_counts contains an unknown status");
  return {claimById, sourceById, sourceByUrl, counts};
}

function countStatuses(claims) {
  const result = {verified: 0, disputed: 0, unverifiable: 0};
  for (const claim of claims) {
    if (!STATUSES.includes(claim?.status)) throw new ResearchDeltaError(`unknown claim status ${JSON.stringify(claim?.status)}`);
    result[claim.status]++;
  }
  return result;
}

function validateDelta({episode, queryPlan, delta, expectedQueryPlanSha256, existing}) {
  const topKeys = new Set(["schemaVersion", "episode", "queryPlanSha256", "searchResults", "queryResults", "claims", "sources"]);
  onlyKeys(delta, topKeys, "candidate ledger delta");
  const normalizedEpisode = String(episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(normalizedEpisode) || delta.schemaVersion !== 1 || delta.episode !== normalizedEpisode) throw new ResearchDeltaError("candidate ledger delta schemaVersion/episode binding is invalid");
  if (!/^[a-f0-9]{64}$/.test(String(expectedQueryPlanSha256 || "")) || delta.queryPlanSha256 !== expectedQueryPlanSha256) throw new ResearchDeltaError("candidate ledger delta is stale or not bound to the current evidence query plan");
  if (!Array.isArray(queryPlan?.items) || queryPlan.episode !== normalizedEpisode) throw new ResearchDeltaError("current evidence query plan is malformed or belongs to another episode");
  if (queryPlan.items.length > MAX_RESEARCH_QUERIES) throw new ResearchDeltaError(`research query count ${queryPlan.items.length} exceeds the bounded maximum ${MAX_RESEARCH_QUERIES}`);
  for (const [index, item] of queryPlan.items.entries()) if (!nonEmpty(item?.id) || !nonEmpty(item?.query) || queryPlan.items.findIndex(row => row?.id === item.id) !== index) throw new ResearchDeltaError(`query plan has an invalid or duplicate query id at row ${index + 1}`);
  if (!Array.isArray(delta.searchResults) || !Array.isArray(delta.queryResults) || !Array.isArray(delta.claims) || !Array.isArray(delta.sources)) throw new ResearchDeltaError("candidate ledger delta requires searchResults[], queryResults[], claims[], and sources[]");
  const queryIds = new Set(queryPlan.items.map(item => String(item.id)));
  if (delta.queryResults.length !== queryIds.size || delta.searchResults.length !== queryIds.size) throw new ResearchDeltaError("candidate ledger delta must account for every planned query exactly once");
  const searchByQuery = new Map();
  for (const row of delta.searchResults) {
    if (!isObject(row) || !queryIds.has(String(row.queryId)) || searchByQuery.has(String(row.queryId)) || !Array.isArray(row.results) || row.results.length > MAX_SEARCH_RESULTS_PER_QUERY) throw new ResearchDeltaError(`search result row is invalid, duplicated, or over budget for query ${row?.queryId || "?"}`);
    const urls = new Set();
    for (const [index, hit] of row.results.entries()) {
      onlyKeys(hit, SEARCH_RESULT_KEYS, `search result ${row.queryId}[${index}]`);
      hit.url = canonicalUrl(hit.url, `search result ${row.queryId}[${index}] URL`);
      if (!nonEmpty(hit.title) || !nonEmpty(hit.publisher) || !nonEmpty(hit.tier) || !nonEmpty(hit.type) || typeof hit.primaryOfficial !== "boolean") throw new ResearchDeltaError(`search result ${row.queryId}[${index}] requires title, publisher, tier, type, and primaryOfficial`);
      if (urls.has(hit.url)) throw new ResearchDeltaError(`search results duplicate URL ${hit.url}`);
      urls.add(hit.url);
    }
    searchByQuery.set(String(row.queryId), row.results);
  }
  const queryResultById = new Map();
  for (const row of delta.queryResults) {
    onlyKeys(row, QUERY_RESULT_KEYS, `query result ${row?.queryId || "?"}`);
    const id = String(row.queryId || "");
    if (!queryIds.has(id) || queryResultById.has(id) || !STATUSES.includes(row.status) || !Array.isArray(row.claimIds) || !row.claimIds.length) throw new ResearchDeltaError(`query result is invalid or duplicated for ${id || "(missing)"}`);
    if (row.status !== "verified" && !nonEmpty(row.reason)) throw new ResearchDeltaError(`unresolved query ${id} requires a reason`);
    queryResultById.set(id, row);
  }
  const claimByCandidateId = new Map();
  for (const row of delta.claims) {
    onlyKeys(row, CLAIM_KEYS, `candidate claim ${row?.id || "?"}`);
    if (!nonEmpty(row.id) || claimByCandidateId.has(row.id) || !queryIds.has(String(row.query_id)) || !STATUSES.includes(row.status) || !nonEmpty(row.claim) || !nonEmpty(row.safe_wording) || !Array.isArray(row.support)) throw new ResearchDeltaError(`candidate claim ${row?.id || "(missing)"} is malformed or duplicated`);
    if (row.status !== "verified" && !nonEmpty(row.reason)) throw new ResearchDeltaError(`candidate ${row.status} claim ${row.id} requires a reason`);
    if (row.status === "verified" && !row.support.length) throw new ResearchDeltaError(`candidate verified claim ${row.id} needs at least one quote support row`);
    claimByCandidateId.set(row.id, row);
  }
  if (claimByCandidateId.size !== delta.claims.length) throw new ResearchDeltaError("candidate claim ids are not unique");
  for (const [queryId, queryResult] of queryResultById) {
    const claimsForQuery = delta.claims.filter(row => String(row.query_id) === queryId).map(row => String(row.id));
    const listed = queryResult.claimIds.map(String);
    if (!claimsForQuery.length || new Set(listed).size !== listed.length || listed.length !== claimsForQuery.length || listed.some(id => !claimsForQuery.includes(id))) throw new ResearchDeltaError(`query ${queryId} claimIds must name every candidate claim for that query exactly once`);
    const statuses = claimsForQuery.map(id => claimByCandidateId.get(id).status);
    const expectedStatus = statuses.includes("disputed") ? "disputed" : statuses.every(status => status === "verified") ? "verified" : "unverifiable";
    if (queryResult.status !== expectedStatus) throw new ResearchDeltaError(`query ${queryId} status must match its candidate claim statuses`);
  }
  const sourceByCandidateId = new Map();
  for (const row of delta.sources) {
    onlyKeys(row, SOURCE_KEYS, `candidate source ${row?.id || "?"}`);
    if (!nonEmpty(row.id) || sourceByCandidateId.has(row.id) || !nonEmpty(row.title) || !nonEmpty(row.publisher) || !nonEmpty(row.tier) || !nonEmpty(row.type) || !nonEmpty(row.locator) || !Array.isArray(row.supports)) throw new ResearchDeltaError(`candidate source ${row?.id || "(missing)"} is malformed or duplicated`);
    row.url = canonicalUrl(row.url, `candidate source ${row.id} URL`);
    if (row.supports.some(id => !nonEmpty(id)) || new Set(row.supports).size !== row.supports.length) throw new ResearchDeltaError(`candidate source ${row.id} has invalid or duplicate supports[]`);
    sourceByCandidateId.set(row.id, row);
  }
  const supportPairs = new Set();
  for (const claim of delta.claims) {
    for (const [index, row] of claim.support.entries()) {
      onlyKeys(row, SUPPORT_KEYS, `candidate claim ${claim.id} support[${index}]`);
      // Workers sometimes report confidence as a probability (0.98); the ledger convention is a label (2026-09-27).
      if (typeof row.confidence === "number" && Number.isFinite(row.confidence)) row.confidence = row.confidence >= 0.8 ? "high" : row.confidence >= 0.5 ? "medium" : "low";
      if (!nonEmpty(row.source_id) || !sourceByCandidateId.has(row.source_id) || !nonEmpty(row.quoted_passage) || !nonEmpty(row.locator) || !nonEmpty(row.source_tier) || !nonEmpty(row.confidence)) throw new ResearchDeltaError(`candidate claim ${claim.id} support[${index}] is incomplete`);
      row.source_url = canonicalUrl(row.source_url, `candidate claim ${claim.id} support URL`);
      const source = sourceByCandidateId.get(row.source_id);
      // Ledger convention: a support row's tier is descriptive ("Tier 1 — Bureau of Reclamation project data") while
      // the source record carries the bare tier ("Tier 1"); they must agree on the tier itself (2026-09-27).
      const tierOf = value => String(value || "").match(/^\s*tier\s*(\d+)/i)?.[1] || null;
      if (row.source_url !== source.url || !tierOf(row.source_tier) || tierOf(row.source_tier) !== tierOf(source.tier)) throw new ResearchDeltaError(`candidate claim ${claim.id} support[${index}] does not match its source record`);
      if (!source.supports.includes(claim.id)) throw new ResearchDeltaError(`candidate source ${source.id} does not cross-reference claim ${claim.id}`);
      const hits = searchByQuery.get(String(claim.query_id)) || [];
      const hit = hits.find(item => item.url === source.url);
      if (!hit || hit.primaryOfficial !== true || !/^tier\s*1\b/i.test(hit.tier) || !/^tier\s*1\b/i.test(source.tier)) throw new ResearchDeltaError(`verified support for ${claim.id} must resolve to a searched primary/official Tier 1 result`);
      if (hit.publisher.trim().toLowerCase() !== source.publisher.trim().toLowerCase() || hit.tier !== source.tier) throw new ResearchDeltaError(`candidate source ${source.id} publisher/tier disagrees with its live search result`);
      supportPairs.add(`${claim.id}\u0000${source.id}`);
    }
  }
  for (const source of delta.sources) {
    for (const claimId of source.supports) {
      const claim = claimByCandidateId.get(String(claimId));
      if (!claim || !claim.support.some(row => row.source_id === source.id)) throw new ResearchDeltaError(`candidate source ${source.id} references missing or unsupported claim ${claimId}`);
    }
  }
  for (const claim of delta.claims) {
    if (claim.status === "verified" && !claim.support.some(row => supportPairs.has(`${claim.id}\u0000${row.source_id}`))) throw new ResearchDeltaError(`verified candidate claim ${claim.id} has no cross-referenced source support`);
  }
  const allCandidateIds = new Set(delta.claims.map(row => String(row.id)));
  for (const existingId of existing.claimById.keys()) if (allCandidateIds.has(existingId)) throw new ResearchDeltaError(`candidate claim id ${existingId} collides with an existing immutable claim`);
  const sourceUrls = new Set();
  for (const source of delta.sources) {
    if (sourceUrls.has(source.url)) throw new ResearchDeltaError(`candidate source URLs must be unique within the delta: ${source.url}`);
    sourceUrls.add(source.url);
  }
  if (delta.sources.length > MAX_RESEARCH_SOURCE_PAGES) throw new ResearchDeltaError(`candidate source count exceeds the bounded maximum ${MAX_RESEARCH_SOURCE_PAGES}`);
  return {queryIds, searchByQuery, queryResultById, claimByCandidateId, sourceByCandidateId};
}

function nextNumericId(prefix, rows) {
  let max = 0;
  for (const row of rows) {
    const match = String(row?.id || "").match(new RegExp(`^${prefix}(\\d+)$`, "i"));
    if (match) max = Math.max(max, Number(match[1]));
  }
  return value => `${prefix}${String(value).padStart(2, "0")}`;
}

function safeDate(now) {
  const date = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(date.getTime())) throw new ResearchDeltaError("research merge clock is invalid");
  return date.toISOString().slice(0, 10);
}

async function validateQuotes({delta, shape, fetchImpl, now}) {
  const pageByUrl = new Map();
  const validSupportByClaim = new Map();
  const accessDate = safeDate(now);
  for (const claim of delta.claims) {
    const validRows = [];
    for (const support of claim.support) {
      const source = shape.sourceByCandidateId.get(support.source_id);
      const response = pageByUrl.get(source.url) || await fetchResearchPage(source.url, fetchImpl);
      pageByUrl.set(source.url, response);
      const quote = normalizePassage(support.quoted_passage);
      if (!response.ok || !quote || !response.text.includes(quote)) continue;
      validRows.push({...support, source_id: source.id, source_url: source.url, access_date: accessDate});
    }
    if (claim.status === "verified" && validRows.length === 0) {
      validSupportByClaim.set(claim.id, {status: "unverifiable", reason: "The claimed quote could not be confirmed verbatim in the fetched primary/official source page." , support: []});
    } else {
      validSupportByClaim.set(claim.id, {status: claim.status, reason: claim.reason || null, support: validRows});
    }
  }
  return {validSupportByClaim, pageByUrl, accessDate};
}

function renderJsonLike(original, value) {
  const hasBom = original.charCodeAt(0) === 0xFEFF;
  const content = hasBom ? original.slice(1) : original;
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const indentMatch = content.match(/\n( +)\S/);
  const indent = indentMatch ? indentMatch[1].length : 2;
  let rendered = JSON.stringify(value, null, indent).replace(/\n/g, eol);
  if (!rendered.endsWith(eol)) rendered += eol;
  return `${hasBom ? "\uFEFF" : ""}${rendered}`;
}

const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const writeExclusive = (file, value) => fs.writeFileSync(file, value, {flag: "wx"});
function assertInsideRoot(root, relative) {
  if (typeof relative !== "string" || path.isAbsolute(relative) || relative.split(/[\\/]/).some(part => !part || part === "." || part === "..")) throw new ResearchDeltaError("research merge transaction contains an unsafe path");
  const base = path.resolve(root), target = path.resolve(base, relative);
  if (!target.startsWith(`${base}${path.sep}`)) throw new ResearchDeltaError("research merge transaction escapes the project root");
  let cursor = base;
  for (const part of relative.split(/[\\/]/)) {
    cursor = path.join(cursor, part);
    if (fs.existsSync(cursor) && fs.lstatSync(cursor).isSymbolicLink()) throw new ResearchDeltaError(`research merge transaction refuses symlink/junction path component: ${relative}`);
  }
  return target;
}
function removeOwnedTransactionDirectory(root, directory) {
  const target = assertInsideRoot(root, directory);
  if (!fs.existsSync(target)) return;
  const stat = fs.lstatSync(target);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new ResearchDeltaError("refusing to remove an unexpected research transaction path");
  fs.rmSync(target, {recursive: true, force: true});
}

export async function recoverPendingResearchMerge({root, episode}) {
  const relativePending = `research/${episode}/evidence_merge.pending.json`;
  const pendingFile = assertInsideRoot(root, relativePending);
  if (!fs.existsSync(pendingFile)) return {recovered: false};
  let pending;
  try { pending = JSON.parse(fs.readFileSync(pendingFile, "utf8").replace(/^\uFEFF/, "")); }
  catch { throw new ResearchDeltaError("pending evidence merge checkpoint is malformed; refusing to read or write claim ledgers", "RESEARCH_MERGE_PENDING_INVALID"); }
  if (pending?.schemaVersion !== 1 || pending.episode !== episode || !Array.isArray(pending.files) || !nonEmpty(pending.transactionDir)) throw new ResearchDeltaError("pending evidence merge checkpoint has an invalid binding; refusing to read or write claim ledgers", "RESEARCH_MERGE_PENDING_INVALID");
  const txnDir = assertInsideRoot(root, pending.transactionDir);
  const txnStat = fs.existsSync(txnDir) ? fs.lstatSync(txnDir) : null;
  if (!txnStat?.isDirectory() || txnStat.isSymbolicLink()) throw new ResearchDeltaError("pending evidence merge backups are missing or unsafe; refusing to read or write claim ledgers", "RESEARCH_MERGE_PENDING_INVALID");
  for (const row of pending.files) {
    if (!isObject(row) || !nonEmpty(row.path) || !nonEmpty(row.backup) || !/^[a-f0-9]{64}$/.test(row.beforeSha256) || !/^[a-f0-9]{64}$/.test(row.afterSha256)) throw new ResearchDeltaError("pending evidence merge file binding is malformed", "RESEARCH_MERGE_PENDING_INVALID");
    const target = assertInsideRoot(root, row.path), backup = assertInsideRoot(root, row.backup);
    const before = fs.readFileSync(backup);
    if (sha256(before) !== row.beforeSha256) throw new ResearchDeltaError(`pending evidence merge backup hash mismatch: ${row.path}`, "RESEARCH_MERGE_PENDING_INVALID");
    const current = fs.existsSync(target) ? fs.readFileSync(target) : null;
    if (current && sha256(current) !== row.beforeSha256 && sha256(current) !== row.afterSha256) throw new ResearchDeltaError(`pending evidence merge target drifted: ${row.path}`, "RESEARCH_MERGE_PENDING_INVALID");
    const temp = `${target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.rollback`;
    writeExclusive(temp, before);
    renameWithRetry(temp, target, {removeSourceOnFailure: true});
  }
  fs.rmSync(pendingFile, {force: true});
  removeOwnedTransactionDirectory(root, pending.transactionDir);
  return {recovered: true, transactionId: pending.transactionId || null};
}

export function writeResearchMergeTransaction({root, episode, outputs}) {
  const txnId = crypto.randomUUID();
  const relativeDir = `research/${episode}/.evidence-merge-${txnId}`;
  const txnDir = assertInsideRoot(root, relativeDir);
  fs.mkdirSync(txnDir, {recursive: false});
  const pendingFile = assertInsideRoot(root, `research/${episode}/evidence_merge.pending.json`);
  const staged = [];
  try {
    const rows = [];
    for (const [index, [relative, afterText]] of outputs.entries()) {
      const target = assertInsideRoot(root, relative);
      const before = fs.readFileSync(target);
      const backupRelative = `${relativeDir}/before-${index}.bin`;
      writeExclusive(assertInsideRoot(root, backupRelative), before);
      const after = Buffer.from(afterText, "utf8");
      const temp = `${target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
      writeExclusive(temp, after);
      staged.push({relative, target, temp, before, after});
      rows.push({path: relative, backup: backupRelative, beforeSha256: sha256(before), afterSha256: sha256(after)});
    }
    writeExclusive(pendingFile, `${JSON.stringify({schemaVersion: 1, episode, transactionId: txnId, transactionDir: relativeDir, files: rows}, null, 2)}\n`);
    for (const entry of staged) renameWithRetry(entry.temp, entry.target, {removeSourceOnFailure: true});
    fs.rmSync(pendingFile, {force: true});
    removeOwnedTransactionDirectory(root, relativeDir);
    return {transactionId: txnId};
  } catch (error) {
    for (const entry of staged) {
      try {
        if (fs.existsSync(entry.temp)) fs.rmSync(entry.temp, {force: true});
        const current = fs.existsSync(entry.target) ? fs.readFileSync(entry.target) : null;
        if (current && sha256(current) === sha256(entry.after)) {
          const rollback = `${entry.target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.rollback`;
          writeExclusive(rollback, entry.before);
          renameWithRetry(rollback, entry.target, {removeSourceOnFailure: true});
        }
      } catch { /* the durable pending checkpoint makes the next invocation fail closed */ }
    }
    if (!fs.existsSync(pendingFile)) removeOwnedTransactionDirectory(root, relativeDir);
    throw error;
  }
}

export async function verifyAndMergeResearchDelta({
  root = process.cwd(), episode, queryPlan, expectedQueryPlanSha256, delta,
  claimsLedger, sourcesLedger, fetchImpl = globalThis.fetch, now = new Date(), candidateLedgerDeltaSha256 = null,
} = {}) {
  const normalizedEpisode = String(episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(normalizedEpisode)) throw new ResearchDeltaError("episode must match EP###");
  if (typeof fetchImpl !== "function") throw new ResearchDeltaError("an injected or live source fetcher is required");
  const existing = assertExistingLedgers(claimsLedger, sourcesLedger);
  const shape = validateDelta({episode: normalizedEpisode, queryPlan, delta, expectedQueryPlanSha256, existing});
  const checked = await validateQuotes({delta, shape, fetchImpl, now});
  const today = safeDate(now);
  const claimsOut = structuredClone(claimsLedger), sourcesOut = structuredClone(sourcesLedger);
  const finalClaimId = nextNumericId("C", claimsLedger.claims);
  const finalSourceId = nextNumericId("S", sourcesLedger.sources);
  let nextClaimNumber = Math.max(0, ...claimsLedger.claims.map(row => Number(String(row.id).match(/^C(\d+)$/i)?.[1] || 0)));
  let nextSourceNumber = Math.max(0, ...sourcesLedger.sources.map(row => Number(String(row.id).match(/^S(\d+)$/i)?.[1] || 0)));
  const claimIdMap = new Map();
  for (const claim of delta.claims) claimIdMap.set(claim.id, finalClaimId(++nextClaimNumber));
  const sourceIdMap = new Map();
  for (const source of delta.sources) {
    const existingSource = existing.sourceByUrl.get(source.url);
    if (existingSource) {
      // The existing ledger record is authoritative for a URL it already holds: a worker's re-described title/type
      // must not block the merge (Video 1, 2026-09-27). Only a different evidence tier is a real conflict.
      const tierOf = value => String(value || "").match(/^\s*tier\s*(\d+)/i)?.[1] || null;
      if (tierOf(existingSource.tier) !== tierOf(source.tier)) throw new ResearchDeltaError(`candidate source tier disagrees with existing source for ${source.url}`);
      sourceIdMap.set(source.id, existingSource.id);
    } else sourceIdMap.set(source.id, finalSourceId(++nextSourceNumber));
  }
  const mergedClaims = [];
  for (const candidate of delta.claims) {
    const checkedClaim = checked.validSupportByClaim.get(candidate.id);
    const status = checkedClaim.status;
    const support = checkedClaim.support.map(row => ({...row, source_id: sourceIdMap.get(row.source_id)}));
    const claim = {
      id: claimIdMap.get(candidate.id),
      query_id: String(candidate.query_id),
      status,
      claim: candidate.claim.trim(),
      safe_wording: candidate.safe_wording.trim(),
      support,
      ...(status !== "verified" ? {reason: checkedClaim.reason || candidate.reason} : {}),
    };
    mergedClaims.push(claim);
  }
  const sourceByFinalId = new Map();
  for (const source of delta.sources) {
    const finalId = sourceIdMap.get(source.id);
    const prior = existing.sourceById.get(finalId);
    if (prior) {
      sourceByFinalId.set(finalId, sourcesOut.sources.find(row => row.id === finalId));
      continue;
    }
    const finalSource = {
      id: finalId,
      title: source.title.trim(),
      url: source.url,
      publisher: source.publisher.trim(),
      tier: source.tier.trim(),
      type: source.type.trim(),
      locator: source.locator.trim(),
      accessed: today,
      supports: [],
      ...(nonEmpty(source.notes) ? {notes: source.notes.trim()} : {}),
    };
    sourceByFinalId.set(finalId, finalSource);
  }
  for (const claim of mergedClaims) {
    for (const row of claim.support) {
      const source = sourceByFinalId.get(row.source_id) || existing.sourceById.get(row.source_id);
      if (!source) throw new ResearchDeltaError(`merged claim ${claim.id} has no source ${row.source_id}`);
      if (!source.supports.includes(claim.id)) source.supports.push(claim.id);
    }
  }
  const actuallyUsedSourceIds = new Set(mergedClaims.flatMap(claim => claim.support.map(row => row.source_id)));
  for (const source of sourceByFinalId.values()) {
    if (!existing.sourceById.has(source.id) && actuallyUsedSourceIds.has(source.id)) sourcesOut.sources.push(source);
  }
  // Existing claims are copied byte-for-byte as values and are never edited, even when a newer
  // research attempt reports a conflicting or stronger passage.
  claimsOut.claims = [...claimsLedger.claims, ...mergedClaims];
  claimsOut.status_counts = countStatuses(claimsOut.claims);
  claimsOut.access_date = today;
  sourcesOut.access_date = today;
  for (const source of sourceByFinalId.values()) {
    if (!existing.sourceById.has(source.id) || !actuallyUsedSourceIds.has(source.id)) continue;
    const oldSource = existing.sourceById.get(source.id);
    const added = source.supports.filter(id => !oldSource.supports.includes(id));
    if (added.length) {
      const target = sourcesOut.sources.find(row => row.id === source.id);
      target.supports = [...oldSource.supports, ...added];
    }
  }
  const finalClaimIdsByQuery = new Map();
  for (const claim of mergedClaims) {
    if (!finalClaimIdsByQuery.has(claim.query_id)) finalClaimIdsByQuery.set(claim.query_id, []);
    finalClaimIdsByQuery.get(claim.query_id).push(claim.id);
  }
  const queryResults = delta.queryResults.map(row => {
    const candidates = mergedClaims.filter(claim => claim.query_id === String(row.queryId));
    const statuses = candidates.map(claim => claim.status);
    const status = statuses.includes("disputed") ? "disputed" : statuses.length && statuses.every(value => value === "verified") ? "verified" : "unverifiable";
    const reason = status === "verified" ? null : candidates.find(claim => claim.status !== "verified")?.reason || row.reason || "No directly supporting quote could be confirmed from an accessible primary/official source.";
    return {queryId: String(row.queryId), status, claimIds: finalClaimIdsByQuery.get(String(row.queryId)) || [], ...(reason ? {reason} : {})};
  });
  const queryById = new Map(queryPlan.items.map(item => [String(item.id), item]));
  const resultRows = queryResults.map(row => ({
    item: queryById.get(row.queryId),
    evidence: row.claimIds,
    status: row.status,
    ...(row.reason ? {reason: row.reason} : {}),
  }));
  let classification = null;
  if (queryResults.some(row => row.status !== "verified")) classification = "unresolved-evidence";
  const evidenceResearch = {
    schemaVersion: 1,
    episode: normalizedEpisode,
    generatedAt: (now instanceof Date ? now : new Date(now)).toISOString(),
    mode: "live-research-merged",
    domainStrategy: queryPlan.domainStrategy || null,
    strategyProvenance: queryPlan.strategyProvenance || null,
    inputFile: queryPlan.inputFile || null,
    inputSha256: queryPlan.inputSha256 || null,
    queryPlanSha256: expectedQueryPlanSha256,
    candidateLedgerDeltaSha256: /^[a-f0-9]{64}$/.test(String(candidateLedgerDeltaSha256 || ""))
      ? candidateLedgerDeltaSha256
      : sha256(Buffer.from(JSON.stringify(delta))),
    requiresLiveWebResearch: queryPlan.items.length > 0,
    evidenceAuthority: "verified-claims-only",
    statusCounts: countStatuses(mergedClaims),
    classification,
    results: resultRows,
    unmatchedFactualSentences: queryResults.filter(row => row.status !== "verified").map(row => ({queryId: row.queryId, text: String(queryById.get(row.queryId)?.query || ""), status: row.status, reason: row.reason})),
  };
  return {
    claimsLedger: claimsOut,
    sourcesLedger: sourcesOut,
    evidenceResearch,
    queryResults,
    unresolvedCount: queryResults.filter(row => row.status !== "verified").length,
    statusCounts: claimsOut.status_counts,
  };
}

export function serializeResearchMerge({claimsOriginal, sourcesOriginal, researchOriginal, result}) {
  return {
    claims: renderJsonLike(claimsOriginal, result.claimsLedger),
    sources: renderJsonLike(sourcesOriginal, result.sourcesLedger),
    research: renderJsonLike(researchOriginal, result.evidenceResearch),
  };
}
