import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {admitProtectedContext, carriedAnchorsMissing, PROTECTED_TEXT_QUERY_KINDS} from "./provider_protected_context.mjs";
import {ContractError, FIELD_STATES} from "./provider_contract_primitives.mjs";
export {ContractError, FIELD_STATES};

export const PROVIDER_CONTRACT_VERSION = "ProviderContractV2";
export const QUERY_VARIANT_VERSION = "1.0.0";
export const ROUTE_STATES = Object.freeze(["QUALIFIED", "INELIGIBLE", "DISABLED"]);
export const QUERY_WIDENING_STEPS = Object.freeze(["add-approved-synonyms"]);

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CONTRACT_FILE = path.join("build", "config", "provider_contracts.json");
const REQUIRED_SECTIONS = ["request", "query", "response", "pagination", "filters", "rights", "technical", "errorClasses"];
const ERROR_CLASSES = new Set([
  "SCHEMA_MISMATCH", "MISSING_FIELD", "AUTH_UNAVAILABLE", "RATE_LIMIT", "TRANSPORT_FAILURE",
  "PROVIDER_SHAPE_ERROR", "UNKNOWN_RIGHTS", "TECHNICAL_REJECT", "RELEVANCE_REJECT", "NO_COVERAGE",
  "CAPABILITY_UNAVAILABLE", "QUOTA_EXHAUSTED", "RENDER_FAILURE", "QA_FAILURE", "STALE_CHECKPOINT",
]);

function isPrivateOrLocalHost(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host === "::1" || host === "::") return true;
  const octets = host.split(".").map(Number);
  if (octets.length !== 4 || octets.some(value => !Number.isInteger(value) || value < 0 || value > 255)) return host.includes(":") && !/^[0-9a-f:]+$/i.test(host) ? true : host.includes(":") && /^(?:fc|fd|fe80):/i.test(host);
  const [a, b] = octets;
  return a === 0 || a === 10 || a === 127 || a >= 224 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168 || a === 100 && b >= 64 && b <= 127;
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalJson(value[key])]));
}

export function sha256(value) {
  const bytes = typeof value === "string" || Buffer.isBuffer(value)
    ? value
    : JSON.stringify(canonicalJson(value));
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function configPath(root) {
  if (typeof root === "string" && /\.json$/i.test(root)) return path.resolve(root);
  return path.resolve(root || DEFAULT_ROOT, CONTRACT_FILE);
}

// Parsed once per file version (size/mtime/ctime/ino): the provider frontier loads a contract for every page (EP001 P04 2026-10-12).
// Callers still receive a structuredClone of the entry, so the memo is never mutated.
const contractsDocumentMemo = new Map();
function readContractsDocument(file) {
  const stat = fs.statSync(file), key = `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.ino}`, hit = contractsDocumentMemo.get(file);
  if (hit?.key === key) return hit.document;
  const document = JSON.parse(fs.readFileSync(file, "utf8"));
  contractsDocumentMemo.set(file, {key, document});
  return document;
}

export function loadProviderContract(root = DEFAULT_ROOT, providerId) {
  if (typeof providerId !== "string" || !providerId.trim()) {
    throw new ContractError("MISSING_FIELD", "providerId is required to load a provider contract");
  }
  const file = configPath(root);
  let document;
  try { document = readContractsDocument(file); }
  catch (error) {
    throw new ContractError("SCHEMA_MISMATCH", `provider contract config could not be read: ${error.message}`, {path: file});
  }
  const entry = document?.providers?.[providerId];
  if (!entry || typeof entry !== "object" || !entry.contract) {
    throw new ContractError("CAPABILITY_UNAVAILABLE", `provider contract is unavailable for ${providerId}`, {providerId});
  }
  const contract = structuredClone(entry.contract);
  if (contract.providerId !== providerId) {
    throw new ContractError("SCHEMA_MISMATCH", `provider contract identity does not match ${providerId}`, {providerId});
  }
  return contract;
}

export function validateProviderContract(contract) {
  const errors = [];
  if (!contract || typeof contract !== "object" || Array.isArray(contract)) return {ok: false, errors: ["contract must be an object"]};
  if (contract.contractVersion !== PROVIDER_CONTRACT_VERSION) errors.push(`contractVersion must be ${PROVIDER_CONTRACT_VERSION}`);
  if (typeof contract.providerId !== "string" || !contract.providerId.trim()) errors.push("providerId must be a nonempty string");
  if (!ROUTE_STATES.includes(contract.routeState)) errors.push("routeState is unknown");
  for (const name of REQUIRED_SECTIONS.filter(name => name !== "errorClasses")) {
    if (!contract[name] || typeof contract[name] !== "object" || Array.isArray(contract[name])) errors.push(`${name} must be an object or array contract section`);
  }
  if (errors.length) return {ok: false, errors};

  const {request, query, response, pagination, filters, rights, technical} = contract;
  if (!Array.isArray(contract.errorClasses)) errors.push("errorClasses must be an array");
  if (typeof request.method !== "string" || !request.method.trim()) errors.push("request.method is required");
  if (typeof request.endpoint !== "string" || !request.endpoint.trim()) errors.push("request.endpoint is required");
  if (typeof contract.queryLimitApplies !== "boolean") errors.push("queryLimitApplies must be boolean");
  if (contract.documentedMaxQueryChars !== null && (!Number.isSafeInteger(contract.documentedMaxQueryChars) || contract.documentedMaxQueryChars < 1)) errors.push("documentedMaxQueryChars must be null or a positive integer");
  if (contract.effectiveMaxQueryChars !== null && (!Number.isSafeInteger(contract.effectiveMaxQueryChars) || contract.effectiveMaxQueryChars < 1)) errors.push("effectiveMaxQueryChars must be null or a positive integer");
  if (!Number.isSafeInteger(contract.engineSafetyCap) || contract.engineSafetyCap < 1) errors.push("engineSafetyCap must be a positive integer");
  const limitEvidence = contract.queryLimitEvidence;
  const limitEvidenceKeys = ["evidenceRef", "reviewedAt", "sourceSha256", "statement", "status", "unit"];
  if (!limitEvidence || typeof limitEvidence !== "object" || Array.isArray(limitEvidence) || JSON.stringify(Object.keys(limitEvidence).sort()) !== JSON.stringify(limitEvidenceKeys)) errors.push("queryLimitEvidence must contain exactly status, evidenceRef, sourceSha256, reviewedAt, statement, and unit");
  else {
    if (!["documented", "not-documented", "unreviewed"].includes(limitEvidence.status)) errors.push("queryLimitEvidence.status is invalid");
    if (typeof limitEvidence.statement !== "string" || !limitEvidence.statement.trim()) errors.push("queryLimitEvidence.statement must explain the evidence status");
    if (limitEvidence.status === "unreviewed") {
      if (limitEvidence.evidenceRef !== null || limitEvidence.sourceSha256 !== null || limitEvidence.reviewedAt !== null || limitEvidence.unit !== null) errors.push("unreviewed query limit evidence must not declare sources or limits");
      if (contract.routeState === "QUALIFIED" && contract.providerId !== "fixture-local") errors.push("unreviewed query limit evidence cannot qualify a provider");
    } else {
      if (typeof limitEvidence.evidenceRef !== "string" || !/^https:\/\//i.test(limitEvidence.evidenceRef)) errors.push("reviewed query limit evidence requires an official HTTPS reference");
      if (!/^[a-f0-9]{64}$/.test(String(limitEvidence.sourceSha256 || ""))) errors.push("reviewed query limit evidence requires a lowercase SHA-256");
      if (!Number.isFinite(Date.parse(limitEvidence.reviewedAt)) || Date.parse(limitEvidence.reviewedAt) > Date.now()) errors.push("query limit evidence review time is invalid or in the future");
      if (limitEvidence.unit !== "characters") errors.push("reviewed query limit evidence unit must be characters");
      if (limitEvidence.status === "documented" && (!Number.isSafeInteger(contract.documentedMaxQueryChars) || contract.documentedMaxQueryChars < 1)) errors.push("documented query limit evidence requires a positive documentedMaxQueryChars");
      if (limitEvidence.status === "not-documented" && contract.documentedMaxQueryChars !== null) errors.push("not-documented query limit evidence requires a null documentedMaxQueryChars");
      if (contract.queryLimitApplies && contract.effectiveMaxQueryChars !== Math.min(contract.documentedMaxQueryChars ?? contract.engineSafetyCap, contract.engineSafetyCap)) errors.push("effectiveMaxQueryChars must be the documented limit capped by engineSafetyCap");
    }
  }
  const probe = contract.qualificationProbe;
  const probeKeys = ["allowedEndpoints", "deadlineMs", "maxRequests", "maxResponseBytes", "mediaType", "options", "pageSize", "query", "queryKind"];
  if (contract.providerId !== "fixture-local" && (!probe || typeof probe !== "object" || Array.isArray(probe) || JSON.stringify(Object.keys(probe).sort()) !== JSON.stringify(probeKeys))) errors.push("qualificationProbe must contain its exact bounded probe fields");
  else if (probe) {
    if (typeof probe.query !== "string" || !probe.query.trim() || probe.query.length > contract.engineSafetyCap) errors.push("qualificationProbe.query must be nonempty and within the engine safety cap");
    if (!new Set(["keyword", "domain", "spatial"]).has(probe.queryKind) || typeof probe.mediaType !== "string" || !probe.mediaType.trim()) errors.push("qualificationProbe queryKind or mediaType is invalid");
    for (const key of ["maxRequests", "maxResponseBytes", "deadlineMs", "pageSize"]) if (!Number.isSafeInteger(probe[key]) || probe[key] < 1) errors.push(`qualificationProbe.${key} must be a positive integer`);
    if (probe.maxRequests > (contract.providerId === "dpla" ? 6 : contract.providerId === "nasa-3d" ? 2 : contract.providerId === "web-discovery" ? 8 : contract.providerId === "sketchfab" ? 8 : 3)) errors.push("qualificationProbe.maxRequests exceeds the provider bound");
    if (probe.deadlineMs !== 30000 || probe.maxResponseBytes !== (contract.providerId === "nasa-3d" ? 4 * 1024 * 1024 : contract.providerId === "web-discovery" ? 1024 * 1024 : contract.providerId === "sketchfab" ? 50_000_000 : 256 * 1024)) errors.push("qualificationProbe must use the declared deadline and response-byte bound");
    const containsSecretKey=(value)=>value&&typeof value==="object"&&(Array.isArray(value)?value.some(containsSecretKey):Object.entries(value).some(([key,item])=>/(?:api[_-]?key|access[_-]?token|client[_-]?secret|password|authorization)/i.test(key)||containsSecretKey(item)));
    const optionsBytes=(()=>{try{return Buffer.byteLength(JSON.stringify(canonicalJson(probe.options)))}catch{return Infinity}})();
    if (!probe.options || typeof probe.options !== "object" || Array.isArray(probe.options) || optionsBytes>8192 || containsSecretKey(probe.options) || !Array.isArray(probe.allowedEndpoints) || !probe.allowedEndpoints.length || new Set(probe.allowedEndpoints).size !== probe.allowedEndpoints.length || probe.allowedEndpoints.some(value => { try { if (contract.providerId === "youtube" && value === "yt-dlp://ytsearch1") return false; const u = new URL(value); return u.protocol !== "https:" || u.username || u.password || isPrivateOrLocalHost(u.hostname); } catch { return true; } })) errors.push("qualificationProbe options or endpoints are invalid");
    if (request.method.toUpperCase()==="POST"&&contract.providerId!=="usgs-3dep") errors.push("only the read-only USGS 3DEP process may use POST for qualification");
    if (probe.queryKind === "domain" && contract.providerId !== "brandfetch") errors.push("only Brandfetch may use the qualification domain query kind");
  }
  if (contract.routeState === "QUALIFIED") {
    if (!contract.costPolicy || contract.costPolicy.billingClass !== "free" || contract.costPolicy.incrementalCostUsd !== 0 ||
        typeof contract.costPolicy.currency !== "string" || !contract.costPolicy.currency.trim() ||
        typeof contract.costPolicy.evidenceRef !== "string" || !contract.costPolicy.evidenceRef.trim()) errors.push("qualified provider requires evidenced zero-incremental-cost policy");
    if (contract.queryLimitApplies && !["documented", "not-documented"].includes(contract.queryLimitEvidence?.status)) errors.push("qualified provider requires reviewed query limit evidence");
    if (!contract.queryLimitApplies && contract.providerId !== "fixture-local") errors.push("only a local fixture may qualify without a provider query limit");
    if (!Array.isArray(contract.ineligibleReasons) || contract.ineligibleReasons.length) errors.push("qualified provider must have no ineligibleReasons");
  } else {
    if (!Array.isArray(contract.ineligibleReasons) || !contract.ineligibleReasons.some(reason => typeof reason === "string" && reason.trim())) errors.push("ineligible provider must explain its route state");
    if (contract.queryLimitEvidence?.status === "unreviewed" && (contract.documentedMaxQueryChars !== null || contract.effectiveMaxQueryChars !== null)) errors.push("unreviewed provider limits must be null");
  }
  if (!contract.costPolicy || typeof contract.costPolicy !== "object" || Array.isArray(contract.costPolicy) || JSON.stringify(Object.keys(contract.costPolicy).sort()) !== JSON.stringify(["billingClass", "currency", "evidenceRef", "incrementalCostUsd"]) ||
      !["free", "paid", "unknown"].includes(contract.costPolicy.billingClass) ||
      !(contract.costPolicy.incrementalCostUsd === null || Number.isFinite(contract.costPolicy.incrementalCostUsd) && contract.costPolicy.incrementalCostUsd >= 0) ||
      typeof contract.costPolicy.currency !== "string" || !contract.costPolicy.currency.trim() ||
      !(contract.costPolicy.evidenceRef === null || typeof contract.costPolicy.evidenceRef === "string" && contract.costPolicy.evidenceRef.trim())) errors.push("costPolicy must declare billingClass, incrementalCostUsd, currency, and evidenceRef");
  if (typeof query.parameter !== "string" && query.parameter !== null) errors.push("query.parameter must be a string or null");
  if (!Array.isArray(query.supportedFilters) || query.supportedFilters.some(item => typeof item !== "string" || !item.trim())) errors.push("query.supportedFilters must be a string array");
  if (query.wideningSteps !== undefined && (!Array.isArray(query.wideningSteps) || query.wideningSteps.some(step => !QUERY_WIDENING_STEPS.includes(step)) || new Set(query.wideningSteps).size !== query.wideningSteps.length)) errors.push("query.wideningSteps must be a unique array of enumerated widening steps");
  if (query.approvedSynonyms !== undefined && (!query.approvedSynonyms || typeof query.approvedSynonyms !== "object" || Array.isArray(query.approvedSynonyms) || Object.entries(query.approvedSynonyms).some(([term, values]) => !term.trim() || !Array.isArray(values) || !values.length || values.some(value => typeof value !== "string" || !value.trim()) || new Set(values).size !== values.length))) errors.push("query.approvedSynonyms must map terms to unique nonempty string arrays");
  if (query.wideningSteps?.includes("add-approved-synonyms") && (!query.approvedSynonyms || !Object.keys(query.approvedSynonyms).length)) errors.push("approved synonym widening requires a nonempty query.approvedSynonyms map");
  if (!Array.isArray(query.acceptedMediaKinds) || query.acceptedMediaKinds.some(item => typeof item !== "string" || !item.trim())) errors.push("query.acceptedMediaKinds must be a string array");
  if (Array.isArray(query.supportedFilters) && Array.isArray(filters.supported) && JSON.stringify([...query.supportedFilters].sort()) !== JSON.stringify([...filters.supported].sort())) errors.push("query.supportedFilters must match filters.supported");
  for (const name of ["itemsPath", "recordIdPath", "sourcePageUrlPath", "directMediaUrlPaths", "thumbnailUrlPaths", "rightsPaths", "licensePaths", "mimePaths", "codecPaths", "bytesPaths", "widthPaths", "heightPaths", "durationPaths", "frameRatePaths", "colorSpacePaths", "audioChannelsPaths"]) {
    const value = response[name];
    if (name === "itemsPath") {
      if (typeof value !== "string" || !value.trim()) errors.push(`response.${name} is required`);
    } else if (!Array.isArray(value) || value.some(item => typeof item !== "string" || !item.trim())) errors.push(`response.${name} must be a string path array`);
  }
  if (!Array.isArray(response.allowedFields) || response.allowedFields.some(item => typeof item !== "string" || !item.trim())) errors.push("response.allowedFields must be a string array");
  if (!Array.isArray(filters.supported) || filters.supported.some(item => typeof item !== "string" || !item.trim())) errors.push("filters.supported must be a string array");
  if (!new Set(["page", "offset", "cursor", "link", "none"]).has(pagination.style)) errors.push("pagination.style is invalid");
  if (!Number.isSafeInteger(pagination.pageSize) || pagination.pageSize < 1) errors.push("pagination.pageSize must be a positive integer");
  if (pagination.maxPageSize !== null && (!Number.isSafeInteger(pagination.maxPageSize) || pagination.maxPageSize < pagination.pageSize)) errors.push("pagination.maxPageSize must be null or at least pageSize");
  for (const name of ["evidencePaths", "licensePaths"]) if (!Array.isArray(rights[name]) || rights[name].some(item => typeof item !== "string" || !item.trim())) errors.push(`rights.${name} must be a string path array`);
  if (rights.unknownRightsState !== "UNKNOWN" || rights.unknownRightsPublishable !== false) errors.push("unknown rights must stay UNKNOWN and unpublishable");
  for (const name of ["mimePaths", "bytesPaths", "dimensionPaths", "durationPaths", "codecPaths", "frameRatePaths", "colorSpacePaths", "audioChannelsPaths"]) if (!Array.isArray(technical[name]) || technical[name].some(item => typeof item !== "string" || !item.trim())) errors.push(`technical.${name} must be a string path array`);
  if (technical.invalidValuesPublishable !== false) errors.push("invalid technical values must not be publishable");
  if (!Array.isArray(contract.errorClasses) || !contract.errorClasses.length || contract.errorClasses.some(code => !ERROR_CLASSES.has(code))) errors.push("errorClasses contains a missing or unknown class");
  return {ok: errors.length === 0, errors};
}

export function contractHash(contract) {
  const validation = validateProviderContract(contract);
  if (!validation.ok) throw new ContractError("SCHEMA_MISMATCH", validation.errors.join("; "), {providerId: contract?.providerId});
  return sha256(contract);
}

function normalizeProtectedContext(context, query) {
  if (context === undefined || context === null) return {mode: "exact-query", exactQuery: query, entities: [], places: [], eras: [], exclusions: []};
  const keys = ["mode", "exactQuery", "entities", "places", "eras", "exclusions"];
  if (!context || typeof context !== "object" || Array.isArray(context) || Object.keys(context).length !== keys.length || keys.some(key => !Object.hasOwn(context, key))) {
    throw new ContractError("SCHEMA_MISMATCH", "protectedContext must contain exactly mode, exactQuery, entities, places, eras, and exclusions");
  }
  if (!["structured", "exact-query"].includes(context.mode)) throw new ContractError("SCHEMA_MISMATCH", "protectedContext.mode is invalid");
  for (const key of ["entities", "places", "eras", "exclusions"]) {
    if (!Array.isArray(context[key]) || context[key].some(value => typeof value !== "string" || !value.trim()) || new Set(context[key]).size !== context[key].length) {
      throw new ContractError("SCHEMA_MISMATCH", `protectedContext.${key} must contain unique nonempty strings`);
    }
  }
  if (context.mode === "structured" && context.exactQuery !== null) throw new ContractError("SCHEMA_MISMATCH", "structured protectedContext requires exactQuery: null");
  if (context.mode === "exact-query" && (context.exactQuery !== query || context.entities.length || context.places.length || context.eras.length || context.exclusions.length)) {
    throw new ContractError("SCHEMA_MISMATCH", "exact-query protectedContext must preserve the original query and use empty lists");
  }
  return structuredClone(context);
}

export function buildQueryVariant({contract, query, queryKind = "text", requirementId = "provider-search", filters = {}, protectedContext, negativeContext = [], cursor = null, root = process.cwd(), episodeId = null} = {}) {
  const contractValidation = validateProviderContract(contract);
  if (!contractValidation.ok) throw new ContractError("SCHEMA_MISMATCH", contractValidation.errors.join("; "), {providerId: contract?.providerId});
  if (contract.routeState !== "QUALIFIED") throw new ContractError("CAPABILITY_UNAVAILABLE", `provider ${contract.providerId} is ineligible`, {providerId: contract.providerId, reasons: contract.ineligibleReasons});
  if (typeof query !== "string" || !query.trim()) throw new ContractError("MISSING_FIELD", "provider query must be a nonempty string", {providerId: contract.providerId});
  if (!filters || typeof filters !== "object" || Array.isArray(filters)) throw new ContractError("SCHEMA_MISMATCH", "filters must be an object");
  const unsupported = Object.keys(filters).filter(name => !contract.filters.supported.includes(name));
  if (unsupported.length) throw new ContractError("CAPABILITY_UNAVAILABLE", "provider does not support one or more requested filters", {providerId: contract.providerId, filters: unsupported});
  if (!Array.isArray(negativeContext) || negativeContext.some(value => typeof value !== "string" || !value.trim())) throw new ContractError("SCHEMA_MISMATCH", "negativeContext must be an array of nonempty strings");
  let context = normalizeProtectedContext(protectedContext, query);
  // Structured context guards text searches only; a spatial/data/domain/model variant carries no text to protect (provider_frontier.mjs protectedTextQuery), so it keeps the exact-query form instead of failing P04 (W653).
  if (context.mode === "structured" && !PROTECTED_TEXT_QUERY_KINDS.has(queryKind)) context = {mode: "exact-query", exactQuery: query, entities: [], places: [], eras: [], exclusions: []};
  const max = contract.effectiveMaxQueryChars;
  if (max !== null && query.length > max) throw new ContractError("CAPABILITY_UNAVAILABLE", "query exceeds the effective character limit", {providerId: contract.providerId, length: query.length, effectiveMaxQueryChars: max});
  const hash = contractHash(contract);
  const normalizedFilters = Object.entries(filters).sort(([a], [b]) => a.localeCompare(b)).map(([name, value]) => ({
    name,
    value: typeof value === "string" ? value : JSON.stringify(canonicalJson(value)),
  }));
  if (normalizedFilters.some(filter => typeof filter.value !== "string")) throw new ContractError("SCHEMA_MISMATCH", "query filters must have serializable values");
  const core = {
    schemaVersion: QUERY_VARIANT_VERSION,
    requirementId: String(requirementId),
    providerId: contract.providerId,
    queryKind: String(queryKind),
    query,
    filters: normalizedFilters,
    protectedContext: context,
    negativeContext: [...negativeContext],
    documentedMaxQueryChars: contract.documentedMaxQueryChars,
    effectiveMaxQueryChars: max,
    contractHash: hash,
    cursor: cursor ?? null,
  };
  const canonicalKey = sha256(core);
  const variant={schemaVersion: QUERY_VARIANT_VERSION, variantId: canonicalKey.slice(0, 24), ...core, canonicalKey};
  if(context.mode==="structured")admitProtectedContext({root,episodeId,contract,variant});
  return variant;
}

export function validateQueryVariant(value) {
  const errors = [];
  const required = ["schemaVersion", "variantId", "requirementId", "providerId", "queryKind", "query", "filters", "protectedContext", "negativeContext", "documentedMaxQueryChars", "effectiveMaxQueryChars", "contractHash", "cursor", "canonicalKey"];
  if (!value || typeof value !== "object" || Array.isArray(value)) return {ok: false, errors: ["query variant must be an object"]};
  for (const key of required) if (!Object.hasOwn(value, key)) errors.push(`missing ${key}`);
  if (Object.keys(value).some(key => !required.includes(key))) errors.push("additional properties are forbidden");
  if (value.schemaVersion !== QUERY_VARIANT_VERSION) errors.push("schemaVersion is invalid");
  for (const key of ["variantId", "requirementId", "providerId", "queryKind", "query"]) if (typeof value[key] !== "string" || !value[key].trim()) errors.push(`${key} must be a nonempty string`);
  if (!Array.isArray(value.filters) || value.filters.some(item => !item || typeof item !== "object" || typeof item.name !== "string" || !item.name.trim() || typeof item.value !== "string")) errors.push("filters must be an array of named string values");
  if (!Array.isArray(value.negativeContext) || value.negativeContext.some(term => typeof term !== "string" || !term.trim()) || new Set(value.negativeContext).size !== value.negativeContext.length) errors.push("negativeContext must be a unique string array");
  if (value.protectedContext) {
    try { normalizeProtectedContext(value.protectedContext, value.query); }
    catch (error) { errors.push(error.message); }
    if(value.protectedContext.mode==="structured"){
      // One rule with admission (W495): at least one anchor, and every anchor the variant carries reaches the query.
      if(carriedAnchorsMissing(value))errors.push("query must preserve every protected anchor it carries");
      if(JSON.stringify(value.protectedContext.exclusions)!==JSON.stringify(value.negativeContext))errors.push("negativeContext must preserve protected exclusions in order");
    }
  }
  if (!(value.documentedMaxQueryChars === null || (Number.isSafeInteger(value.documentedMaxQueryChars) && value.documentedMaxQueryChars > 0))) errors.push("documentedMaxQueryChars must be null or a positive integer");
  if (!(value.effectiveMaxQueryChars === null || (Number.isSafeInteger(value.effectiveMaxQueryChars) && value.effectiveMaxQueryChars > 0))) errors.push("effectiveMaxQueryChars must be null or a positive integer");
  if (value.effectiveMaxQueryChars !== null && value.query?.length > value.effectiveMaxQueryChars) errors.push("query exceeds effectiveMaxQueryChars");
  for (const key of ["contractHash", "canonicalKey"]) if (!/^[a-f0-9]{64}$/.test(String(value[key] || ""))) errors.push(`${key} must be a SHA-256 hex digest`);
  if (value.cursor !== null && typeof value.cursor !== "string" && !Number.isSafeInteger(value.cursor)) errors.push("cursor must be string, integer, or null");
  const core=Object.fromEntries(["schemaVersion","requirementId","providerId","queryKind","query","filters","protectedContext","negativeContext","documentedMaxQueryChars","effectiveMaxQueryChars","contractHash","cursor"].map(key=>[key,value[key]]));
  if(value.canonicalKey!==sha256(core))errors.push("canonicalKey does not match variant content");
  if(value.variantId!==value.canonicalKey?.slice(0,24))errors.push("variantId does not match canonicalKey");
  return {ok: errors.length === 0, errors};
}
