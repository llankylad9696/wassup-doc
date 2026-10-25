import {URL} from "node:url";

/**
 * Canonical source-query contract.
 *
 * A provider query is not necessarily a keyword search.  The contract is kept
 * beside the adapters so the scheduler, cache boundary, and adapter invocation
 * all validate the same typed request before any external work is attempted.
 */
export const SOURCE_QUERY_KINDS = Object.freeze(["keyword", "domain", "url", "identifier", "spatial"]);
export const SOURCE_QUERY_CONTRACT_IDENTITY_MISMATCH = "SOURCE_QUERY_CONTRACT_IDENTITY_MISMATCH";

const contract = (queryKinds, operation, endpoint, filters = null) => Object.freeze({
  queryKinds: Object.freeze([...queryKinds]),
  operation,
  endpoint,
  ...(filters ? {filters: Object.freeze({...filters, ...(Array.isArray(filters.license) ? {license: Object.freeze([...filters.license])} : {})})} : {}),
});

// These are the executable adapter operations, not a provider-specific query
// exception list.  Adding an adapter requires declaring its supported kind here.
export const SOURCE_QUERY_CONTRACTS = Object.freeze({
  wikimedia: contract(["keyword"], "commons-search", "https://commons.wikimedia.org/w/api.php"),
  "commons-agency": contract(["keyword"], "commons-agency-search", "https://commons.wikimedia.org/w/api.php"),
  "web-discovery": contract(["keyword"], "institutional-page-discovery", "https://en.wikipedia.org/w/api.php"),
  loc: contract(["keyword"], "catalog-search-iiif-and-text-services", "https://www.loc.gov/{segment}/"),
  europeana: contract(["keyword"], "record-search", "https://api.europeana.eu/record/v2/search.json"),
  smithsonian: contract(["keyword"], "openaccess-search", "https://api.si.edu/openaccess/api/v1.0/search"),
  "internet-archive": contract(["keyword"], "advanced-search", "https://archive.org/advancedsearch.php"),
  openverse: contract(["keyword"], "media-search", "https://api.openverse.org/v1/{images|audio}/"),
  nara: contract(["keyword"], "records-search", "https://catalog.archives.gov/api/v2/records/search"),
  dpla: contract(["keyword"], "items-search", "https://api.dp.la/v2/items"),
  dvids: contract(["keyword"], "search-and-asset", "https://api.dvidshub.net/search"),
  "noaa-photo": contract(["keyword"], "photo-search", "https://www.noaa.gov/digital-library"),
  usgs: contract(["keyword"], "sciencebase-search", "https://www.sciencebase.gov/catalog/items"),
  "usgs-3dep": contract(["spatial"], "terrain-profile-and-dem-tiles", "https://api.water.usgs.gov/nldi/pygeoapi/processes/nldi-xsatendpts/execution"),
  trove: contract(["keyword"], "result-search", "https://api.trove.nla.gov.au/v3/result"),
  pexels: contract(["keyword"], "media-search", "https://api.pexels.com/v1/{search|videos/search}"),
  pixabay: contract(["keyword"], "media-search", "https://pixabay.com/api/{|videos/}"),
  unsplash: contract(["keyword"], "photo-search", "https://api.unsplash.com/search/photos"),
  freesound: contract(["keyword"], "sound-search", "https://freesound.org/apiv2/search/"),
  nasa: contract(["keyword"], "media-search", "https://images-api.nasa.gov/search"),
  "nasa-svs": contract(["keyword"], "svs-search-and-item-detail", "https://svs.gsfc.nasa.gov/api/search/"),
  "nasa-3d": contract(["keyword"], "repository-tree-search", "https://api.github.com/repos/nasa/NASA-3D-Resources/git/trees/main"),
  polyhaven: contract(["keyword"], "semantic-model-search", "https://api.polyhaven.com/search"),
  sketchfab: contract(["keyword"], "downloadable-cc-model-search", "https://api.sketchfab.com/v3/search", {mediaType: "model3d", downloadable: true, license: ["cc0", "by", "by-sa"]}),
  "logo-dev": contract(["keyword"], "brand-search", "https://api.logo.dev/search"),
  brandfetch: contract(["domain"], "brand-search-and-logo-head", "https://api.brandfetch.io/v2/search/{name}"),
  klipy: contract(["keyword"], "media-search", "https://api.klipy.com/v2/search"),
  youtube: contract(["keyword"], "transformative-search", "ytsearchN"),
  "fixture-local": contract(["keyword"], "fixture-corpus-search", "local-fixture-manifest"),
});

const text = value => String(value ?? "").trim();
const lower = value => text(value).toLowerCase();
const CONTRACT_ERROR = "source-query-contract-invalid";

function fail(message, code = CONTRACT_ERROR) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

export function failSourceQueryContractIdentity(message) {
  fail(message, SOURCE_QUERY_CONTRACT_IDENTITY_MISMATCH);
}

function normalizeKeyword(value) {
  const normalized = text(value).replace(/\s+/g, " ");
  if (!normalized) fail("keyword query is empty");
  return normalized;
}

function normalizeIdentifier(value) {
  const normalized = text(value).replace(/\s+/g, " ");
  if (!normalized || normalized.length > 240) fail("identifier query is empty or too long");
  if (/[\u0000-\u001f\u007f]/.test(normalized)) fail("identifier query contains control characters");
  return normalized;
}

function normalizeDomain(value) {
  const raw = text(value).toLowerCase().replace(/\.$/, "");
  if (!raw || /^https?:\/\//i.test(raw) || raw.includes("/") || raw.includes("?") || raw.includes("#") || raw.includes("@"))
    fail(`domain query is not a hostname: ${value}`);
  if (raw.length > 253 || !/^[a-z0-9.-]+$/i.test(raw) || raw.startsWith(".") || raw.endsWith(".") || raw.includes(".."))
    fail(`domain query is malformed: ${value}`);
  const labels = raw.split(".");
  if (labels.length < 2 || labels.some(label => !label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label)))
    fail(`domain query is malformed: ${value}`);
  const parsed = new URL(`https://${raw}`);
  if (parsed.hostname !== raw) fail(`domain query normalized hostname changed: ${value}`);
  return raw;
}

function normalizeUrl(value) {
  const raw = text(value);
  let parsed;
  try { parsed = new URL(raw); } catch { fail(`url query is malformed: ${value}`); }
  if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname) fail(`url query must be http(s): ${value}`);
  return parsed.toString();
}

export function getSourceQueryContract(providerId) {
  const id = lower(providerId);
  const value = SOURCE_QUERY_CONTRACTS[id];
  if (!value) fail(`provider has no declared source query contract: ${providerId}`, "source-query-provider-unsupported");
  return value;
}

export function normalizeSourceQueryValue(queryKind, value) {
  const kind = lower(queryKind);
  if (!SOURCE_QUERY_KINDS.includes(kind)) fail(`unsupported source query kind: ${queryKind}`, "source-query-kind-unsupported");
  if (kind === "keyword") return normalizeKeyword(value);
  if (kind === "domain") return normalizeDomain(value);
  if (kind === "url") return normalizeUrl(value);
  if (kind === "spatial") return normalizeKeyword(value);
  return normalizeIdentifier(value);
}

// QueryVariantV1 labels a variant by its query-builder family (text, archival, stock, audio, map, data, model3d); the
// adapter executes the provider's declared source kind. Without this mapping no built P04 variant could execute (2026-10-11).
const QUERY_BUILDER_FAMILIES = Object.freeze(["text", "archival", "stock", "audio", "map", "data", "model3d"]);
export function inferSourceQueryKind(providerId, queryKind = null) {
  const declared = getSourceQueryContract(providerId);
  const family = lower(queryKind);
  const requested = family && QUERY_BUILDER_FAMILIES.includes(family) && !SOURCE_QUERY_KINDS.includes(family) ? declared.queryKinds[0] : lower(queryKind || declared.queryKinds[0]);
  if (!declared.queryKinds.includes(requested))
    fail(`${providerId} does not support queryKind=${requested}`, "source-query-kind-mismatch");
  return requested;
}

export function sourceQueryDescriptor({providerId, queryKind = null, query, operation = null, endpoint = null, requireQueryKind = false} = {}) {
  const id = lower(providerId);
  const declared = getSourceQueryContract(id);
  if (requireQueryKind && !text(queryKind)) failSourceQueryContractIdentity(`${id} source queryKind is missing from the sealed work order`);
  const kind = inferSourceQueryKind(id, queryKind);
  const normalizedQuery = normalizeSourceQueryValue(kind, query);
  if (operation != null && text(operation) !== declared.operation)
    fail(`${id} source operation does not match query contract`, "source-query-operation-mismatch");
  if (endpoint != null && text(endpoint) !== declared.endpoint)
    fail(`${id} source endpoint does not match query contract`, "source-query-endpoint-mismatch");
  return {providerId: id, queryKind: kind, query: normalizedQuery, normalizedQuery, operation: declared.operation, endpoint: declared.endpoint};
}

export function validateSourceWorkItem(workItem = {}) {
  const descriptor = sourceQueryDescriptor({...workItem, requireQueryKind: true});
  const required = ["requirementId", "sourceWorkId", "recoveryId", "recoveryToken", "strategyFingerprint"];
  for (const field of required) if (!text(workItem[field])) fail(`source work item is missing ${field}`);
  if (!/^S15R-EP\d{3}-[A-Za-z0-9._:-]{8,200}$/.test(text(workItem.recoveryId))) fail("source work item recoveryId is malformed");
  if (!/^[A-Za-z0-9._:-]{8,200}$/.test(text(workItem.recoveryToken))) fail("source work item recoveryToken is malformed");
  if (!/^[a-f0-9]{64}$/i.test(text(workItem.strategyFingerprint))) fail("source work item strategyFingerprint is malformed");
  const budget = workItem.budget || {};
  if (!Number.isInteger(Number(budget.maxResults)) || Number(budget.maxResults) < 1) fail("source work item budget is malformed");
  if (workItem.manifestSha256 != null && !/^[a-f0-9]{64}$/i.test(text(workItem.manifestSha256))) fail("source work item manifest hash is malformed");
  if (workItem.workOrderHash != null && !/^[a-f0-9]{64}$/i.test(text(workItem.workOrderHash))) fail("source work item work-order hash is malformed");
  return {...descriptor, requirementId: text(workItem.requirementId), recoveryId: text(workItem.recoveryId), recoveryToken: text(workItem.recoveryToken), strategyFingerprint: lower(workItem.strategyFingerprint), budget: {maxResults: Number(budget.maxResults)}};
}

export function createSourceQueryTelemetry() {
  return {
    schemaVersion: 1,
    logicalSourceWorkUnits: 0,
    adapterInvocations: 0,
    networkRequests: 0,
    providerResponses: 0,
    rowsReturned: 0,
    rowsNormalized: 0,
    rowsMaterialized: 0,
    historicalRejects: 0,
    duplicateRejects: 0,
    freshRows: 0,
    newEligibleSolverEdges: 0,
    typedPreAdapterRejections: 0,
    cacheHits: 0,
    dispatchTrace: [],
  };
}

/** Validate the typed request, then invoke exactly the supplied adapter. */
export async function dispatchSourceQuery({providerId, queryKind, query, operation, endpoint, adapter, telemetry = null, options = {}} = {}) {
  let descriptor;
  try {
    descriptor = sourceQueryDescriptor({providerId, queryKind, query, operation, endpoint});
  } catch (error) {
    if (telemetry && typeof telemetry === "object") telemetry.typedPreAdapterRejections = Number(telemetry.typedPreAdapterRejections || 0) + 1;
    throw error;
  }
  if (typeof adapter !== "function") fail("source adapter invocation is missing", "source-adapter-missing");
  if (telemetry && typeof telemetry === "object") telemetry.adapterInvocations = Number(telemetry.adapterInvocations || 0) + 1;
  if (telemetry && typeof telemetry === "object" && Array.isArray(telemetry.dispatchTrace) && options?.sourceQueryTrace) {
    telemetry.dispatchTrace.push({...options.sourceQueryTrace, phase: "adapter", provider: descriptor.providerId, queryKind: descriptor.queryKind, query: descriptor.normalizedQuery, operation: descriptor.operation, endpoint: descriptor.endpoint});
  }
  const result = await adapter(descriptor.normalizedQuery, {...options, queryContract: descriptor});
  if (telemetry && typeof telemetry === "object") {
    telemetry.providerResponses = Number(telemetry.providerResponses || 0) + 1;
    const rows = Array.isArray(result?.candidates) ? result.candidates.length : 0;
    telemetry.rowsReturned = Number(telemetry.rowsReturned || 0) + rows;
    telemetry.rowsNormalized = Number(telemetry.rowsNormalized || 0) + rows;
  }
  return result;
}
