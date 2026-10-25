import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {requestJson, withRequestPolicy} from "./http.mjs";
import {resolveWikidataPlace, withProviderDispatch, normalizeLabel} from "./geodata_adapters.mjs";
import {usbrRiseAdapter} from "./data_adapters/usbr-rise.mjs";
import {usgsWaterServicesAdapter} from "./data_adapters/usgs-water-services.mjs";
import {nceiAccessAdapter} from "./data_adapters/ncei-access.mjs";
import {worldBankIndicatorsAdapter} from "./data_adapters/world-bank-indicators.mjs";
import {eurostatAdapter} from "./data_adapters/eurostat.mjs";
import {oecdSdmxAdapter} from "./data_adapters/oecd-sdmx.mjs";
import {naturalEarthAdapter} from "./data_adapters/natural-earth.mjs";
import {nominatimAdapter} from "./data_adapters/nominatim.mjs";
import {geonamesAdapter} from "./data_adapters/geonames.mjs";
import {sketchfabAdapter} from "./data_adapters/sketchfab.mjs";

export const DATA_SOURCE_REGISTRY_FILE = "build/config/data_source_registry.json";
export const EVIDENCE_FED_DATA_KINDS = Object.freeze(["entity", "numeric-series", "paired-states", "source-claim"]);
export const NON_ROUTED_DATA_KINDS = Object.freeze(["chapter-boundary", "media-candidate"]);
export const REGISTRY_DATA_KINDS = Object.freeze(["chapter-boundary", "coordinates", "entity", "media-candidate", "model3d", "numeric-series", "paired-media", "paired-states", "region-geometry", "source-claim"]);
export const RESOLVERS = Object.freeze(["router", "retained-evidence", "media-frontier", "script-structure", "source-page-pair-v1"]);
export const TRANSIENT_ATTEMPT_CODES = Object.freeze(["TRANSPORT_FAILURE", "RATE_LIMIT", "COOLDOWN"]);

export class DataSourceError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "DataSourceError";
    this.code = code;
    this.details = details;
  }
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
export const canonicalHash = value => crypto.createHash("sha256").update(canonicalJson(value)).digest("hex");
const exactKeys = (value, keys) => value && typeof value === "object" && !Array.isArray(value) &&
  JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...keys].sort());
const nonempty = value => typeof value === "string" && value.trim().length > 0;
const urlOrNull = value => value === null || (typeof value === "string" && value.startsWith("https://"));
const unique = values => Array.isArray(values) && new Set(values).size === values.length;
const message = (errors, id, field, reason) => errors.push(`${id || "registry"}.${field}: ${reason}`);

export const DATA_SOURCE_ADAPTERS = Object.freeze({
  "wikidata-p625-v1": wikidataP625Adapter,
  "usbr-rise-v1": usbrRiseAdapter,
  "usgs-water-services-v1": usgsWaterServicesAdapter,
  "ncei-access-v1": nceiAccessAdapter,
  "world-bank-indicators-v1": worldBankIndicatorsAdapter,
  "eurostat-v1": eurostatAdapter,
  "oecd-sdmx-v1": oecdSdmxAdapter,
  "natural-earth-v1": naturalEarthAdapter,
  "nominatim-search-v1": nominatimAdapter,
  "geonames-search-v1": geonamesAdapter,
  "sketchfab-data-api-v3": sketchfabAdapter,
});

export function validateDataSourceRegistry(registry) {
  const errors = [];
  if (!exactKeys(registry, ["schemaVersion", "policy", "dataKinds", "sources"]) || registry.schemaVersion !== "DataSourceRegistryV1") {
    return {ok: false, errors: ["registry must contain exactly schemaVersion, policy, dataKinds, sources and use DataSourceRegistryV1"]};
  }
  const policy = registry.policy;
  if (!exactKeys(policy, ["rule", "enabledCostClasses", "enabledAuth", "enabledQualification"]) || !nonempty(policy.rule) ||
    !Array.isArray(policy.enabledCostClasses) || !policy.enabledCostClasses.length || new Set(policy.enabledCostClasses).size !== policy.enabledCostClasses.length || policy.enabledCostClasses.some(value => !["free", "internal", "keyed-free"].includes(value)) ||
    !Array.isArray(policy.enabledAuth) || !policy.enabledAuth.length || new Set(policy.enabledAuth).size !== policy.enabledAuth.length || policy.enabledAuth.some(value => !["none", "api-key", "username"].includes(value)) || policy.enabledQualification !== "QUALIFIED") errors.push("policy is invalid");
  if (!registry.dataKinds || typeof registry.dataKinds !== "object" || Array.isArray(registry.dataKinds) || JSON.stringify(Object.keys(registry.dataKinds).sort()) !== JSON.stringify([...REGISTRY_DATA_KINDS].sort())) {
    errors.push("dataKinds must declare exactly REGISTRY_DATA_KINDS");
  } else {
    for (const [kind, entry] of Object.entries(registry.dataKinds)) if (!exactKeys(entry, ["resolver", "valueType"]) || !RESOLVERS.includes(entry.resolver) || !nonempty(entry.valueType)) message(errors, kind, "dataKinds", "resolver/valueType is invalid");
    const retained = Object.entries(registry.dataKinds).filter(([, row]) => row?.resolver === "retained-evidence").map(([key]) => key).sort();
    const nonRouted = Object.entries(registry.dataKinds).filter(([, row]) => ["media-frontier", "script-structure"].includes(row?.resolver)).map(([key]) => key).sort();
    if (JSON.stringify(retained) !== JSON.stringify([...EVIDENCE_FED_DATA_KINDS].sort())) errors.push("retained-evidence dataKinds differ from EVIDENCE_FED_DATA_KINDS");
    if (JSON.stringify(nonRouted) !== JSON.stringify([...NON_ROUTED_DATA_KINDS].sort())) errors.push("media-frontier/script-structure dataKinds differ from NON_ROUTED_DATA_KINDS");
  }
  if (!Array.isArray(registry.sources) || !registry.sources.length) return {ok: false, errors: [...errors, "sources must be a non-empty array"]};
  const ids = new Set();
  for (const source of registry.sources) {
    const id = source?.id || "source";
    if (!exactKeys(source, ["id", "displayName", "dataKinds", "enabled", "disabledReason", "adapter", "contractRef", "cost", "rights", "ratePolicy", "relevance", "qualification"])) { message(errors, id, "source", "has unexpected or missing keys"); continue; }
    if (!/^[a-z0-9][a-z0-9-]*$/.test(source.id || "") || ids.has(source.id)) message(errors, id, "id", "must be unique and slug-shaped");
    ids.add(source.id);
    if (!nonempty(source.displayName) || !Array.isArray(source.dataKinds) || !source.dataKinds.length || !unique(source.dataKinds) || source.dataKinds.some(kind => !REGISTRY_DATA_KINDS.includes(kind))) message(errors, id, "dataKinds", "must be a non-empty unique list of registered kinds");
    if (typeof source.enabled !== "boolean" || (source.enabled ? source.disabledReason !== null : !nonempty(source.disabledReason))) message(errors, id, "enabled", "enabled/disabledReason is inconsistent");
    if (!(source.adapter === null || nonempty(source.adapter))) message(errors, id, "adapter", "must be null or non-empty");
    if (!(source.contractRef === null || exactKeys(source.contractRef, ["file", "path"]) && nonempty(source.contractRef.file) && (source.contractRef.path === null || nonempty(source.contractRef.path)))) message(errors, id, "contractRef", "is invalid");
    const cost = source.cost && typeof source.cost === "object" ? source.cost : {};
    if (!exactKeys(cost, ["costClass", "incrementalCostUsd", "currency", "auth", "credentialEnvName", "evidenceRef", "evidenceStatus"]) || !["free", "internal", "keyed-free"].includes(cost.costClass) || cost.incrementalCostUsd !== 0 || cost.currency !== "USD" || !["none", "api-key", "username"].includes(cost.auth) || !(cost.auth === "none" ? cost.credentialEnvName === null : /^[A-Z][A-Z0-9_]*$/.test(cost.credentialEnvName || "")) || !urlOrNull(cost.evidenceRef) || !["verified", "unverified"].includes(cost.evidenceStatus)) message(errors, id, "cost", "is invalid (incremental cost must be zero)");
    const rights = source.rights;
    if (!(rights === null || exactKeys(rights, ["license", "attribution", "commercialUse", "evidenceRef"]) && nonempty(rights.license) && nonempty(rights.attribution) && typeof rights.commercialUse === "boolean" && urlOrNull(rights.evidenceRef))) message(errors, id, "rights", "is invalid");
    const rate = source.ratePolicy && typeof source.ratePolicy === "object" ? source.ratePolicy : {};
    if (!exactKeys(rate, ["mechanism", "providerKey", "minIntervalMs", "maxConcurrent", "evidenceRef"]) || !["none", "provider-dispatch"].includes(rate.mechanism) || !(rate.mechanism === "none" ? rate.providerKey === null : nonempty(rate.providerKey)) || !(rate.minIntervalMs === null || Number.isInteger(rate.minIntervalMs) && rate.minIntervalMs >= 0) || !(rate.maxConcurrent === null || Number.isInteger(rate.maxConcurrent) && rate.maxConcurrent >= 1) || !urlOrNull(rate.evidenceRef)) message(errors, id, "ratePolicy", "is invalid");
    const rel = source.relevance && typeof source.relevance === "object" ? source.relevance : {};
    if (!exactKeys(rel, ["baseRank", "geography", "eraFromYear", "eraToYear", "channels"]) || !Number.isInteger(rel.baseRank) || rel.baseRank < 1 || rel.baseRank > 1000 || !Array.isArray(rel.geography) || !rel.geography.length || !unique(rel.geography) || (rel.geography.includes("*") ? rel.geography.length !== 1 : rel.geography.some(value => !/^[A-Z]{2}$/.test(value))) || !(rel.eraFromYear === null || Number.isInteger(rel.eraFromYear)) || !(rel.eraToYear === null || Number.isInteger(rel.eraToYear)) || rel.eraFromYear !== null && rel.eraToYear !== null && rel.eraFromYear > rel.eraToYear || !Array.isArray(rel.channels) || !rel.channels.length || !unique(rel.channels) || (rel.channels.includes("*") ? rel.channels.length !== 1 : rel.channels.some(value => !nonempty(value)))) message(errors, id, "relevance", "is invalid");
    const qualification = source.qualification && typeof source.qualification === "object" ? source.qualification : {};
    if (!exactKeys(qualification, ["status", "evidence"]) || !["QUALIFIED", "NEEDS_LIVE_PROBE", "BLOCKED"].includes(qualification.status) || !nonempty(qualification.evidence)) message(errors, id, "qualification", "is invalid");
    if (source.enabled) {
      if (!Array.isArray(policy?.enabledCostClasses) || !policy.enabledCostClasses.includes(cost.costClass) || !Array.isArray(policy?.enabledAuth) || !policy.enabledAuth.includes(cost.auth) || qualification.status !== policy?.enabledQualification || !(source.adapter === "retained-evidence-v1" || Object.hasOwn(DATA_SOURCE_ADAPTERS, source.adapter))) message(errors, id, "enabled", "source is not free, qualified, allowed-auth and implemented");
      if (cost.costClass !== "internal" && (!cost.evidenceRef || cost.evidenceStatus !== "verified" || !rights?.evidenceRef || !source.contractRef || rate.mechanism !== "provider-dispatch" || !Number.isInteger(rate.minIntervalMs) || !Number.isInteger(rate.maxConcurrent) || (Array.isArray(source.dataKinds) ? source.dataKinds : []).some(kind => registry.dataKinds?.[kind]?.resolver !== "router"))) message(errors, id, "enabled", "non-internal source lacks verified cost/rights/contract/rate or router kind");
    }
  }
  const retained = registry.sources.filter(source => source?.adapter === "retained-evidence-v1");
  if (retained.length !== 1 || retained[0]?.id !== "retained-evidence" || !retained[0]?.enabled || retained[0]?.cost?.costClass !== "internal" || JSON.stringify([...(retained[0]?.dataKinds || [])].sort()) !== JSON.stringify([...EVIDENCE_FED_DATA_KINDS].sort())) errors.push("retained-evidence source must be the unique enabled internal source for evidence-fed kinds");
  for (const [kind, entry] of Object.entries(registry.dataKinds || {})) if (entry?.resolver === "router" && !registry.sources.some(source => source?.dataKinds?.includes(kind))) message(errors, kind, "sources", "router kind has no registered source");
  if (registry.dataKinds?.["paired-media"]?.resolver !== "source-page-pair-v1" || registry.dataKinds?.["paired-media"]?.valueType !== "image-pair") errors.push("paired-media must use source-page-pair-v1/image-pair");
  return {ok: errors.length === 0, errors};
}

export function loadDataSourceRegistry(root = process.cwd()) {
  const base = path.resolve(root), file = path.resolve(base, DATA_SOURCE_REGISTRY_FILE);
  if (!file.startsWith(`${base}${path.sep}`) || !fs.existsSync(file)) throw new DataSourceError("MISSING_FIELD", "data source registry is missing: build/config/data_source_registry.json");
  let registry;
  try { registry = JSON.parse(fs.readFileSync(file, "utf8")); } catch (error) { throw new DataSourceError("SCHEMA_MISMATCH", `data source registry is invalid: ${error.message}`); }
  const checked = validateDataSourceRegistry(registry);
  if (!checked.ok) throw new DataSourceError("SCHEMA_MISMATCH", `data source registry is invalid: ${checked.errors.join("; ")}`);
  for (const source of registry.sources.filter(row => row.enabled && row.contractRef)) {
    const contractPath = path.resolve(base, source.contractRef.file);
    if (!contractPath.startsWith(`${base}${path.sep}`) || !fs.existsSync(contractPath)) throw new DataSourceError("SCHEMA_MISMATCH", `data source ${source.id} contractRef ${source.contractRef.file}#${source.contractRef.path} does not resolve`);
    if (source.contractRef.path !== null && contractPath.endsWith(".json")) {
      let value;
      try { value = JSON.parse(fs.readFileSync(contractPath, "utf8")); for (const segment of source.contractRef.path.split(".")) value = value?.[segment]; } catch { value = null; }
      if (value === null || typeof value !== "object") throw new DataSourceError("SCHEMA_MISMATCH", `data source ${source.id} contractRef ${source.contractRef.file}#${source.contractRef.path} does not resolve`);
    }
  }
  return Object.freeze({registry, registryHash: canonicalHash(registry)});
}

export function selectDataSources({registry, requirement, dataKind, channelProfile = null} = {}) {
  if (!registry?.dataKinds || !Object.hasOwn(registry.dataKinds, dataKind)) throw new DataSourceError("SCHEMA_MISMATCH", `unknown data kind ${String(dataKind)}`);
  const sources = (registry.sources || []).filter(source => source.dataKinds.includes(dataKind));
  const selected = [], skipped = [];
  for (const source of sources) {
    let code = null, reason = "relevant-enabled";
    if (!source.enabled) { code = "SOURCE_DISABLED"; reason = "source-disabled"; }
    else if (!source.adapter || !Object.hasOwn(DATA_SOURCE_ADAPTERS, source.adapter)) { code = "NO_ADAPTER"; reason = "no-adapter"; }
    else if (!(source.relevance.channels.length === 1 && source.relevance.channels[0] === "*") && !source.relevance.channels.includes(channelProfile?.channelId)) { code = "CHANNEL_EXCLUDED"; reason = "channel-excluded"; }
    else {
      const eras = requirement?.context?.eras || [];
      if ((source.relevance.eraFromYear !== null || source.relevance.eraToYear !== null) && eras.some(row => Number.isFinite(row.fromYear) && Number.isFinite(row.toYear)) && !eras.some(row => row.toYear >= (source.relevance.eraFromYear ?? -Infinity) && row.fromYear <= (source.relevance.eraToYear ?? Infinity))) { code = "ERA_OUT_OF_RANGE"; reason = "era-out-of-range"; }
    }
    const row = {sourceId: source.id, score: code ? null : source.relevance.baseRank + (source.relevance.geography.length === 1 && source.relevance.geography[0] === "*" ? 0 : 20), selected: !code, reason, code};
    (code ? skipped : selected).push(row);
  }
  selected.sort((a, b) => a.score - b.score || a.sourceId.localeCompare(b.sourceId));
  skipped.sort((a, b) => sources.find(s => s.id === a.sourceId).relevance.baseRank - sources.find(s => s.id === b.sourceId).relevance.baseRank || a.sourceId.localeCompare(b.sourceId));
  const ranked = [...selected, ...skipped].map((row, index) => ({...row, rank: index + 1}));
  return {dataKind, ranked};
}

async function wikidataP625Adapter({label, source, root, transport}) {
  const exchanges = [];
  const fetchJson = async (url, options = {}) => {
    const body = transport ? await transport(url, options) : await requestJson(url, options, Number(options.timeoutMs || 30000));
    exchanges.push({url, sha256: crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex")});
    return body;
  };
  const run = () => resolveWikidataPlace(label, {root, fetchJson});
  try {
    const result = transport ? await run() : await withRequestPolicy({totalDeadlineMs: 65000}, () => withProviderDispatch({root, provider: source.ratePolicy.providerKey, model: "wbsearchentities+wbgetentities", endpoint: "/w/api.php", scopeValue: label, fetcher: run}));
    return {value: {type: "coordinate-point", crs: "OGC:CRS84", lon: result.lon, lat: result.lat, label: result.label, externalId: result.qid}, sourceUrl: result.sourceUrl, disambiguation: {method: "exact-unique-label", matchedTerms: []}, exchanges};
  } catch (error) { throw classifyAdapterError(error, exchanges); }
}

export function classifyAdapterError(error, exchanges = []) {
  if (error instanceof DataSourceError) return new DataSourceError(error.code, error.message, {...error.details, exchanges: error.details?.exchanges || exchanges});
  const code = error?.code;
  if (code === "geodata_not_found") return new DataSourceError("NOT_FOUND", error.message, {exchanges});
  if (code === "geodata_ambiguous") return new DataSourceError("AMBIGUOUS", error.message, {exchanges, candidates: error.details?.candidates || []});
  if (code === "geodata_provider_cooldown") return new DataSourceError("COOLDOWN", error.message, {exchanges, nextEligibleAt: error.details?.nextEligibleAt || null});
  if (code === "geodata_query_invalid") return new DataSourceError("INPUT_INVALID", error.message, {exchanges});
  if (code === "TRANSPORT_FAILURE") return new DataSourceError("TRANSPORT_FAILURE", error.message, {exchanges});
  if (Number(error?.status) === 429) return new DataSourceError("RATE_LIMIT", error.message, {exchanges});
  if ([403].includes(Number(error?.status)) || Number(error?.status) >= 500 || ["AbortError", "TimeoutError"].includes(error?.name) || ["ECONNRESET", "ENOTFOUND", "ETIMEDOUT", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"].includes(code)) return new DataSourceError("TRANSPORT_FAILURE", error.message, {exchanges});
  return new DataSourceError("PROVIDER_SHAPE_ERROR", String(error?.message || "provider shape error").slice(0, 500), {exchanges});
}

const escapeRegExp = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function contextTieBreak({candidates, label, contextTerms = []} = {}) {
  const eligible = (candidates || []).filter(row => normalizeLabel(row.label) === normalizeLabel(label) && row.coordinate && Number.isFinite(row.coordinate.lat) && Number.isFinite(row.coordinate.lon) && row.placeType === true);
  const matches = eligible.map(candidate => ({candidate, matchedTerms: [...new Set(contextTerms)].sort().filter(term => new RegExp(`\\b${escapeRegExp(term)}\\b`, "i").test(candidate.description || ""))})).filter(row => row.matchedTerms.length);
  return matches.length === 1 ? matches[0] : null;
}

export function createRecordedTransport(recording) {
  const keys = ["schemaVersion", "label", "sourceId", "recordedAt", "recordedBy", "purpose", "responses"];
  if (!exactKeys(recording, keys) || recording.schemaVersion !== "RecordedHttpResponsesV1" || !["RECORDED", "SYNTHETIC"].includes(recording.label) || !Array.isArray(recording.responses) || !recording.responses.length) throw new DataSourceError("SCHEMA_MISMATCH", "recorded HTTP responses header is invalid");
  const urls = new Set();
  for (const row of recording.responses) {
    const bodyJson = row && JSON.stringify(row.body);
    if (!exactKeys(row, ["url", "status", "body", "sha256"]) || typeof row.url !== "string" || !row.url.startsWith("https://") || row.status !== 200 || urls.has(row.url) || typeof bodyJson !== "string" || row.sha256 !== crypto.createHash("sha256").update(bodyJson).digest("hex")) throw new DataSourceError("SCHEMA_MISMATCH", "recorded HTTP response is invalid, duplicated, or has a hash mismatch");
    urls.add(row.url);
  }
  const transport = async url => {
    const row = recording.responses.find(item => item.url === url);
    if (!row) throw new DataSourceError("TRANSPORT_FAILURE", `no recorded response for ${url}`);
    return structuredClone(row.body);
  };
  transport.provenanceLabel = recording.label === "RECORDED" ? "recorded" : "synthetic";
  return transport;
}

export async function resolveDataKind({registry, ranking, demand, root, transport = null, now = () => new Date(), sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), cache = new Map(), lastCallAt = new Map(), adapters = DATA_SOURCE_ADAPTERS} = {}) {
  if (transport !== null && (typeof transport !== "function" || !["recorded", "synthetic"].includes(transport.provenanceLabel))) throw new DataSourceError("MISSING_FIELD", "data source transport must declare provenanceLabel recorded|synthetic");
  const attempts = []; let resolved = null, attempted = false;
  for (const ranked of ranking.ranked) {
    const source = registry.sources.find(row => row.id === ranked.sourceId);
    if (!ranked.selected) { attempts.push({sourceId: ranked.sourceId, rank: ranked.rank, status: "skipped", code: ranked.code, message: source?.disabledReason ?? ranked.reason, cached: false, nextEligibleAt: null, exchanges: []}); continue; }
    if (resolved) { attempts.push({sourceId: ranked.sourceId, rank: ranked.rank, status: "skipped", code: "RESOLVED_EARLIER", message: null, cached: false, nextEligibleAt: null, exchanges: []}); continue; }
    attempted = true;
    const requirement = demand.requirement ?? demand.opportunity ?? demand;
    const key = `${source.id}\0${normalizeLabel(demand.label)}${source.adapter === "geonames-search-v1" ? `\0${canonicalHash(requirement)}` : ""}`;
    let outcome = cache.get(key), cached = Boolean(outcome);
    if (!outcome) {
      try {
        if (!transport) {
          const wait = (lastCallAt.get(source.id) ?? -Infinity) + (source.ratePolicy.minIntervalMs ?? 0) - now().getTime();
          if (wait > 0) await sleep(wait);
          lastCallAt.set(source.id, now().getTime());
        }
        outcome = {ok: true, result: await adapters[source.adapter]({label: demand.label, source, root, transport, requirement})};
      } catch (error) { const classified = classifyAdapterError(error); outcome = {ok: false, error: classified}; }
      cache.set(key, outcome);
    }
    if (outcome.ok && outcome.result.value?.type === registry.dataKinds[demand.dataKind].valueType) {
      resolved = {source, result: outcome.result};
      attempts.push({sourceId: source.id, rank: ranked.rank, status: "resolved", code: null, message: null, cached, nextEligibleAt: null, exchanges: outcome.result.exchanges || []});
    } else if (outcome.ok) attempts.push({sourceId: source.id, rank: ranked.rank, status: "failed", code: "PROVIDER_SHAPE_ERROR", message: "provider returned an unexpected value type", cached, nextEligibleAt: null, exchanges: outcome.result.exchanges || []});
    else {
      const error = outcome.error;
      const tie = error.code === "AMBIGUOUS" ? contextTieBreak({candidates: error.details?.candidates, label: demand.label, contextTerms: demand.contextTerms}) : null;
      if (tie) {
        const candidate = tie.candidate;
        const result = {value: {type: "coordinate-point", crs: "OGC:CRS84", lon: candidate.coordinate.lon, lat: candidate.coordinate.lat, label: candidate.label, externalId: candidate.qid}, sourceUrl: candidate.sourceUrl, disambiguation: {method: "context-description-match", matchedTerms: tie.matchedTerms}, exchanges: error.details?.exchanges || []};
        resolved = {source, result};
        attempts.push({sourceId: source.id, rank: ranked.rank, status: "resolved", code: null, message: `context tie-break: ${tie.matchedTerms.join(", ")}`, cached, nextEligibleAt: null, exchanges: result.exchanges});
      } else attempts.push({sourceId: source.id, rank: ranked.rank, status: "failed", code: error.code, message: String(error.message).slice(0, 500), cached, nextEligibleAt: error.details?.nextEligibleAt || null, exchanges: error.details?.exchanges || []});
    }
  }
  if (resolved) {
    const {source, result} = resolved;
    return {status: "RESOLVED", sourceId: source.id, value: result.value, provenance: {sourceUrl: result.sourceUrl, adapter: source.adapter, contractRef: source.contractRef, transport: transport ? transport.provenanceLabel : "live", exchanges: result.exchanges, disambiguation: result.disambiguation, retrievedAt: now().toISOString()}, rights: {...source.rights}, attempts, code: null};
  }
  const codes = attempts.map(row => row.code).filter(Boolean);
  const code = !attempted ? "NO_ENABLED_SOURCE" : codes.some(item => TRANSIENT_ATTEMPT_CODES.includes(item)) ? "TRANSIENT_FAILURE" : "NOT_RESOLVED";
  return {status: "UNRESOLVED", sourceId: null, value: null, provenance: null, rights: null, attempts, code};
}
