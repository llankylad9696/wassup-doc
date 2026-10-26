import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {loadEnv, credential, resolveEngineRoot} from "./env.mjs";
import {requestJson as httpRequestJson, withRequestPolicy, withFetchLimit} from "./http.mjs";
import {withProviderDispatch} from "./geodata_adapters.mjs";
import {DATA_SOURCE_ADAPTERS} from "./data_source_router.mjs";
import {requestWithHostRateLimit} from "./host_rate_limiter.mjs";
import {writeJson} from "./files.mjs";

const text = value => String(value ?? "").trim();
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const nowIso = value => new Date(value || Date.now()).toISOString();
const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));

// These labels are the exact profile labels accepted by the production adapter functions.
const DATA_ADAPTER_CANARIES = Object.freeze({
  eurostat: {adapter: "eurostat-v1", label: "Germany real GDP", model: "germany-real-gdp-annual-v1", endpoint: "/api/dissemination/statistics/1.0/data"},
  "oecd-sdmx": {adapter: "oecd-sdmx-v1", label: "OECD composite leading indicator", model: "composite-leading-indicator-monthly-v1", endpoint: "/public/rest/data"},
  "world-bank-indicators": {adapter: "world-bank-indicators-v1", label: "USA GDP per capita", model: "us-gdp-per-capita-current-usd-v1", endpoint: "/v2/country/{country}/indicator/{indicator}"},
  "usgs-water-services": {adapter: "usgs-water-services-v1", label: "Colorado River discharge at Lees Ferry", model: "lees-ferry-discharge-instantaneous-v1", endpoint: "/nwis/iv/"},
  "usbr-rise": {adapter: "usbr-rise-v1", label: "Lake Mead elevation", model: "lake-mead-elevation-daily-v1", endpoint: "/rise/api/result"},
  geonames: {adapter: "geonames-search-v1", label: "Hoover Dam", model: "searchJSON+getJSON", endpoint: "/searchJSON", requirement: {countryBias: "US"}, credentialKeyName: "GEONAMES_USERNAME"},
  nominatim: {adapter: "nominatim-search-v1", label: "Hoover Dam", model: "nominatim-single-place-search-v1", endpoint: "/search"},
});

export const CONFIG_FIXABLE_PATHS = Object.freeze(new Set([
  "endpoint", "baseUrl", "version", "apiVersion", "auth.header", "authHeader",
  "rateLimit", "limits", "pagination.limit", "pagination.pageSize",
]));

// Key-bearing routes that are intentionally outside the media-search registry (LLM,
// transcription, rendering and local infrastructure).  Keeping this inventory beside the
// executable watch makes the audit complete without pretending these routes are search adapters.
export const PRODUCTION_PROVIDER_METADATA = Object.freeze({
  assemblyai: {docsUrls: ["https://www.assemblyai.com/docs/api-reference/transcripts/submit", "https://www.assemblyai.com/docs/api-reference/transcripts/get"], specUrl: "https://www.assemblyai.com/docs/api-reference", auth: "Authorization: API key", canary: {request: {method: "GET", url: "https://api.assemblyai.com/v2/models"}, assertions: [{path: "models", type: "array"}], credentialKeyName: "ASSEMBLYAI_API_KEY"}},
  "agent-space": {docsUrls: ["https://docs.agent.space/", "https://docs.agent.space/api-reference"], specUrl: "https://api.agent.space/openapi.json", auth: "Authorization: Bearer AGENT_SPACE_API_KEY", canary: {request: {method: "GET", url: "https://api.agent.space/v1/models"}, assertions: [{path: "data", type: "array"}], credentialKeyName: "AGENT_SPACE_API_KEY"}},
  gemini: {docsUrls: ["https://ai.google.dev/gemini-api/docs/models", "https://ai.google.dev/gemini-api/docs/rate-limits"], specUrl: "https://generativelanguage.googleapis.com/$discovery/rest?version=v1beta", auth: "x-goog-api-key GEMINI_API_KEY", canary: {request: {method: "GET", url: "https://generativelanguage.googleapis.com/v1beta/models"}, assertions: [{path: "models", type: "array"}], credentialKeyName: "GEMINI_API_KEY"}},
  ai33: {docsUrls: ["https://api.ai33.pro/docs", "https://api.ai33.pro/openapi.json"], specUrl: "https://api.ai33.pro/openapi.json", auth: "xi-api-key AI33_API_KEY", canary: {request: {method: "GET", url: "https://api.ai33.pro/v1/health-check"}, assertions: [{path: "success", type: "present"}], credentialKeyName: "AI33_API_KEY"}},
  "twelve-labs": {docsUrls: ["https://docs.twelvelabs.io/", "https://docs.twelvelabs.io/reference"], specUrl: "https://api.twelvelabs.io/openapi.json", auth: "x-api-key TWELVELABS_API_KEY", canary: {request: {method: "GET", url: "https://api.twelvelabs.io/v1.3/models"}, assertions: [{path: "data", type: "array"}], credentialKeyName: "TWELVELABS_API_KEY"}},
  nvidia: {docsUrls: ["https://docs.api.nvidia.com/", "https://docs.api.nvidia.com/nim/reference"], specUrl: "https://integrate.api.nvidia.com/openapi.json", auth: "Authorization: Bearer NVIDIA_API_KEY", canary: {request: {method: "GET", url: "https://integrate.api.nvidia.com/v1/models"}, assertions: [{path: "data", type: "array"}], credentialKeyName: "NVIDIA_API_KEY"}},
  protomaps: {docsUrls: ["https://protomaps.com/docs/basemaps/", "https://docs.protomaps.com/"], auth: "PROTOMAPS_API_KEY", canary: {request: {method: "GET", url: "https://api.protomaps.com/tiles/v4/0/0/0.mvt"}, assertions: []}},
  pollinations: {docsUrls: ["https://pollinations.ai/docs/"], auth: "POLLINATIONS_API_KEY", knownBlocks: ["disabled-for-images-agent-space-only"]},
  "wikimedia-enterprise": {docsUrls: ["https://enterprise.wikimedia.com/docs/"], auth: "WIKIMEDIA_ENTERPRISE_TOKEN", canary: {request: {method: "GET", url: "https://api.enterprise.wikimedia.com/"}, assertions: []}},
  omniroute: {docsUrls: ["https://github.com/diegosouzapw/OmniRoute"], auth: "Bearer OMNIROUTE_KEY", canary: {request: {method: "GET", url: "http://localhost:20128/v1/models"}, assertions: [{path: "data", type: "array"}], credentialKeyName: "OMNIROUTE_KEY"}},
  wikidata: {docsUrls: ["https://www.wikidata.org/w/api.php?action=help&modules=wbsearchentities"], auth: "none"},
  "natural-earth": {docsUrls: ["https://github.com/nvkelso/natural-earth-vector", "https://www.naturalearthdata.com/about/terms-of-use/"], auth: "none"},
  "nasa-images": {docsUrls: ["https://images.nasa.gov/docs/images.nasa.gov_api_docs.pdf"], auth: "none"},
  "usgs-fdsn": {docsUrls: ["https://earthquake.usgs.gov/fdsnws/event/1/"], auth: "none", canary: {request: {method: "GET", url: "https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&limit=1"}, assertions: [{path: "features", type: "array"}]}},
  "loc-labs": {docsUrls: ["https://data.labs.loc.gov/packages/", "https://data.labs.loc.gov/free-to-use/"], auth: "none; public package metadata", canary: {request: {method: "GET", url: "https://data.labs.loc.gov/free-to-use/sample-data/metadata.json"}, assertions: [{path: "", type: "array"}]}},
  "ncei-access": {docsUrls: ["https://www.ncei.noaa.gov/support/access-data-service-api-user-documentation"], auth: "none for public datasets", canary: {request: {method: "GET", url: "https://www.ncei.noaa.gov/access/services/data/v1?dataset=global-summary-of-the-year&stations=USW00094728&format=json&startDate=2024-01-01&endDate=2024-12-31"}, assertions: [{path: "", type: "array"}]}},
  "hyperframes-registry": {docsUrls: ["https://hyperframes.dev/docs/"], auth: "local package"},
  agentrouter: {docsUrls: ["https://agentrouter.org/"], auth: "Authorization: Bearer AGENTROUTER_API_KEY", knownBlocks: ["deprecated-no-probes"]},
  bluesminds: {docsUrls: ["https://bluesminds.com/"], auth: "Authorization: Bearer BLUESMINDS_API_KEY", knownBlocks: ["deprecated-no-probes"]},
  orcarouter: {docsUrls: ["https://orcarouter.ai/"], auth: "Authorization: Bearer ORCAROUTER_API_KEY", knownBlocks: ["deprecated-no-probes"]},
  opencode: {docsUrls: ["https://opencode.ai/docs/"], auth: "local gateway", knownBlocks: ["deprecated-no-probes"]},
});

const CANARY_OVERRIDES = Object.freeze({
  "agent-space": {request: {method: "GET", url: "https://api.agent.space/v1/models"}, assertions: [{path: "data", type: "array"}], credentialKeyName: "AGENT_SPACE_API_KEY", authHeaderName: "authorization", authPrefix: "Bearer "},
  ai33: {request: {method: "GET", url: "https://api.ai33.pro/v1/health-check"}, assertions: [{path: "success", type: "present"}], credentialKeyName: "AI33_API_KEY", authHeaderName: "xi-api-key"},
  assemblyai: {enabled: false, reason: "no-free-read-only-metadata-endpoint", request: null, assertions: []},
  brandfetch: {request: {method: "GET", url: "https://api.brandfetch.io/v2/brands/domain/brandfetch.com"}, assertions: [{path: "domain", type: "present"}, {path: "logos", type: "array"}], credentialKeyName: "BRANDFETCH_API_KEY", authHeaderName: "authorization", authPrefix: "Bearer "},
  "commons-agency": {request: {method: "GET", url: "https://commons.wikimedia.org/w/api.php?action=query&format=json&list=search&srsearch=history&srlimit=1", headers: {"user-agent": "TQP-hyper-media-pipeline/1.0 (provider contract watch)"}}, assertions: [{path: "query.search", type: "array"}]},
  dvids: {request: {method: "GET", url: "https://api.dvidshub.net/search?q=dam&type%5B%5D=image&max_results=1"}, assertions: [{path: "results", type: "array"}, {path: "page_info.total_results", type: "number"}], credentialKeyName: "DVIDS_KEY", queryCredentialParam: "api_key"},
  dpla: {request: {method: "GET", url: "https://api.dp.la/v2/items?q=history&page_size=1&rights=%22http%3A%2F%2Frightsstatements.org%2Fvocab%2FNoC-US%2F1.0%2F%22&exact_field_match=true&sourceResource.type=image"}, assertions: [{path: "docs", type: "array"}, {path: "count", type: "number"}], credentialKeyName: "DPLA_API_KEY", queryCredentialParam: "api_key"},
  europeana: {request: {method: "GET", url: "https://api.europeana.eu/record/v2/search.json?query=history&rows=1&profile=rich&reusability=open&media=true"}, assertions: [{path: "items", type: "array"}, {path: "success", type: "boolean"}], credentialKeyName: "EUROPEANA_API_KEY", authHeaderName: "X-Api-Key"},
  freesound: {request: {method: "GET", url: "https://freesound.org/apiv2/search/text/?query=paper&page_size=1&fields=id,name,license,previews"}, assertions: [{path: "results", type: "array"}, {path: "count", type: "number"}], credentialKeyName: "FREESOUND_API_KEY", authHeaderName: "authorization", authPrefix: "Token "},
  gemini: {request: {method: "GET", url: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1"}, assertions: [{path: "models", type: "array"}], credentialKeyName: "GEMINI_API_KEY", authHeaderName: "x-goog-api-key"},
  "internet-archive": {request: {method: "GET", url: "https://archive.org/advancedsearch.php?q=history&fl%5B%5D=identifier&rows=1&page=1&output=json"}, assertions: [{path: "response.docs", type: "array"}]},
  klipy: {request: {method: "GET", url: "https://api.klipy.com/v2/search?q=history&client_key=tqp-hyper&limit=1&contentfilter=high"}, assertions: [{path: "results", type: "array"}, {path: "next", type: "present"}], credentialKeyName: "KLIPY_API_KEY", queryCredentialParam: "key"},
  loc: {request: {method: "GET", url: "https://www.loc.gov/photos/?q=history&fo=json&at=results%2Cpagination&c=1&fa=online-format%3Aimage"}, assertions: [{path: "results", type: "array"}]},
  "loc-labs": {request: {method: "GET", url: "https://data.labs.loc.gov/free-to-use/sample-data/metadata.json"}, assertions: [{path: "", type: "array"}]},
  "ncei-access": {request: {method: "GET", url: "https://www.ncei.noaa.gov/access/services/data/v1?dataset=global-summary-of-the-year&stations=USW00094728&format=json&startDate=2024-01-01&endDate=2024-12-31"}, assertions: [{path: "", type: "array"}]},
  "logo-dev": {request: {method: "GET", url: "https://api.logo.dev/search?q=OpenAI"}, assertions: [] , credentialKeyName: "LOGODEV_SECRET_KEY", authHeaderName: "authorization", authPrefix: "Bearer "},
  nara: {request: {method: "GET", url: "https://catalog.archives.gov/api/v2/records/search?q=Project%20Blue%20Book&availableOnline=true&limit=1"}, assertions: [{path: "body.hits.hits", type: "array"}], credentialKeyName: "NARA_API_KEY", authHeaderName: "x-api-key"},
  nasa: {request: {method: "GET", url: "https://images-api.nasa.gov/search?q=earth&page_size=1"}, assertions: [{path: "collection.items", type: "array"}]},
  "nasa-3d": {request: {method: "GET", url: "https://api.github.com/repos/nasa/NASA-3D-Resources"}, assertions: [{path: "default_branch", type: "present"}]},
  "noaa-photo": {request: {method: "GET", url: "https://www.photolib.noaa.gov/search?_format=json&search_api_fulltext=deep%20sea&page=0&items_per_page=1"}, assertions: [{path: "results", type: "array"}]},
  nvidia: {request: {method: "GET", url: "https://integrate.api.nvidia.com/v1/models"}, assertions: [{path: "data", type: "array"}], credentialKeyName: "NVIDIA_API_KEY", authHeaderName: "authorization", authPrefix: "Bearer "},
  omniroute: {request: {method: "GET", url: "http://localhost:20128/v1/models"}, assertions: [{path: "data", type: "array"}], credentialKeyName: "OMNIROUTE_KEY", authHeaderName: "authorization", authPrefix: "Bearer "},
  openverse: {request: {method: "GET", url: "https://api.openverse.org/v1/images/?q=history&page_size=1"}, assertions: [{path: "results", type: "array"}, {path: "result_count", type: "number"}]},
  pexels: {request: {method: "GET", url: "https://api.pexels.com/v1/search?query=history&per_page=1"}, assertions: [{path: "photos", type: "array"}, {path: "total_results", type: "number"}], credentialKeyName: "PEXELS_API_KEY", authHeaderName: "authorization"},
  pixabay: {request: {method: "GET", url: "https://pixabay.com/api/?q=history&per_page=3"}, assertions: [{path: "hits", type: "array"}, {path: "totalHits", type: "number"}], credentialKeyName: "PIXABAY_API_KEY", queryCredentialParam: "key"},
  polyhaven: {request: {method: "GET", url: "https://api.polyhaven.com/search?q=rock&t=models&limit=1", headers: {"user-agent": "TQP-hyper-media-pipeline/1.0 (provider contract watch)"}}, assertions: [{path: "results", type: "array"}, {path: "total", type: "number"}]},
  // The tiles themselves are binary MVT; the TileJSON beside them is JSON, uses the same key and proves the same route.
  protomaps: {request: {method: "GET", url: "https://api.protomaps.com/tiles/v4.json"}, credentialKeyName: "PROTOMAPS_API_KEY", queryCredentialParam: "key", assertions: [{path: "tiles", type: "array"}, {path: "vector_layers", type: "array"}]},
  smithsonian: {request: {method: "GET", url: "https://api.si.edu/openaccess/api/v1.0/search?q=history&rows=1"}, assertions: [{path: "response.rows", type: "array"}], credentialKeyName: "DATA_GOV_API_KEY", queryCredentialParam: "api_key"},
  "twelve-labs": {request: {method: "GET", url: "https://api.twelvelabs.io/v1.3/models"}, assertions: [{path: "data", type: "array"}], credentialKeyName: "TWELVELABS_API_KEY", authHeaderName: "x-api-key"},
  trove: {enabled: false, reason: "pending-v3-key-and-fixture-validation", request: null, assertions: []},
  unsplash: {request: {method: "GET", url: "https://api.unsplash.com/search/photos?query=history&per_page=1"}, assertions: [{path: "results", type: "array"}], credentialKeyName: "UNSPLASH_ACCESS_KEY", authHeaderName: "Authorization", authPrefix: "Client-ID "},
  usgs: {request: {method: "GET", url: "https://www.sciencebase.gov/catalog/items?q=earthquake&max=1&format=json"}, assertions: [{path: "items", type: "array"}]},
  "usgs-fdsn": {request: {method: "GET", url: "https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&limit=1"}, assertions: [{path: "features", type: "array"}]},
  wikidata: {request: {method: "GET", url: "https://www.wikidata.org/w/api.php?action=query&format=json&meta=siteinfo"}, assertions: [{path: "query", type: "object"}]},
  wikimedia: {request: {method: "GET", url: "https://commons.wikimedia.org/w/api.php?action=query&format=json&list=search&srsearch=history&srlimit=1"}, assertions: [{path: "query.search", type: "array"}]},
  "wikimedia-enterprise": {enabled: false, reason: "authenticated-enterprise-route-no-free-canary", request: null, assertions: []},
});

const NO_PROBE_CANARY_PROVIDERS = new Set(["agentrouter", "bluesminds", "fixture-local", "gpt-image-2-codex", "hyperframes-registry", "natural-earth", "nasa-images", "opencode", "orcarouter", "pollinations", "youtube"]);

function normalize(value) {
  if (Array.isArray(value)) return value.map(normalize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, normalize(value[key])]));
}

function flatten(value, prefix = "", output = new Map()) {
  if (value == null) return output;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) flatten(child, prefix ? `${prefix}.${key}` : key, output);
  } else output.set(prefix, value);
  return output;
}

export function structuralDiff(before, after) {
  const left = flatten(normalize(before)), right = flatten(normalize(after));
  const keys = [...new Set([...left.keys(), ...right.keys()])].sort();
  return keys.flatMap(key => {
    const hasLeft = left.has(key), hasRight = right.has(key);
    if (!hasLeft) return [{type: "added", path: key, before: undefined, after: clone(right.get(key))}];
    if (!hasRight) return [{type: "removed", path: key, before: clone(left.get(key)), after: undefined}];
    if (JSON.stringify(left.get(key)) !== JSON.stringify(right.get(key))) return [{type: "changed", path: key, before: clone(left.get(key)), after: clone(right.get(key))}];
    return [];
  });
}

function isRightsPath(pathName) { return /rights|licen[cs]e|attribution|copyright|provenance/i.test(pathName); }
function isAuthPath(pathName) { return /auth|token|api.?key|credential|header/i.test(pathName); }
// Prose and bookkeeping fields of a spec: a changed description or revision stamp is not a contract change.
function isDescriptivePath(pathName) { return /(^|.)(description|summary|title|revision|etag|example|examples|documentationLink|x-[^.]*)$/i.test(pathName); }
function isEndpointPath(pathName) { return /endpoint|baseurl|version|api.?version|rate.?limit|pagination|page.?size|\.limit$/i.test(pathName); }

export function classifySpecDiff(before, after, {rightsBefore = null, rightsAfter = null} = {}) {
  const changes = structuralDiff(before, after);
  if (!changes.length) return {type: "unchanged", changes: []};
  if (changes.every(change => isDescriptivePath(change.path) && !isRightsPath(change.path))) return {type: "compatible-change", changes, reason: "spec-descriptive-change"};
  const rightsChanged = structuralDiff(rightsBefore, rightsAfter).some(change => isRightsPath(change.path));
  if (rightsChanged) return {type: "breaking", changes, reason: "rights-or-attribution-rule-changed"};
  if (changes.some(change => change.type === "removed" && (isEndpointPath(change.path) || isAuthPath(change.path)))) {
    return {type: "breaking", changes, reason: "endpoint-param-or-auth-removed"};
  }
  if (changes.some(change => isAuthPath(change.path) && change.type === "changed")) {
    return {type: "config-fixable", changes, reason: "authentication-header-or-scheme-moved"};
  }
  if (changes.every(change => change.type === "added" && !isRightsPath(change.path))) return {type: "compatible-change", changes};
  if (changes.some(change => isEndpointPath(change.path) && change.type === "changed") && changes.every(change => !isRightsPath(change.path) && (change.type === "added" || isEndpointPath(change.path)))) return {type: "config-fixable", changes, reason: "endpoint-version-or-limit-moved"};
  return {type: "breaking", changes, reason: "required-contract-shape-changed"};
}

export function isBlockedResponse(response) {
  const status = Number(response?.status || response?.statusCode || 0);
  const body = text(response?.body || response?.responseBody || response?.error || response?.message);
  if (status === 403) return true;
  // A normal 200 page often says "enable JavaScript" in a <noscript> block or names Cloudflare as its CDN;
  // only the challenge interstitial's own markers count as a block.
  return /just a moment|checking your browser|cf-chl|challenge-platform|bot challenge/i.test(body);
}

function pointer(payload, pathName) {
  return text(pathName).split(/[./]/).filter(Boolean).reduce((value, key) => value == null ? undefined : value[key], payload);
}

export function validateCanaryShape(payload, canary = {}) {
  const assertions = Array.isArray(canary.assertions) ? canary.assertions : [];
  const failures = [];
  for (const assertion of assertions) {
    const value = pointer(payload, assertion.path || assertion.field || "");
    const expected = assertion.type || assertion.kind;
    const ok = expected === "array" ? Array.isArray(value)
      : expected === "object" ? Boolean(value && typeof value === "object" && !Array.isArray(value))
        : expected === "number" ? Number.isFinite(Number(value))
          : expected === "boolean" ? typeof value === "boolean"
            : expected === "present" ? value !== undefined && value !== null
              : assertion.equals !== undefined ? JSON.stringify(value) === JSON.stringify(assertion.equals)
                : Boolean(value);
    if (!ok) failures.push({path: assertion.path || assertion.field || "", expected: expected || assertion.equals || "present", actual: value});
  }
  return {ok: failures.length === 0, failures};
}

function authHeader(contract, env) {
  const auth = text(contract?.auth || "");
  const keyName = (auth.match(/\b[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET)\b/) || [])[0];
  const key = keyName ? credential(env, keyName) : "";
  if (!key) return {keyName, headers: {}};
  if (/x-api-key/i.test(auth)) return {keyName, headers: {"x-api-key": key}};
  if (/xi-api-key/i.test(auth)) return {keyName, headers: {"xi-api-key": key}};
  if (/x-goog-api-key/i.test(auth)) return {keyName, headers: {"x-goog-api-key": key}};
  if (/authorization/i.test(auth)) return {keyName, headers: {authorization: /bearer/i.test(auth) ? `Bearer ${key}` : key}};
  return {keyName, headers: {}};
}

function defaultCanary(providerId, contract, env) {
  const endpoint = text(contract?.endpoint);
  const auth = authHeader(contract, env);
  const disabled = new Set(["agentrouter", "bluesminds", "orcarouter", "opencode", "natural-earth", "hyperframes-registry", "pollinations"]);
  if (disabled.has(providerId)) return {enabled: false, reason: providerId === "pollinations" ? "disabled-for-images-agent-space-only" : "deprecated-or-local-no-probe", request: null, assertions: []};
  if (isIncompleteCanaryUrl(endpoint)) return {request: {method: "GET", url: endpoint, headers: auth.headers}, assertions: [], incomplete: true};
  if (providerId === "wikidata") return {request: {method: "GET", url: "https://www.wikidata.org/w/api.php?action=query&format=json&meta=siteinfo"}, assertions: [{path: "query", type: "object"}]};
  if (providerId === "nasa-images") return {request: {method: "GET", url: "https://images-api.nasa.gov/search?q=earth&page_size=1"}, assertions: [{path: "collection.items", type: "array"}]};
  if (providerId === "usgs-fdsn") return {request: {method: "GET", url: "https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&limit=1"}, assertions: [{path: "features", type: "array"}]};
  const assertions = providerId === "wikimedia" || providerId === "commons-agency" ? [{path: "query.search", type: "array"}]
    : providerId === "nasa" ? [{path: "collection.items", type: "array"}]
      : providerId === "gemini" ? [{path: "models", type: "array"}]
        : providerId === "agent-space" ? [{path: "data", type: "array"}]
          : [{path: "results", type: "array"}];
  return {request: {method: "GET", url: endpoint, headers: auth.headers}, assertions, credentialKeyName: auth.keyName || null};
}

function isIncompleteCanaryUrl(rawUrl) {
  const value = text(rawUrl);
  if (/\{[^}]*\}/.test(value)) return true;
  try {
    const url = new URL(value);
    return url.pathname.split("/").slice(1, -1).some(segment => segment.length === 0);
  } catch { return false; }
}

function safeCanaryUrl(rawUrl, providerId, env) {
  try {
    const url = new URL(rawUrl);
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:api[_-]?key|key|token|username|password|secret|credential)$/i.test(key)) url.searchParams.set(key, "[REDACTED]");
    }
    if (providerId === "geonames" && credential(env, "GEONAMES_USERNAME")) url.searchParams.set("username", "[REDACTED:GEONAMES_USERNAME]");
    return url.toString();
  } catch { return "[invalid request URL]"; }
}

function safeCanaryError(error, env) {
  let message = text(error?.message || error);
  for (const key of ["GEONAMES_USERNAME"]) {
    const secret = credential(env, key);
    if (secret) message = message.split(secret).join(`[REDACTED:${key}]`);
  }
  return message.slice(0, 500);
}

function generatedRules(providerId, entry, contract) {
  const rules = [];
  if (contract?.endpoint) rules.push(`base URL and route: ${contract.endpoint}`);
  if (entry?.auth || contract?.auth) rules.push(`authentication: ${entry.auth || contract.auth}`);
  if (contract?.responseShape) rules.push(`response shape: ${contract.responseShape}`);
  if (contract?.pagination) rules.push(`pagination/rate behavior: ${contract.pagination}`);
  if (contract?.directMedia) rules.push(`media/download: ${contract.directMedia}`);
  if (contract?.rightsPolicy) rules.push(`rights/attribution: ${contract.rightsPolicy}`);
  if (entry?.knownBlocks?.length) rules.push(`operational blocks: ${entry.knownBlocks.join(", ")}`);
  if (!rules.length) rules.push(`${providerId}: documentation-only or local route; no production network mutation is permitted by this watch`);
  return rules;
}

function auditEntry(providerId, entry, contract, env) {
  const docsUrls = [...new Set([...(entry?.docsUrls || []), ...(entry?.docs || []), ...(contract?.officialDocs || [])].filter(Boolean))];
  return {
    ...(entry || {}),
    docsUrls,
    docs: docsUrls,
    specUrl: entry?.specUrl || contract?.specUrl || null,
    specSha256: entry?.specSha256 || null,
    changelogUrl: entry?.changelogUrl || null,
    statusUrl: entry?.statusUrl || null,
    verifiedAt: entry?.verifiedAt || null,
    verifiedBy: entry?.verifiedBy || "W30-PROV",
    rules: Array.isArray(entry?.rules) && entry.rules.length ? entry.rules : generatedRules(providerId, entry, contract),
    knownBlocks: Array.isArray(entry?.knownBlocks) ? entry.knownBlocks : [],
    canary: CANARY_OVERRIDES[providerId] || (NO_PROBE_CANARY_PROVIDERS.has(providerId) ? defaultCanary(providerId, contract, env) : entry?.canary || defaultCanary(providerId, contract, env)),
  };
}

function writeJsonAtomicIfChanged(file, value) {
  const next = `${JSON.stringify(value, null, 2)}\n`;
  try { if (fs.readFileSync(file, "utf8") === next) return false; } catch {}
  writeJson(file, value);
  return true;
}

// Operation ids of an OpenAPI document or a Google discovery document, sorted. Used as the structural
// fingerprint of specs too large to snapshot whole: a removed operation is a real contract break, a
// re-ordered or re-revisioned document is not.
export function specOperations(payload) {
  const ops = new Set();
  if (payload?.paths && typeof payload.paths === "object") {
    for (const [route, item] of Object.entries(payload.paths)) {
      for (const method of Object.keys(item || {})) if (/^(get|put|post|delete|patch|head|options)$/i.test(method)) ops.add(`${method.toUpperCase()} ${route}`);
    }
  }
  const walk = (resources) => {
    for (const resource of Object.values(resources || {})) {
      for (const method of Object.values(resource?.methods || {})) ops.add(`${method.httpMethod || "?"} ${method.flatPath || method.path || method.id}`);
      walk(resource?.resources);
    }
  };
  walk(payload?.resources);
  return [...ops].sort().slice(0, 4000);
}

function snapshotValue(payload, contentType = "") {
  const compact = (value, depth = 0) => {
    if (depth > 4) return typeof value === "string" ? value.slice(0, 128) : "[truncated]";
    if (Array.isArray(value)) return value.slice(0, 20).map(item => compact(item, depth + 1));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).slice(0, 80).map(([key, child]) => [key, compact(child, depth + 1)]));
    if (typeof value === "string") return value.length > 512 ? `${value.slice(0, 512)}…` : value;
    return value;
  };
  if (payload && typeof payload === "object") {
    const value = compact(normalize(payload));
    const serialized = JSON.stringify(value);
    return serialized.length <= 64 * 1024 ? value : {truncated: true, sha256: sha256(serialized), length: serialized.length, keys: Object.keys(payload).sort().slice(0, 80), operations: specOperations(payload)};
  }
  const raw = text(payload);
  return {contentType: text(contentType).split(";")[0] || "text/plain", length: raw.length, sha256: sha256(raw), title: raw.match(/<title[^>]*>([^<]+)/i)?.[1]?.trim() || null, text: raw.slice(0, 4096)};
}

export function applyConfigFixableChanges(contract, changes) {
  const next = clone(contract || {});
  const applied = [];
  for (const change of changes || []) {
    const normalizedPath = text(change.path).replace(/^\$\.?/, "").replace(/\[\d+\]/g, "");
    if (isRightsPath(normalizedPath) || !CONFIG_FIXABLE_PATHS.has(normalizedPath)) continue;
    const keys = normalizedPath.split(/[.]/).filter(Boolean);
    let target = next;
    for (const key of keys.slice(0, -1)) { if (!target[key] || typeof target[key] !== "object") target[key] = {}; target = target[key]; }
    if (keys.length) { target[keys.at(-1)] = clone(change.after); applied.push(change.path); }
  }
  return {contract: next, applied};
}

function sourceKind(url, entry) {
  if (url && url === entry?.specUrl) return "spec";
  if (url && url === entry?.changelogUrl) return "changelog";
  return "documentation";
}

function sourceUrls(entry) {
  const primary = [entry?.specUrl, entry?.changelogUrl].filter(Boolean);
  return [...new Set((primary.length ? primary : (entry?.docsUrls || []).slice(0, 1)).filter(Boolean))].slice(0, 5);
}

function previousSources(previous) {
  if (Array.isArray(previous?.sources)) return previous.sources;
  if (previous?.sourceUrl || previous?.snapshot) return [{
    url: previous.sourceUrl || "",
    kind: "spec",
    contentHash: previous.contentHash || null,
    snapshot: previous.snapshot || previous.document || null,
  }];
  return [];
}

function classifySourceChange(previous, current) {
  if (!previous) return {type: "compatible-change", changes: [{type: "added", path: "source", after: current.url}]};
  if (previous.contentHash && current.contentHash && previous.contentHash === current.contentHash) return {type: "unchanged", changes: []};
  if (current.kind !== "spec") {
    const beforeText = text(previous.snapshot?.text);
    const afterText = text(current.snapshot?.text);
    const deprecation = /deprecated|sunset|removed|end[ -]of[ -]life|retir/i.test(afterText) && !/deprecated|sunset|removed|end[ -]of[ -]life|retir/i.test(beforeText);
    return {
      type: deprecation ? "breaking" : "compatible-change",
      reason: deprecation ? "deprecation-or-sunset-notice" : "documentation-or-changelog-hash-changed",
      changes: [{type: "changed", path: `${current.kind}.sha256`, before: previous.contentHash, after: current.contentHash}],
    };
  }
  if (previous.snapshot?.truncated && current.snapshot?.truncated) {
    const setDiff = (a = [], b = []) => ({removed: a.filter(x => !b.includes(x)), added: b.filter(x => !a.includes(x))});
    const keys = setDiff([...(previous.snapshot.keys || [])].sort(), [...(current.snapshot.keys || [])].sort());
    const ops = setDiff(previous.snapshot.operations || [], current.snapshot.operations || []);
    const changes = [
      ...keys.removed.map(key => ({type: "removed", path: `keys.${key}`})), ...keys.added.map(key => ({type: "added", path: `keys.${key}`})),
      ...ops.removed.map(op => ({type: "removed", path: `operations.${op}`})), ...ops.added.map(op => ({type: "added", path: `operations.${op}`})),
    ];
    // Snapshots written before operations were fingerprinted cannot prove a removal.
    const comparableOps = Array.isArray(previous.snapshot.operations);
    if (comparableOps && (ops.removed.length || keys.removed.length)) return {type: "breaking", changes, reason: "spec-operation-or-section-removed"};
    return {type: "compatible-change", changes: changes.length ? changes : [{type: "changed", path: "spec.sha256", before: previous.contentHash, after: current.contentHash}], reason: changes.length ? "spec-operations-added" : "spec-revision-hash-changed"};
  }
  return classifySpecDiff(previous.snapshot, current.snapshot);
}

function combineClassifications(rows) {
  const priority = ["breaking", "config-fixable", "compatible-change", "unchanged"];
  const selected = priority.find(type => rows.some(row => row.type === type)) || "unchanged";
  return {
    type: selected,
    changes: rows.flatMap(row => row.changes || []),
    reason: rows.find(row => row.type === selected && row.reason)?.reason || null,
  };
}

function adapterSource(root, providerId, config) {
  try {
    const registry = JSON.parse(fs.readFileSync(path.join(root, "build/config/data_source_registry.json"), "utf8"));
    const source = registry.sources?.find(row => row.id === providerId);
    if (source?.adapter === config.adapter && source.ratePolicy?.providerKey) return source;
  } catch { /* isolated watch tests may not materialize the production registry */ }
  return {id: providerId, adapter: config.adapter, ratePolicy: {providerKey: providerId, minIntervalMs: 1000, maxConcurrent: 1}};
}

const adapterCanaryLastCallAt = new Map();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function withAdapterCanaryRateLimit(providerId, minIntervalMs, task) {
  const previous = adapterCanaryLastCallAt.get(providerId) || Promise.resolve();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  adapterCanaryLastCallAt.set(providerId, previous.then(() => gate));
  await previous;
  try {
    const last = Number(adapterCanaryLastCallAt.get(`${providerId}:at`) || 0);
    const waitMs = Math.max(0, last + Math.max(0, Number(minIntervalMs) || 0) - Date.now());
    if (waitMs) await pause(waitMs);
    adapterCanaryLastCallAt.set(`${providerId}:at`, Date.now());
    return await task();
  } finally { release(); }
}

async function runDataAdapterCanary({providerId, root, fetchImpl, requestJson = httpRequestJson, env}) {
  const config = DATA_ADAPTER_CANARIES[providerId];
  const source = adapterSource(root, providerId, config);
  const adapter = DATA_SOURCE_ADAPTERS[source.adapter];
  if (typeof adapter !== "function") return {status: "failed", ok: false, error: "configured data adapter is unavailable", requestUrl: null, httpStatus: null};
  if (config.credentialKeyName && !credential(env, config.credentialKeyName)) {
    return {status: "credential-missing", ok: false, credentialKeyName: config.credentialKeyName, requestUrl: null, httpStatus: null};
  }

  let requestUrl = null, httpStatus = null;
  const transport = async (rawUrl, options = {}) => {
    if (isIncompleteCanaryUrl(rawUrl)) {
      const error = new Error("adapter emitted a request URL with an unresolved placeholder or empty path segment");
      error.code = "CANARY_REQUEST_INCOMPLETE";
      throw error;
    }
    requestUrl = safeCanaryUrl(rawUrl, providerId, env);
    const send = () => withFetchLimit({
      maxRequests: 1,
      fetchImpl,
      onResponse: response => { httpStatus = Number(response?.status) || null; },
    }, () => requestJson(rawUrl, {method: "GET", headers: options.headers || {}, timeoutMs: 15_000}, 15_000, 0));
    return withProviderDispatch({
      root,
      provider: source.ratePolicy.providerKey,
      model: config.model,
      endpoint: config.endpoint,
      scopeValue: config.label,
      fetcher: () => withAdapterCanaryRateLimit(providerId, source.ratePolicy.minIntervalMs, send),
    });
  };

  try {
    await withRequestPolicy({totalDeadlineMs: 65_000}, () => adapter({
      label: config.label,
      source,
      root,
      transport,
      requirement: config.requirement || {},
      env,
    }));
    return {status: "passed", ok: true, requestUrl, httpStatus};
  } catch (error) {
    const code = String(error?.code || "");
    const statusCode = Number(error?.status || httpStatus || 0);
    const message = safeCanaryError(error, env);
    if (code === "CANARY_REQUEST_INCOMPLETE") return {status: "canary-request-incomplete", ok: false, requestUrl, httpStatus, error: message};
    if (code === "AUTH_UNAVAILABLE" && config.credentialKeyName && !credential(env, config.credentialKeyName)) {
      return {status: "credential-missing", ok: false, credentialKeyName: config.credentialKeyName, requestUrl, httpStatus, error: message};
    }
    if (code === "AUTH_UNAVAILABLE" && config.credentialKeyName) return {status: "credential-rejected", ok: false, credentialKeyName: config.credentialKeyName, requestUrl, httpStatus, error: message};
    const timeout = ["AbortError", "TimeoutError"].includes(error?.name) || /timeout|timed out/i.test(message);
    const transientCode = ["COOLDOWN", "RATE_LIMIT", "TRANSPORT_FAILURE"].includes(code);
    const transientStatus = statusCode === 429 || statusCode >= 500;
    if (statusCode !== 403 && (transientStatus || timeout || (transientCode && !statusCode))) {
      return {status: "transient", ok: false, requestUrl, httpStatus: statusCode || null, errorCode: code || null, error: message};
    }
    return {status: "failed", ok: false, requestUrl, httpStatus: statusCode || null, errorCode: code || null, error: message};
  }
}

async function runCanary({providerId, root = process.cwd(), rateStateDir = path.join(root, "build", "runtime", "loc-cache", "limiter"), now = new Date(), requestJson, canary, env}) {
  if (canary?.incomplete || isIncompleteCanaryUrl(canary?.request?.url)) return {status: "canary-request-incomplete", ok: false, reason: "unresolved-placeholder-or-empty-path-segment"};
  if (!requestJson || !canary?.request?.url || !/^https?:\/\//i.test(canary.request.url)) return {status: "skipped", ok: false, reason: "no-canary-request"};
  try {
    const key = canary.credentialKeyName ? credential(env, canary.credentialKeyName) : "";
    if (canary.credentialKeyName && !key) return {status: "skipped", ok: false, reason: "missing-credential"};
    const url = new URL(canary.request.url);
    if (key && canary.queryCredentialParam) url.searchParams.set(canary.queryCredentialParam, key);
    const headers = {...(canary.request.headers || {})};
    if (key && canary.authHeaderName) headers[canary.authHeaderName] = `${canary.authPrefix || ""}${key}`;
    const sendOnce = () => requestJson(url.toString(), {method: canary.request.method || "GET", headers}, 15000, providerId === "loc" ? 1 : 0);
    const payload = providerId === "loc"
      ? await requestWithHostRateLimit({
        hostClass: "loc-json",
        url: url.toString(),
        stateDir: rateStateDir,
        now,
        request: sendOnce,
      })
      : await sendOnce();
    const shape = validateCanaryShape(payload, canary);
    return {status: shape.ok ? "passed" : "failed", ok: shape.ok, shape};
  } catch (error) {
    if (error?.code === "provider-cooldown") return {status: "cooldown", ok: false, cooldown: error.cooldown, until: error.cooldown?.until || null, error: text(error?.message || error)};
    if (error?.code === "provider-rate-deferred") return {status: "deferred", ok: false, nextEligibleAt: error.nextEligibleAt || null, error: text(error?.message || error)};
    return {status: isBlockedResponse(error) ? "blocked" : "failed", ok: false, error: text(error?.message || error)};
  }
}

export async function runProviderContractWatch({root = process.cwd(), now = new Date(), fetchImpl = globalThis.fetch, requestJson = httpRequestJson, auditFile = path.join(root, "build/config/provider_docs_audit.json"), contractsFile = path.join(root, "build/config/provider_contracts.json"), snapshotDir = path.join(root, "build/runtime/provider_specs/snapshots"), baselineSnapshotDir = path.join(root, "build/config/provider_specs"), runtimeStateDir = path.join(root, "build/runtime/provider_specs"), reportDir = path.join(root, "build/runtime/provider_watch"), rateStateDir = path.join(root, "build/runtime/loc-cache/limiter"), providerIds = null, allowNetwork = true, prepareOmniRoute = null, envOverrides = null} = {}) {
  const env = {...loadEnv(root), ...process.env, ...(envOverrides || {})};
  const routePolicyFile = path.join(root, "build/config/llm_routing.json");
  if (!fs.existsSync(routePolicyFile)) throw new Error("provider watch requires the current LLM routing deprecation policy");
  const routePolicy = JSON.parse(fs.readFileSync(routePolicyFile, "utf8"));
  const deprecatedProviders = routePolicy.deprecatedProviders || {};
  const audit = JSON.parse(fs.readFileSync(auditFile, "utf8"));
  const contractsDoc = JSON.parse(fs.readFileSync(contractsFile, "utf8"));
  const providers = {...(contractsDoc.providers || {})};
  const supplementalContracts = {...(contractsDoc.geodataProviders || {}), ...(contractsDoc.archiveSources || {})};
  const auditProviders = {...(audit.providers || {})};
  const results = [];
  const selectedProviderIds = providerIds == null
    ? [...new Set([...Object.keys(providers), ...Object.keys(supplementalContracts), ...Object.keys(PRODUCTION_PROVIDER_METADATA)])].sort()
    : [...new Set(providerIds.map(String))].sort();
  for (const providerId of selectedProviderIds) {
    if (Object.hasOwn(deprecatedProviders, providerId)) {
      results.push({provider: providerId, type: "provider-deprecated", docsChecked: [], specSha256: null, sourceHashes: [], canary: {status: "skipped", ok: false, reason: "provider-deprecated"}, status: "deprecated", degraded: false, autoApplied: [], autoApplyReverted: [], error: null, changes: []});
      continue;
    }
    const contract = providers[providerId] || supplementalContracts[providerId] || {};
    const metadata = PRODUCTION_PROVIDER_METADATA[providerId] || {};
    const entry = auditEntry(providerId, {...metadata, ...(auditProviders[providerId] || {})}, {...metadata, ...contract}, env);
    // LoC's documentation lives on the same challenged host as its JSON API. The bounded daily
    // recheck is the single rate-limited JSON canary below; fetching several docs pages first
    // would both consume the budget and potentially request again during a challenge window.
    const urls = providerId === "loc" ? [] : sourceUrls(entry);
    const previousFile = path.join(snapshotDir, `${providerId}.json`);
    const baselineFile = path.join(baselineSnapshotDir, `${providerId}.json`);
    let previous = null;
    try { previous = JSON.parse(fs.readFileSync(previousFile, "utf8")); }
    catch { try { previous = JSON.parse(fs.readFileSync(baselineFile, "utf8")); } catch {} }
    const fetchedSources = [], fetchErrors = [];
    if (allowNetwork && typeof fetchImpl === "function" && urls.length) {
      for (const url of urls) {
        let requestTimer = null;
        try {
          const controller = new AbortController();
          requestTimer = setTimeout(() => controller.abort(), 120_000);
          const requestDocs = () => fetchImpl(url, {method: "GET", redirect: "follow", headers: {accept: "application/json,text/html;q=0.9"}, signal: controller.signal});
          const response = providerId === "loc" && new URL(url).hostname === "www.loc.gov"
            ? await requestWithHostRateLimit({hostClass: "loc-json", url, stateDir: rateStateDir, now, request: requestDocs})
            : await requestDocs();
          const body = await response.text();
          if (isBlockedResponse({status: response.status, body})) {
            fetchedSources.push({url, kind: sourceKind(url, entry), status: "blocked", error: `HTTP ${response.status || 403} bot challenge`});
            fetchErrors.push(`HTTP ${response.status || 403} bot challenge`);
            continue;
          }
          if (!response.ok) { fetchErrors.push(`HTTP ${response.status} for ${url}`); continue; }
          let payload; try { payload = JSON.parse(body); } catch { payload = body; }
          fetchedSources.push({url, kind: sourceKind(url, entry), status: "fetched", contentHash: sha256(body), contentType: response.headers?.get?.("content-type") || "", snapshot: snapshotValue(payload, response.headers?.get?.("content-type") || "")});
        } catch (error) {
          const message = text(error?.message || error);
          fetchErrors.push(`${url}: ${message}`);
          if (error?.code === "provider-cooldown" || isBlockedResponse(error)) {
            fetchedSources.push({url, kind: sourceKind(url, entry), status: "blocked", error: message});
            if (providerId === "loc") break;
          }
        } finally {
          if (requestTimer) clearTimeout(requestTimer);
        }
      }
    }
    const previousByUrl = new Map(previousSources(previous).map(source => [source.url, source]));
    const blockedSources = fetchedSources.filter(source => source.status === "blocked");
    const classifications = fetchedSources.filter(source => source.status === "fetched").map(source => classifySourceChange(previousByUrl.get(source.url), source));
    if (!classifications.length && !blockedSources.length && previousSources(previous).length && !fetchErrors.length) classifications.push({type: "unchanged", changes: []});
    const classification = blockedSources.length ? {type: "blocked", changes: [], reason: blockedSources[0].error} : combineClassifications(classifications);
    let canary;
    const dataAdapterCanary = DATA_ADAPTER_CANARIES[providerId];
    const canaryDef = entry.canary || defaultCanary(providerId, contract, env);
    const canaryCredentialMissing = canaryDef?.credentialKeyName && !credential(env, canaryDef.credentialKeyName);
    // OmniRoute runs on demand (idle-stop after 30 min), so its canary starts it through the lifecycle
    // (which also writes the lease) instead of reporting a stopped service as a broken contract.
    let serviceStartError = null;
    if (providerId === "omniroute" && allowNetwork && typeof prepareOmniRoute === "function" && !canaryCredentialMissing) {
      try { await prepareOmniRoute({root}); } catch (error) { serviceStartError = text(error?.message || error); }
    }
    canary = serviceStartError
      ? {status: "failed", ok: false, error: `on-demand start failed: ${serviceStartError}`}
      : dataAdapterCanary
      ? await runDataAdapterCanary({providerId, root, fetchImpl, requestJson, env})
        : canaryCredentialMissing
          ? {status: "skipped", ok: false, reason: "missing-credential"}
          : canaryDef.enabled === false
            ? {status: "skipped", ok: false, reason: canaryDef.reason || "canary-disabled"}
            : await runCanary({providerId, root, rateStateDir, now, requestJson, canary: canaryDef, env});
    let autoApplied = [];
    let autoApplyReverted = [];
    // Provider contract files are approved gate data. Runtime documentation drift is diagnostic
    // evidence only; changing the route contract requires the ordinary reviewed engine update.
    const transientCooldown = canary.status === "cooldown" && canary.cooldown?.until;
    const rateDeferred = canary.status === "deferred" && canary.nextEligibleAt;
    const transientCanary = canary.status === "transient";
    const canaryRequestIncomplete = canary.status === "canary-request-incomplete";
    const credentialUnavailable = ["credential-missing", "credential-rejected"].includes(canary.status);
    const noAlternativeChallenge = ["usgs", "noaa-photo"].includes(providerId) && (classification.type === "blocked" || canary.status === "blocked");
    const finalType = canaryRequestIncomplete
      ? "canary-request-incomplete"
      : credentialUnavailable
        ? canary.status
        : transientCanary
          ? "transient"
      : transientCooldown
      ? "cooldown"
      : rateDeferred
        ? "rate-deferred"
      : noAlternativeChallenge
        ? "challenge-no-documented-alternative"
        : autoApplyReverted.length || canary.status === "failed"
          ? "breaking"
          : classification.type;
    // Degraded removes a provider from routing (preflight_media_sources), so it needs evidence the API
    // itself is broken. A documentation page behind a bot challenge is not that evidence: with a
    // passing live canary the provider is healthy and the docs are merely unverifiable today
    // (never bypass the challenge). Without a passing canary a blocked docs page stays degraded.
    const docsBlockedOnly = finalType === "blocked" && canary.status === "passed" && canary.ok === true;
    const degraded = canaryRequestIncomplete || credentialUnavailable || transientCanary || transientCooldown || rateDeferred
      ? false
      : noAlternativeChallenge || ((["breaking", "blocked"].includes(finalType) && !docsBlockedOnly) || canary.status === "blocked");
    if (fetchedSources.length) {
      fs.mkdirSync(snapshotDir, {recursive: true});
      const currentSources = fetchedSources.length ? fetchedSources : previousSources(previous);
      // Provider page fetch times are volatile runtime observations. Keep content-addressed source
      // material in provider_specs and put freshness metadata in the runtime sidecar.
      writeJsonAtomicIfChanged(previousFile, {schemaVersion: 2, provider: providerId, sources: currentSources});
      writeJson(path.join(runtimeStateDir, `${providerId}.json`), {
        schemaVersion: 1,
        provider: providerId,
        fetchedAt: nowIso(now),
        checkedAt: nowIso(now),
        sourceHashes: currentSources.map(source => ({url: source.url, kind: source.kind, sha256: source.contentHash || null, status: source.status || "fetched"})),
      });
      const specSource = currentSources.find(source => source.kind === "spec" && source.contentHash);
      entry.specSha256 = specSource?.contentHash || entry.specSha256 || previous?.specSha256 || null;
      entry.sourceHashes = currentSources.map(source => ({url: source.url, kind: source.kind, sha256: source.contentHash || null, status: source.status || "fetched"}));
    }
    const status = canaryRequestIncomplete ? "watch-defect" : credentialUnavailable ? canary.status : transientCanary ? "deferred" : transientCooldown ? "cooldown" : rateDeferred ? "deferred" : noAlternativeChallenge ? "challenge-no-documented-alternative" : degraded ? "degraded" : "healthy";
    results.push({provider: providerId, type: docsBlockedOnly ? "docs-blocked-canary-passed" : finalType, docsChecked: urls, specSha256: entry.specSha256 || null, sourceHashes: entry.sourceHashes || [], canary, cooldown: transientCooldown ? canary.cooldown : null, until: transientCooldown ? canary.cooldown.until : rateDeferred ? canary.nextEligibleAt : null, routeAlternative: noAlternativeChallenge ? "commons-agency" : null, status, degraded, autoApplied, autoApplyReverted, error: fetchErrors.length ? fetchErrors.join("; ") : null, changes: classification.changes || []});
  }
  // Audits, contracts, and saved specs are approved input data. Runtime status, source observations,
  // proposed configuration changes, and repair work orders remain disposable diagnostics.
  const observations = {schemaVersion: 1, checkedAt: nowIso(now), providers: {}};
  for (const row of results) observations.providers[row.provider] = {
    checkedAt: nowIso(now), status: row.status, classification: row.type, degraded: row.degraded,
    sourceHashes: row.sourceHashes || [], canary: row.canary,
    cooldown: row.cooldown || null, nextEligibleAt: row.until || null,
    changes: row.changes || [], autoApplied: [],
  };
  writeJson(path.join(root, "build", "runtime", "maintenance", "provider_contract_observations.json"), observations);
  const repairOrders = results.filter(row => row.degraded).map(row => ({
    provider: row.provider, classification: row.type, checkedAt: nowIso(now),
    canary: row.canary?.status || "unknown", error: row.canary?.error || null,
    docsChecked: row.docsChecked || [], changes: row.changes || [],
    nextAction: "Review the provider contract changes and update approved config through the normal engine release route.",
  }));
  writeJson(path.join(root, "build", "runtime", "maintenance", "provider_repair_orders.json"), {schemaVersion:1,checkedAt:nowIso(now),orders:repairOrders});
  const degraded = results.filter(row => row.degraded).map(row => row.provider);
  const cooldowns = results.filter(row => row.cooldown && typeof row.cooldown === "object").map(row => ({provider: row.provider, ...row.cooldown}));
  const deferred = results.filter(row => ["rate-deferred", "transient"].includes(row.type)).map(row => ({provider: row.provider, nextEligibleAt: row.until}));
  const watchDefects = results.filter(row => row.type === "canary-request-incomplete").map(row => row.provider);
  const report = {schemaVersion: 1, checkedAt: nowIso(now), freshnessMaxAgeSeconds: 86400, providers: results, degraded, cooldowns, deferred, watchDefects, status: degraded.length ? "DEGRADED" : watchDefects.length ? "WATCH_DEFECT" : cooldowns.length || deferred.length ? "COOLDOWN" : "PASS"};
  fs.mkdirSync(reportDir, {recursive: true});
  writeJson(path.join(reportDir, `${nowIso(now).slice(0, 10)}.json`), report);
  writeJson(path.join(reportDir, "latest.json"), report);
  return report;
}
