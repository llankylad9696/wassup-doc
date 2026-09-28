import {MAX_ITEMS_PER_REQUEST, hashCanonical} from "./media_flow_identity.mjs";

export const POOL_CATALOG_ADAPTER_SCHEMA = "pool-catalog-adapter.v1";
export const POOL_CATALOG_MEDIA_TYPE = "image";
export const POOL_CATALOG_CLASSES = Object.freeze({
  maps: Object.freeze({assetType: "map", sourceTypes: Object.freeze(["map", "maps", "map-layer", "cartographic"])}),
  diagrams: Object.freeze({assetType: "diagram", sourceTypes: Object.freeze(["diagram", "diagrams", "chart", "infographic"])}),
  three_d: Object.freeze({assetType: "model3d", sourceTypes: Object.freeze(["3d", "3-d", "model3d", "3d-model", "3-d-model", "three-dimensional-model", "model"])}),
});

const text = value => typeof value === "string" ? value.normalize("NFKC").replace(/\s+/g, " ").trim() : "";
const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const TRANSPORT_CODES = new Set(["ECONNRESET", "ETIMEDOUT", "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH"]);
const KNOWN_LICENSE = /\b(?:cc0|creative commons|cc by(?:-sa)?(?:\s*\d(?:\.\d)?)?|public domain|nasa media usage guidelines)\b/i;
const RESTRICTED = /\b(?:all rights reserved|restricted|non.?commercial only|no commercial use|permission required|withdrawn|expired)\b/i;

function requiredText(value, label) {
  const normalized = text(value);
  if (!normalized) throw Object.assign(new TypeError(`${label} is required`), {code: "POOL_CATALOG_RECORD_INVALID"});
  return normalized;
}

function canonicalHttpsUrl(value, label, {optional = false} = {}) {
  if (value == null || value === "") {
    if (optional) return null;
    throw Object.assign(new TypeError(`${label} is required`), {code: "POOL_CATALOG_RECORD_INVALID"});
  }
  let url;
  try { url = new URL(String(value)); }
  catch { throw Object.assign(new TypeError(`${label} must be an absolute HTTPS URL`), {code: "POOL_CATALOG_RECORD_INVALID"}); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw Object.assign(new TypeError(`${label} must be canonical HTTPS without userinfo, query, or fragment`), {code: "POOL_CATALOG_UNSAFE_URL"});
  }
  return url.href;
}

function normalizedRights(record, providerId, providerAssetId, recordUrl) {
  const rightsRecord = record.rights && typeof record.rights === "object" && !Array.isArray(record.rights) ? record.rights : {};
  const rawRights = text(record.rawRights || record.license || rightsRecord.statement || rightsRecord.license || rightsRecord.name);
  const license = text(record.license || rightsRecord.license || (KNOWN_LICENSE.test(rawRights) ? rawRights : "")) || null;
  const attribution = text(record.attribution || rightsRecord.attribution || record.creator) || null;
  const rightsUrl = canonicalHttpsUrl(record.rightsUrl || rightsRecord.url || rightsRecord.rightsUrl, "rightsUrl", {optional: true});
  const scope = text(rightsRecord.scope || rightsRecord.useScope) || null;
  const sourceStatus = text(record.rightsStatus || rightsRecord.status).toLowerCase();
  const statusText = `${rawRights} ${license || ""} ${sourceStatus}`;
  const rightsStatus = RESTRICTED.test(statusText) || ["expired", "withdrawn", "restricted", "not-usable"].includes(sourceStatus)
    ? "not-usable"
    : KNOWN_LICENSE.test(statusText) ? "review-required" : "unknown";
  const rights = {license, statement: rawRights || null, attribution, scope, rightsUrl, sourceStatus: sourceStatus || null};
  const rightsEvidenceSha256 = hashCanonical({providerId, providerAssetId, recordUrl, rights});
  return {rawRights: rawRights || null, license, attribution, rightsStatus, rights, rightsEvidenceSha256};
}

/** Normalize one metadata record. This never fetches or stores media bytes. */
export function normalizePoolCatalogCandidate({catalogType, providerId, mediaType = POOL_CATALOG_MEDIA_TYPE, record} = {}) {
  const contract = POOL_CATALOG_CLASSES[catalogType];
  if (!contract) throw new TypeError(`unsupported pool catalog type: ${String(catalogType)}`);
  if (mediaType !== POOL_CATALOG_MEDIA_TYPE) throw new TypeError(`pool catalog previews must use ${POOL_CATALOG_MEDIA_TYPE} media bytes`);
  const sourceProviderId = requiredText(providerId, "providerId");
  if (!record || typeof record !== "object" || Array.isArray(record)) throw Object.assign(new TypeError("catalog record must be an object"), {code: "POOL_CATALOG_RECORD_INVALID"});
  const providerAssetId = requiredText(record.providerAssetId || record.assetId || record.id, "providerAssetId");
  const recordUrl = canonicalHttpsUrl(record.recordUrl || record.canonicalUrl, "recordUrl");
  const sourceUrl = canonicalHttpsUrl(record.sourceUrl || record.previewUrl || record.mediaUrl, "sourceUrl");
  const sourceType = text(record.sourceType || record.assetType || record.type).toLowerCase().replace(/[\s_]+/g, "-");
  if (sourceType && !contract.sourceTypes.includes(sourceType)) {
    throw Object.assign(new TypeError(`${catalogType} catalog record has mismatched source type`), {code: "POOL_CATALOG_TYPE_MISMATCH"});
  }
  const title = requiredText(record.title || record.name, "title");
  const description = text(record.description) || "";
  const creator = text(record.creator || record.author) || null;
  const modelSourceUrl = catalogType === "three_d"
    ? canonicalHttpsUrl(record.modelUrl || record.assetUrl, "modelUrl", {optional: true})
    : null;
  const rights = normalizedRights(record, sourceProviderId, providerAssetId, recordUrl);
  const sourceRecordSha256 = hashCanonical({
    catalogType,
    providerId: sourceProviderId,
    providerAssetId,
    recordUrl,
    sourceUrl,
    title,
    description,
    rightsEvidenceSha256: rights.rightsEvidenceSha256,
    modelSourceUrl,
  });
  const idHash = hashCanonical({schema: "pool-catalog-candidate.v1", catalogType, providerId: sourceProviderId, providerAssetId, recordUrl});
  const providerMetadata = {
    schemaVersion: 1,
    catalogType,
    sourceRecordSha256,
    ...(modelSourceUrl ? {modelSourceUrl} : {}),
  };
  return {
    id: `${sourceProviderId}:${idHash.slice(0, 24)}`,
    provider: sourceProviderId,
    providerId: providerAssetId,
    providerAssetId,
    sourceUrl,
    recordUrl,
    title,
    description,
    mediaType,
    assetType: contract.assetType,
    format: text(record.format) || null,
    previewUrl: sourceUrl,
    creator,
    ...rights,
    providerMetadata,
  };
}

/** Convert a source failure to an explicit unavailable/defer row without retaining error text. */
export function classifyPoolCatalogFailure(error, {catalogType, now = Date.now} = {}) {
  const status = Number(error?.status || error?.response?.status || 0);
  const code = String(error?.code || "");
  const message = String(error?.message || "").toLowerCase();
  const retryAfterMs = Math.max(0, Number(error?.retryAfterMs || 0));
  const quota = status === 429 || error?.deferClass === "quota" || status === 403 && /quota|rate.?limit/.test(message);
  const transport = !quota && (status >= 500 || error?.deferClass === "transport" || error?.name === "AbortError" || TRANSPORT_CODES.has(code) || /fetch failed|socket|transport|timed out/.test(message));
  if (quota || transport) {
    const deferClass = quota ? "quota" : "transport";
    const floorMs = quota ? 60_000 : 30_000;
    const eligibleAt = Number.isFinite(Date.parse(String(error?.eligibleAt || "")))
      ? new Date(Math.max(now(), Date.parse(error.eligibleAt))).toISOString()
      : new Date(now() + Math.max(retryAfterMs, floorMs)).toISOString();
    return {status: "deferred", kind: "provider-defer", catalogType, deferClass, eligibleAt, candidates: []};
  }
  const codeSafe = /^[A-Z0-9_-]{2,80}$/.test(code) ? code : "POOL_CATALOG_UNAVAILABLE";
  return {status: "unavailable", kind: "catalog-unavailable", catalogType, code: codeSafe, candidates: []};
}

/**
 * Build an injected, offline-testable catalog adapter. Complete rows carry the frozen S12 search
 * envelope; typed failures stay outside the all-or-nothing S12 provider matrix so an optional
 * catalog outage cannot stop unrelated ready S12 classes. loadRecords owns transport.
 */
export function createPoolCatalogSearchAdapter({catalogType, providerId, loadRecords, normalizeRecord, now = Date.now, maxResults = MAX_ITEMS_PER_REQUEST} = {}) {
  if (!POOL_CATALOG_CLASSES[catalogType]) throw new TypeError(`unsupported pool catalog type: ${String(catalogType)}`);
  const normalizedProvider = requiredText(providerId, "providerId");
  if (typeof loadRecords !== "function") throw new TypeError("pool catalog adapter requires an injected loadRecords function");
  if (typeof normalizeRecord !== "function") throw new TypeError("pool catalog adapter requires a record normalizer");
  if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > MAX_ITEMS_PER_REQUEST) throw new RangeError(`catalog result limit must be between 1 and ${MAX_ITEMS_PER_REQUEST}`);

  async function searchOutcome(job = {}) {
    if (job.providerId !== normalizedProvider || job.mediaType !== POOL_CATALOG_MEDIA_TYPE) {
      return {status: "unavailable", kind: "catalog-unavailable", catalogType, code: "POOL_CATALOG_JOB_MISMATCH", candidates: []};
    }
    let response;
    try { response = await loadRecords(job); }
    catch (error) { return classifyPoolCatalogFailure(error, {catalogType, now}); }
    if (response?.status === "unavailable" || response?.status === "deferred") {
      const sourceError = Object.assign(new Error("catalog source returned a typed status"), {
        code: response.code,
        status: response.status === "deferred" ? (response.deferClass === "quota" ? 429 : 503) : 404,
        deferClass: response.deferClass,
        eligibleAt: response.eligibleAt,
        retryAfterMs: response.retryAfterMs,
      });
      return classifyPoolCatalogFailure(sourceError, {catalogType, now});
    }
    if (!response || typeof response !== "object" || !Array.isArray(response.records)) {
      return {status: "unavailable", kind: "catalog-unavailable", catalogType, code: "POOL_CATALOG_RESPONSE_INVALID", candidates: []};
    }
    if (response.status && !["complete", "ok"].includes(response.status) || response.complete !== true || response.hasMore === true || response.next != null) {
      return {status: "unavailable", kind: "catalog-unavailable", catalogType, code: "POOL_CATALOG_PAGE_INCOMPLETE", candidates: []};
    }
    const limit = Math.min(maxResults, Number.isInteger(job.maxResults) && job.maxResults > 0 ? job.maxResults : maxResults);
    if (response.records.length > limit) {
      return {status: "unavailable", kind: "catalog-unavailable", catalogType, code: "POOL_CATALOG_OVER_CAP", candidates: []};
    }
    try {
      const candidates = response.records.map(record => normalizeRecord(record, {providerId: normalizedProvider, mediaType: POOL_CATALOG_MEDIA_TYPE}));
      const byId = new Map();
      for (const candidate of candidates) {
        if (!candidate || typeof candidate !== "object" || candidate.provider !== normalizedProvider || candidate.mediaType !== POOL_CATALOG_MEDIA_TYPE) throw Object.assign(new Error("catalog normalizer produced a mismatched candidate"), {code: "POOL_CATALOG_NORMALIZATION_INVALID"});
        const prior = byId.get(candidate.id);
        if (prior && hashCanonical(prior) !== hashCanonical(candidate)) throw Object.assign(new Error("catalog id has conflicting source records"), {code: "POOL_CATALOG_ID_COLLISION"});
        byId.set(candidate.id, candidate);
      }
      const ordered = [...byId.values()].sort((a, b) => cmp(a.id, b.id));
      const totalAvailable = Number(response.totalAvailable ?? ordered.length);
      if (!Number.isInteger(totalAvailable) || totalAvailable < ordered.length || totalAvailable > response.records.length) {
        throw Object.assign(new Error("catalog totalAvailable does not close over its complete page"), {code: "POOL_CATALOG_RESPONSE_INVALID"});
      }
      return {
        status: "complete",
        catalogType,
        response: {candidates: ordered, totalAvailable, responseShape: POOL_CATALOG_ADAPTER_SCHEMA, next: null},
      };
    } catch (error) {
      return {status: "unavailable", kind: "catalog-unavailable", catalogType, code: error.code || "POOL_CATALOG_NORMALIZATION_FAILED", candidates: []};
    }
  }

  return Object.freeze({catalogType, providerId: normalizedProvider, searchOutcome});
}
