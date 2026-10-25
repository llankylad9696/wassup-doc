import crypto from "node:crypto";
import fs from "node:fs";
import {renameWithRetry} from "./files.mjs";
import path from "node:path";
import os from "node:os";
import {spawn, spawnSync} from "node:child_process";
import {asUrl, requestJson, request as httpRequest, download, withRequestPolicy} from "./http.mjs";
import {credential, loadEnv} from "./env.mjs";
import {normalizeLicense} from "./review.mjs";
import {pathToFileURL} from "node:url";
import {normalizeArchivalRights} from "./providers/archival_sources.mjs";
import {assessPresenterRisk,checkFaces} from "./face_check.mjs";
import {assertFixtureEpisode, FIXTURE_PROVIDER_ID} from "./fixture_episode.mjs";
import {normalizeToken, DEFAULT_LANGUAGE} from "./lexical_normalization.mjs";
import {dispatchSourceQuery, getSourceQueryContract, sourceQueryDescriptor} from "./source_query_contract.mjs";
import {resolveDomainStrategy} from "./domain_strategy.mjs";
import {searchNASA3D, searchPolyHaven, mapSmithsonianModel3d} from "./model3d_adapters.mjs";
import {archivalAdapterFingerprintSource, archivalProviderAdapters, fetchUsgs3depProfile, searchUsgs3depDemTiles} from "./providers/archival_sources.mjs";
import {searchWebDiscovery} from "./providers/web_discovery.mjs";
import {searchDvids} from "./providers/dvids.mjs";
import {buildSotSearchQuery} from "./transcript_match.mjs";
import {resolveYoutubeChannelPolicy} from "./sot_plan.mjs";
import {compactProviderQuery} from "./sourcing_query_planner.mjs";
import {channelSearchCacheIdentity, readChannelSearchCache, writeChannelSearchCache} from "./channel_search_cache.mjs";
import {ContractError, buildQueryVariant, canonicalJson, contractHash, QUERY_VARIANT_VERSION, sha256, loadProviderContract, validateProviderContract, validateQueryVariant} from "./provider_contracts.mjs";
import {admitProtectedContext, validateProtectedWireRequest} from "./provider_protected_context.mjs";
import {normalizeCandidateV2, CandidateNormalizationError, quarantineCandidate} from "./candidate_normalizer.mjs";
import {youtubeRightsFor} from "./rights_licenses.mjs";
import {normalizeProviderRecord, ProviderShapeError} from "./provider_normalizer.mjs";
import {downloadSketchfabModel, searchSketchfabModels, SKETCHFAB_MAX_ARCHIVE_BYTES, SKETCHFAB_PROBE_MAX_BYTES} from "./providers/sketchfab_media.mjs";
import {queryTermsForLimit} from "./provider_query_terms.mjs";
import {requestWithHostRateLimit} from "./host_rate_limiter.mjs";

const stripHtml = value => String(value || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const first = value => Array.isArray(value) ? value[0] : value;
const PROVIDER_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
// v4 invalidates normalized results produced before the subject-anchor and LoC visual-resource
// fixes. Reusing v2 would preserve bad relevance scores and ALTO pseudo-image URLs indefinitely.
const PROVIDER_CACHE_VERSION = 6;

// CACHE CONTRACT FINGERPRINT (2026-08-17): a static cache version is easy to forget when a
// provider contract, registry policy, or adapter changes. Bind every discovery result to the
// executable adapter source plus the provider's relevant registry/contract policy. This keeps the
// cache reusable across episodes/projects while automatically invalidating it after a real runtime
// semantics change. Unreadable policy files deliberately produce a unique degraded fingerprint,
// never a collision with a trustworthy cache.
const providerSourceFingerprint = (() => {
  try { return crypto.createHash("sha256").update(fs.readFileSync(new URL("./provider_clients.mjs", import.meta.url))).digest("hex"); }
  catch { return "adapter-source-unavailable"; }
})();
const candidateNormalizerFingerprint = (() => {
  try { return crypto.createHash("sha256").update(fs.readFileSync(new URL("./candidate_normalizer.mjs", import.meta.url))).digest("hex"); }
  catch { return "candidate-normalizer-source-unavailable"; }
})();
const providerConfigFingerprints = new Map();
function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonicalize(item)]));
  return value;
}
function providerConfigFingerprint(providerId) {
  if (providerConfigFingerprints.has(providerId)) return providerConfigFingerprints.get(providerId);
  let fingerprint = "provider-config-unavailable";
  try {
    const configRoot = path.join(process.cwd(), "build", "config");
    const registryFile = path.join(configRoot, "provider_registry.json");
    const contractsFile = path.join(configRoot, "provider_contracts.json");
    const docsAuditFile = path.join(configRoot, "provider_docs_audit.json");
    const youtubePolicyFile = path.join(configRoot, "youtube_transformative_policy.json");
    const domainStrategiesFile = path.join(configRoot, "domain_strategies.json");
    const channelProfileFile = path.join(process.cwd(), "build", "intelligence", "channel_profile.json");
    const registry = JSON.parse(fs.readFileSync(registryFile, "utf8"));
    const contracts = JSON.parse(fs.readFileSync(contractsFile, "utf8"));
    const payload = canonicalize({
      source: providerSourceFingerprint,
      registryPolicy: registry.policy,
      registryProvider: registry.providers?.[providerId],
      contractPolicy: contracts.policy,
      contractProvider: contracts.providers?.[providerId],
      // These files are consumed by preflight/adapter behavior but are not represented in the
      // provider row itself. Hash their bytes so a docs/contract or YouTube duration change cannot
      // accidentally reuse a result produced under the previous discovery contract.
      docsAuditSha256: crypto.createHash("sha256").update(fs.readFileSync(docsAuditFile)).digest("hex"),
      youtubePolicySha256: crypto.createHash("sha256").update(fs.readFileSync(youtubePolicyFile)).digest("hex"),
      domainStrategiesSha256: crypto.createHash("sha256").update(fs.readFileSync(domainStrategiesFile)).digest("hex"),
      channelProfileSha256: crypto.createHash("sha256").update(fs.readFileSync(channelProfileFile)).digest("hex"),
    });
    fingerprint = crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  } catch { /* a missing policy must force a cache miss, not bless stale results */ }
  providerConfigFingerprints.set(providerId, fingerprint);
  return fingerprint;
}

// youtube_transformative_policy.json's own note already claims this adapter "reads this same 180s
// default" -- it used to hardcode a second copy instead, so tightening the policy would have left
// the adapter searching at the old ceiling. Read the policy, and fail rather than guess a default.
function youtubeMaxSourceDurationSec() {
  const policy = resolveYoutubeChannelPolicy({ root: process.cwd() });
  const value = Number(policy?.maximumSourceDurationSec);
  if (!Number.isFinite(value) || value <= 0) throw new Error("YouTube channel policy maximumSourceDurationSec is missing or invalid");
  return value;
}

function urlsIn(value, output = []) {
  if (typeof value === "string" && /^https?:\/\//i.test(value)) output.push(value);
  else if (Array.isArray(value)) for (const item of value) urlsIn(item, output);
  else if (value && typeof value === "object") for (const item of Object.values(value)) urlsIn(item, output);
  return output;
}

function recordTitle(recordUrl, fallback) {
  try {
    const segment = new URL(recordUrl).pathname.split("/").filter(Boolean).at(-1) || "";
    const words = segment.replace(/-\d+$/, "").replace(/[-_]+/g, " ").trim();
    return words.length >= 8 ? words : fallback;
  } catch {
    return fallback;
  }
}

function resizedUnsplashUrl(value) {
  try {
    const url = new URL(value);
    url.searchParams.set("auto", "format");
    url.searchParams.set("fit", "max");
    url.searchParams.set("w", "1920");
    url.searchParams.set("q", "88");
    return url.toString();
  } catch {
    return value;
  }
}

function providerCacheFile(providerId, query, options = {}) {
  const key = JSON.stringify({
    version: PROVIDER_CACHE_VERSION,
    configFingerprint: providerConfigFingerprint(providerId),
    providerId,
    query,
    queryKind: options.queryKind || "",
    operation: options.operation || "",
    limit: Number(options.limit || 0),
    mediaType: options.mediaType || "",
    orientation: options.item?.orientation || "landscape",
    // Every per-item field an adapter actually branches on has to be in the key, or two items that
    // share a query silently share each other's results: youtube() filters by
    // youtubeMaxDurationSec (a 180s item would serve its truncated result to a 300s item), and
    // brand-domain adapters consume the typed normalized hostname, not a keyword cache entry.
    youtubeMaxDurationSec: Number(options.item?.youtubeMaxDurationSec || 0),
    domain: String(options.item?.domain || ""),
    // Page identity is part of the cache key. A cursor/page/offset result must never alias the
    // first page, or a resumed frontier can silently consume a duplicate page as new evidence.
    cursor: options.cursor ?? options.nativeQuery?.cursor ?? null,
    page: options.page ?? null,
    offset: options.offset ?? null,
    queryOptions: JSON.stringify(Object.fromEntries(["startDate","endDate","dates","series","typeOfMaterials","fieldFilters","facets","acousticFilters","similarTo","similaritySpace","terrainOperation","path","bbox","resolutionM","pointsPerSegment","demResolution"].filter(key => options[key] !== undefined).map(key => [key, options[key]]))),
    protectedContext: options.protectedContext||null,
    protectedContextAdmission: options.protectedContextAdmission||null,
  });
  const hash = crypto.createHash("sha256").update(key).digest("hex");
  return path.join(process.cwd(), "build", "task_cache", "provider_search", `${providerId}-${hash}.json`);
}

function readProviderCache(file) {
  try {
    const stat = fs.statSync(file);
    if (Date.now() - stat.mtimeMs > PROVIDER_CACHE_TTL_MS) return null;
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    return doc?.schemaVersion === 1 ? doc.result : null;
  } catch {
    return null;
  }
}

function writeProviderCache(file, result) {
  fs.mkdirSync(path.dirname(file), {recursive:true});
  const temporary = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify({schemaVersion:1,cachedAt:new Date().toISOString(),result})}\n`);
  renameWithRetry(temporary, file, {removeSourceOnFailure:true});
}

export function providerSearchIsCacheable(providerId, options = {}) {
  return !["nara", "freesound"].includes(providerId) && typeof options.requestJson !== "function";
}

function channelSearchCachePolicy(providerId) {
  try {
    const policy = JSON.parse(fs.readFileSync(path.join(process.cwd(), "build", "config", "maintenance_policy.json"), "utf8")).providerSearchCache || {};
    if ((policy.rightsVolatileProviders || []).includes(providerId)) return null;
    const registry = JSON.parse(fs.readFileSync(path.join(process.cwd(), "build", "config", "provider_registry.json"), "utf8"));
    const providers = registry.providers;
    const row = Array.isArray(providers) ? providers.find(item => item.id === providerId) : providers?.[providerId];
    const providerClass = archivalProviderAdapters[providerId] || row?.tier === "historical-api" || row?.tier === "archive-api" ? "archive" : row?.tier === "stock-api" ? "stock" : "default";
    return {providerClass, maxBytes: Number(policy.maxBytesPerChannel || 32 * 1024 * 1024), ttlByClass: Object.fromEntries(Object.entries(policy.classTtlSeconds || {}).map(([key, seconds]) => [key, Number(seconds) * 1000]))};
  } catch {
    // Unknown rights/cache policy is a fail-closed cache bypass.
    return null;
  }
}

// This is the single binding point between search-cache identity and S12's provider reuse identity:
// the exact executable provider fingerprint (plus provider policy) is part of every cache key.
function channelSearchIdentity(providerId, descriptor, options, contract) {
  const adapterFingerprint = crypto.createHash("sha256").update(`${providerAdapterFingerprint(providerId)}\0${providerConfigFingerprint(providerId)}`).digest("hex");
  let credentialFingerprint = null;
  try {
    const registry = JSON.parse(fs.readFileSync(path.join(process.cwd(),"build/config/provider_registry.json"),"utf8"));
    const providers = registry.providers, provider = Array.isArray(providers) ? providers.find(row=>row?.id===providerId) : providers?.[providerId];
    const credentials = Object.fromEntries((provider?.keys||[]).map(key=>[String(key),credential(process.env,String(key))?crypto.createHash("sha256").update(credential(process.env,String(key))).digest("hex"):null]));
    credentialFingerprint = crypto.createHash("sha256").update(JSON.stringify({providerId,credentials})).digest("hex");
  } catch { /* absent registry forces a distinct incomplete identity and preflight still blocks use */ }
  const stableOptions = Object.fromEntries(Object.entries(options).filter(([key])=>!new Set(["runId","episodeId","episode","requirementId","queryVariantId","attempt","retryOrder","pageOrder","outputOrder"]).has(key)));
  return channelSearchCacheIdentity({providerId, adapterFingerprint, normalizedQuery: descriptor.normalizedQuery, mediaType: options.mediaType || "", filters: {
    queryKind: descriptor.queryKind, operation: descriptor.operation, endpoint: descriptor.endpoint,
    contractSha256: crypto.createHash("sha256").update(JSON.stringify(canonicalize(contract ?? null))).digest("hex"),
    credentialFingerprint, ...stableOptions,
  }});
}

// BOUNDED CACHE MAINTENANCE (2026-08-17): provider discovery entries are disposable and expire
// after the same TTL used by readProviderCache(). Keep cleanup deliberately separate from lookup:
// S15 never performs a destructive sweep, and a maintenance caller can bound both directory work
// and deletions. Only regular, immediate-child .json files in this exact cache directory qualify;
// temp files, directories, symlinks, fresh entries, and anything outside the directory are ignored.
export function sweepExpiredProviderSearchCache({
  root = process.cwd(),
  now = Date.now(),
  ttlMs = PROVIDER_CACHE_TTL_MS,
  maxDeletes = 100,
  maxScans = 1000,
} = {}) {
  const projectRoot = path.resolve(root);
  const cacheDir = path.resolve(projectRoot, "build", "task_cache", "provider_search");
  const expectedParent = path.join(projectRoot, "build", "task_cache");
  if (path.dirname(cacheDir) !== expectedParent) throw new Error("provider-search cache path escaped project root");
  const currentMs = now instanceof Date ? now.getTime() : Number(now);
  if (!Number.isFinite(currentMs) || !Number.isFinite(ttlMs) || ttlMs < 0) throw new Error("provider-search cache sweep requires finite now and non-negative ttlMs");
  if (!Number.isInteger(maxDeletes) || maxDeletes < 0 || !Number.isInteger(maxScans) || maxScans < 0) throw new Error("provider-search cache sweep bounds must be non-negative integers");
  if (!fs.existsSync(cacheDir)) return {directory: cacheDir, scanned: 0, expired: 0, deleted: 0, skipped: 0, bounded: false};
  const cacheStat = fs.lstatSync(cacheDir);
  if (!cacheStat.isDirectory() || cacheStat.isSymbolicLink()) throw new Error("provider-search cache path is not a real directory");

  const result = {directory: cacheDir, scanned: 0, expired: 0, deleted: 0, skipped: 0, bounded: false};
  const entries = fs.readdirSync(cacheDir, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (result.scanned >= maxScans) { result.bounded = true; break; }
    result.scanned++;
    if (!entry.isFile() || !entry.name.endsWith(".json") || entry.name.includes(".tmp")) { result.skipped++; continue; }
    const file = path.resolve(cacheDir, entry.name);
    const relative = path.relative(cacheDir, file);
    if (!relative || relative.startsWith(".." + path.sep) || path.isAbsolute(relative) || path.dirname(file) !== cacheDir) { result.skipped++; continue; }
    let stat;
    try { stat = fs.lstatSync(file); } catch { result.skipped++; continue; }
    if (!stat.isFile() || currentMs - stat.mtimeMs <= ttlMs) { result.skipped++; continue; }
    result.expired++;
    if (result.deleted >= maxDeletes) { result.bounded = true; continue; }
    try { fs.unlinkSync(file); result.deleted++; } catch (error) {
      if (error?.code !== "ENOENT") result.skipped++;
    }
  }
  if (result.scanned < entries.length && result.scanned >= maxScans) result.bounded = true;
  return result;
}

// Generic scene/photography words that describe *how* a shot looks rather than *what* it
// depicts. Query text is full of these ("close up", "background", "editorial"); keyword-search
// providers with thin libraries (observed: Pixabay) will happily return a completely
// unrelated result that only shares one of these words and call it a top match. Excluding
// them from the relevance check keeps it anchored to the actual
// subject instead of the generic framing words around it.
const RELEVANCE_MINIMUM_TERM_LENGTH = 4;

// Relevance vocabulary is a domain-strategy input. Generic callers receive only production framing
// words; missing or malformed profiles fail closed to that neutral list.
const NEUTRAL_RELEVANCE_STOPWORDS = Object.freeze([
  "close", "up", "shot", "shots", "view", "photo", "photos", "image", "images", "video", "videos",
  "texture", "background", "closeup", "clean", "holding", "pouring", "scene", "setting", "indoor", "indoors",
  "table", "counter", "surface", "macro", "footage", "clip", "clips", "stock", "editorial", "context",
  "comparing", "detail", "details"
]);
const relevanceStopwordCache = new Map();

function relevanceStopwords(root = process.cwd()) {
  const rootKey = path.resolve(root);
  const cached = relevanceStopwordCache.get(rootKey);
  if (cached) return new Set(cached);
  let values = NEUTRAL_RELEVANCE_STOPWORDS;
  try {
    const configured = resolveDomainStrategy(root).relevance?.stopwords;
    if (Array.isArray(configured) && configured.length && configured.every(value => typeof value === "string" && value.trim())) {
      values = configured.map(value => value.trim().toLowerCase());
    }
  } catch {
    // A caller that is only using the lexical helper may not have an active channel profile yet.
    // Keep the neutral, subject-preserving behavior in that diagnostic context.
  }
  // Domain strategy and channel-profile inputs are immutable during a stage process. Cache the
  // normalized vocabulary once per checkout so episode-wide candidate matching does not parse
  // and hash those policy files for every candidate/query pair. A stage restart observes updates.
  relevanceStopwordCache.set(rootKey, values);
  return new Set(values);
}

/** The definitional inputs of relevance derivation, exposed so lib/relevance_derivation.mjs can
 *  fingerprint the algorithm without importing its internals or duplicating them. */
export const relevanceDerivationInputs = ({root = process.cwd()} = {}) => ({ stopwords: relevanceStopwords(root), minimumTermLength: RELEVANCE_MINIMUM_TERM_LENGTH });

export function relevanceTerms(query, {root = process.cwd()} = {}) {
  const stopwords = relevanceStopwords(root);
  return [...new Set(String(query || "").toLowerCase().split(/[^a-z0-9]+/).filter(term => term.length >= RELEVANCE_MINIMUM_TERM_LENGTH && !stopwords.has(term)))];
}

// LEXICAL EQUIVALENCE IS A LANGUAGE QUESTION, NOT A NICHE ONE (2026-08-08). This compared whole
// tokens, so "shelves" and "shelf" were unrelated words -- and a fixture video genuinely showing
// shelves scored 0 against a shelf query whose own mustShow explicitly allowed that context. It was
// never shortlisted, so never materialized or reviewed: the one missing identity in a proven deficit.
//
// Normalization is an ADDITIONAL comparison key. The raw query terms and raw matched terms are still
// what gets recorded as evidence, an exact match still counts exactly as it did, and nothing here
// touches the provider query, the source metadata, mustShow/mustAvoid, or the reviewer prompt.
// All morphology lives behind lib/lexical_normalization.mjs, owned per language.
export function assessCandidateRelevance(query, values = [], { language = DEFAULT_LANGUAGE, root = process.cwd() } = {}) {
  const queryTerms = relevanceTerms(query, {root});
  const haystack = values.map(value => String(value || "")).join(" ").toLowerCase();
  const haystackTerms = new Set(haystack.split(/[^a-z0-9]+/).filter(Boolean));
  const normalizedHaystack = new Set([...haystackTerms].map(term => normalizeToken(term, { language })));
  const matchedTerms = queryTerms.filter(term => haystackTerms.has(term)
    || normalizedHaystack.has(normalizeToken(term, { language })));
  const relevanceCoverage = queryTerms.length ? matchedTerms.length / queryTerms.length : 0;
  const minimumStrongMatches = Math.min(2, queryTerms.length);
  const relevanceWarning = queryTerms.length > 0 && (
    matchedTerms.length < minimumStrongMatches ||
    relevanceCoverage < 0.5
  );
  const phraseBonus = queryTerms.length > 1 && haystack.includes(queryTerms.join(" ")) ? 20 : 0;
  return {
    queryTerms,
    matchedTerms,
    // Diagnostics, not scoring: which terms needed normalization to match at all. Keeping this
    // visible is what lets a future reader tell a genuine subject match from a morphological one
    // without re-deriving it, and it is how the shelf/shelves defect would have been caught earlier.
    normalizedMatches: queryTerms.filter(term => !haystackTerms.has(term)
      && normalizedHaystack.has(normalizeToken(term, { language }))),
    relevanceCoverage,
    relevanceScore:Math.round(relevanceCoverage * 100 + phraseBonus),
    relevanceWarning,
  };
}

function candidate(provider, query, data) {
  const rawRights = String(data.rawRights || data.license || "");
  const title = stripHtml(data.title) || "Untitled";
  const description = stripHtml(data.description);
  const recordUrl = data.recordUrl || "";
  const {queryTerms,matchedTerms,normalizedMatches,relevanceCoverage,relevanceScore,relevanceWarning} =
    assessCandidateRelevance(query,[title,description,recordUrl]);
  return {
    id: `${provider}:${data.providerId}`,
    provider,
    providerId: String(data.providerId),
    providerAssetId: String(data.providerAssetId ?? data.providerId),
    sourceUrl: data.sourceUrl || data.downloadUrl || data.recordUrl || "",
    query,
    title,
    description,
    mediaType: data.mediaType || "image",
    format: data.format || null,
    assetType: data.assetType || null,
    sizeBytes: Number(data.sizeBytes || 0) || null,
    polygonCount: Number(data.polygonCount || 0) || null,
    hints: data.hints && typeof data.hints === "object" ? data.hints : null,
    ...(data.providerMetadata && typeof data.providerMetadata === "object" ? {providerMetadata: data.providerMetadata} : {}),
    technicalEvidence: {
      mimeType: data.mimeType ?? data.mime ?? null,
      bytes: data.bytes ?? data.sizeBytes ?? null,
      width: data.width ?? null,
      height: data.height ?? null,
      durationMs: data.durationMs ?? null,
      frameRate: data.frameRate ?? null,
      codec: data.codec ?? null,
      colorSpace: data.colorSpace ?? null,
      audioChannels: data.audioChannels ?? null,
    },
    previewUrl: data.previewUrl || data.downloadUrl,
    downloadUrl: data.downloadUrl || "",
    recordUrl,
    creator: stripHtml(data.creator) || "Unknown",
    date: stripHtml(data.date),
    width: Number(data.width || 0) || null,
    height: Number(data.height || 0) || null,
    duration: Number(data.duration || 0) || null,
    rawRights,
    license: data.license || normalizeLicense(rawRights),
    rightsStatus: data.rightsStatus || (normalizeLicense(rawRights) === "review-required" ? "review-required" : "machine-recognized"),
    attribution: stripHtml(data.attribution),
    rights: data.rights && typeof data.rights === "object" ? data.rights : null,
    downloadLocation: data.downloadLocation || "",
    fetchedAt: new Date().toISOString(),
    relevanceQueryTerms: queryTerms,
    relevanceMatchedTerms: matchedTerms,
    relevanceNormalizedMatches: normalizedMatches,
    relevanceTermCount: queryTerms.length,
    relevanceMatchedTermCount: matchedTerms.length,
    relevanceCoverage,
    relevanceScore,
    // A one-word overlap in a multi-term query is weak evidence, not a topical match.
    // It remains available for visual review but cannot front-run stronger candidates.
    relevanceWarning,
  };
}

function providerResult(candidates, {totalAvailable = candidates.length, next = null, responseShape = "unknown", geodataArtifacts = null} = {}) {
  return {candidates, totalAvailable:Number(totalAvailable ?? candidates.length) || candidates.length, next, responseShape, ...(geodataArtifacts ? {geodataArtifacts} : {})};
}

async function wikimedia(query, {limit, mediaType, env, nativeQuery, requestJson: request = requestJson}) {
  const ua = credential(env, "DOCUMENTARY_USER_AGENT");
  const token = credential(env, "WIKIMEDIA_ACCESS_TOKEN");
  if (!ua) throw new Error("DOCUMENTARY_USER_AGENT is required by Wikimedia policy");
  if (!token) throw new Error("WIKIMEDIA_ACCESS_TOKEN is required by the project OAuth policy");
  const headers = {"user-agent": ua, "api-user-agent": ua, "authorization":`Bearer ${token}`};
  const titles = [];
  let continuation = null, totalAvailable = 0;
  // Commons tokenizes srsearch as a conjunction. S12's planner emits a compact subject query;
  // strip residual narration/shot terms at the API boundary as well so legacy searchPasses do
  // not turn a valid Commons search into an accidental exact phrase requirement.
  const compacted = compactProviderQuery(query, 6) || query;
  // Commons' broad search ranks documents alongside photos. Search for the requested file class,
  // and remove an era qualifier that otherwise excludes indexed titles that lack a date token.
  const withoutEra = compacted.replace(/\b(?:early|late|mid)[- ]+(?=(?:18|19|20)\d{2}s?\b)/gi, "").replace(/\b(?:18|19|20)\d{2}s?\b/gi, "").replace(/\s+/g, " ").trim();
  const fileClass = mediaType === "image" || mediaType === "map" ? "filetype:bitmap"
    : mediaType === "video" ? "filetype:video"
      : mediaType === "audio" ? "filetype:audio" : "filetype:document";
  const nativeSearch = String(nativeQuery?.params?.srsearch || "").trim();
  const nativeTerms = nativeSearch.replace(/\bfiletype:\S+/ig, "").replace(/\b(?:18|19|20)\d{2}s?\b/ig, "").replace(/\s+/g, " ").trim();
  const searchQuery = `${nativeTerms || withoutEra || compacted} ${fileClass}`;
  do {
    const search = await request(asUrl("https://commons.wikimedia.org/w/api.php", {
      action:"query", list:"search", srnamespace:6, srsearch:searchQuery, srlimit:Math.min(limit - titles.length, 50), sroffset:continuation, format:"json", origin:"*"
    }), {headers});
    totalAvailable = Number(search.query?.searchinfo?.totalhits || totalAvailable);
    titles.push(...(search.query?.search || []).map(item => item.title));
    continuation = search.continue?.sroffset ?? null;
  } while (continuation != null && titles.length < limit);
  if (!titles.length) return providerResult([], {totalAvailable,responseShape:"query.search + query.searchinfo.totalhits + continue.sroffset"});
  // BATCH imageinfo IN CHUNKS (2026-07-31): a single titles.join("|") request grew past Commons'
  // server URL-length cap (414 Request-URI Too Long) once a search accumulated enough long file
  // titles -- confirmed live, deterministic, not a transient network blip. Wikimedia's own API
  // limits (non-bot) list results to 50 titles per query anyway, so chunk at 50 and merge pages.
  const WIKIMEDIA_TITLES_PER_REQUEST = 50;
  const pages = {};
  for (let start = 0; start < titles.length; start += WIKIMEDIA_TITLES_PER_REQUEST) {
    const chunk = titles.slice(start, start + WIKIMEDIA_TITLES_PER_REQUEST);
    const info = await request(asUrl("https://commons.wikimedia.org/w/api.php", {
      action:"query", prop:"imageinfo", titles:chunk.join("|"), iiprop:"url|size|mime|extmetadata", iiurlwidth:960, format:"json", origin:"*"
    }), {headers});
    Object.assign(pages, info.query?.pages || {});
  }
  const candidates = Object.values(pages).flatMap(page => {
    const ii = page.imageinfo?.[0];
    if (!ii?.url) return [];
    // 2026-07-26: classify from the `mime` already requested at iiprop above, instead of collapsing
    // everything non-video into "image". A Commons record with mime application/pdf, image/vnd.djvu
    // or image/tiff is a scanned DOCUMENT — labelling it "image" meant a document-tier allocation
    // resolved to a .pdf that the renderer then tried to draw as a photo. (LESSONS.md attributes this
    // to fetch_history_media.mjs; the actual defect is here.) Masked today only because EP001 has zero
    // document-tier allocations, so it re-blocks the first time any episode plans one.
    const mime = String(ii.mime || "").toLowerCase();
    const kind = mime.startsWith("video/") ? "video"
      : mime.startsWith("audio/") ? "audio"
      : /^application\/pdf$|djvu|^image\/tiff$/.test(mime) ? "document"
      : "image";
    // Filter to the requested class in BOTH directions. Previously only "video" requests filtered, so
    // an image request happily accepted a PDF.
    if (mediaType === "video" && kind !== "video") return [];
    if (mediaType === "image" && kind !== "image") return [];
    if (mediaType === "audio" && kind !== "audio") return [];
    if (mediaType === "document" && kind !== "document") return [];
    if (mediaType === "map" && kind !== "image") return [];
    const meta = ii.extmetadata || {};
    const rights = [meta.LicenseShortName?.value, meta.UsageTerms?.value, meta.Copyrighted?.value].filter(Boolean).join(" | ");
    return [candidate("wikimedia", query, {
      providerId: page.pageid, title: page.title.replace(/^File:/, ""), description: meta.ImageDescription?.value,
      mediaType: kind, previewUrl: ii.thumburl || ii.url, downloadUrl: ii.url, recordUrl: ii.descriptionurl,
      creator: meta.Artist?.value || meta.Credit?.value, date: meta.DateTimeOriginal?.value || meta.DateTime?.value,
      width: ii.width, height: ii.height, rawRights: rights, attribution: meta.AttributionRequired?.value,
      mime: ii.mime, bytes: ii.size,
    })];
  });
  return providerResult(candidates,{totalAvailable,next:continuation,responseShape:"query.pages[].imageinfo[]"});
}

// LoC JSON API: 20 req/min, 1 h block that restarts on any request made during the block
// (https://www.loc.gov/apis/json-and-yaml/working-within-limits/). Every www.loc.gov call goes
// through the cross-process host limiter, single attempt (a retry inside a block extends it).
const LOC_DETAIL_LIMIT = 10;
const LOC_MAX_DEFER_MS = 30_000;
async function locJson(url, {sleep = ms => new Promise(resolve => setTimeout(resolve, ms))} = {}) {
  for (let waitedMs = 0;;) {
    try {
      return await requestWithHostRateLimit({hostClass: "loc-json", url, request: () => requestJson(url, {headers: {accept: "application/json"}}, 75000, 1)});
    } catch (error) {
      if (error?.code !== "provider-rate-deferred") throw error;
      const delay = Math.max(250, Date.parse(error.nextEligibleAt) - Date.now());
      if (waitedMs + delay > LOC_MAX_DEFER_MS) throw error;
      waitedMs += delay;
      await sleep(delay);
    }
  }
}

async function loc(query, {limit, mediaType, nativeQuery}) {
  const segment = mediaType === "video" ? "film-and-videos" : mediaType === "map" ? "maps" : mediaType === "audio" ? "audio" : mediaType === "document" ? "newspapers" : "photos";
  const data = await locJson(asUrl(`https://www.loc.gov/${segment}/`, {q:nativeQuery?.params?.q||query, fo:nativeQuery?.params?.fo||"json", at:"results,pagination", c:Math.min(limit, 25)}));
  const searchItems = (data.results || []).slice(0, Math.min(limit, 25));
  // Item details sequentially (no burst) and only for the first LOC_DETAIL_LIMIT results.
  const resolved = [];
  for (const [index, item] of searchItems.entries()) {
    const itemUrl = item.id || item.url;
    if (index >= LOC_DETAIL_LIMIT || !itemUrl || !/^https?:\/\/www\.loc\.gov\//i.test(itemUrl)) { resolved.push({status: "fulfilled", value: {search: item, detail: item}}); continue; }
    try { resolved.push({status: "fulfilled", value: {search: item, detail: await locJson(asUrl(itemUrl.replace(/^http:/i, "https:"), {fo: "json", at: "item,resources"}))}}); }
    catch (error) { if (/^provider-(?:cooldown|rate-deferred)$/.test(error?.code || "")) throw error; resolved.push({status: "rejected", reason: error}); }
  }
  if (searchItems.length && resolved.every(result => result.status === "rejected")) throw new Error("Library of Congress item-resource resolution failed for every search result");
  const candidates = resolved.flatMap(result => {
    if (result.status !== "fulfilled") return [];
    const item = result.value.search;
    const detail = result.value.detail;
    const allUrls = urlsIn(detail.resources || item.resources || []);
    const locVisual = url =>
      typeof url === "string" &&
      !/word-coordinates-service|alto[_-]?xml|ocr|\.xml(?:\?|&|$)/i.test(url) &&
      /\.(jpe?g|png|tiff?|gif)(?:\?|$)/i.test(url);
    const downloadable = allUrls.find(url => mediaType === "video" ? /\.(mp4|mov|m4v|webm)(\?|$)/i.test(url) : mediaType === "audio" ? /\.(mp3|wav|ogg|m4a|flac)(\?|$)/i.test(url) : mediaType === "document" ? /\.(pdf|jpe?g|png|tiff?|gif)(\?|$)/i.test(url) : /\.(jpe?g|png|tiff?|gif)(\?|$)/i.test(url));
    // LoC newspaper records sometimes put the ALTO word-coordinate endpoint in image_url.
    // It returns JSON/XML and can never be visually reviewed. Choose only real raster resources;
    // if none exists, drop the candidate before ranking rather than emitting an impossible pick.
    const preview = (item.image_url || []).filter(locVisual).slice(-1)[0] || allUrls.find(locVisual);
    if (!preview && !downloadable) return [];
    const rights = [first(detail.rights), first(detail.item?.rights), first(detail.item?.rights_advisory), first(item.rights), first(item.item?.rights)].filter(Boolean).join(" | ");
    return [candidate("loc", query, {
      providerId:item.id || item.url, title:detail.title || item.title, description:first(detail.description) || first(item.description), mediaType,
      previewUrl:preview || downloadable, downloadUrl:downloadable || preview, recordUrl:item.id || item.url,
      creator:first(detail.contributor) || first(detail.item?.contributors) || first(item.contributor), date:first(detail.date) || first(item.date), rawRights:rights,
      rightsStatus:"review-required"
    })];
  });
  return providerResult(candidates,{totalAvailable:data.pagination?.total ?? candidates.length,next:data.pagination?.next || null,responseShape:"search results[] + pagination; per-item resources[]"});
}

async function europeana(query, {limit, mediaType, env, nativeQuery, cursor = null, qualificationProbe = false, requestJson: request = requestJson}) {
  const key = credential(env, "EUROPEANA_API_KEY");
  if (!key) throw new Error("EUROPEANA_API_KEY missing");
  // Europeana's free-text query requires every supplied term. Keep the named subject anchor and
  // leave detailed action/era matching to the candidate relevance score so sparse collections do
  // not turn a valid open-media search into a zero-result query.
  const searchQuery = compactProviderQuery(query, 2) || query;
  const data = await request(asUrl("https://api.europeana.eu/record/v2/search.json", {
    query:nativeQuery?.params?.query || searchQuery, qf:nativeQuery?.params?.qf, rows:Math.min(limit, 100), cursor:cursor || nativeQuery?.params?.cursor || "*", profile:"rich", reusability:"open", media:"true"
  }), {headers:{"X-Api-Key":key,"accept":"application/json"}});
  if (data.success === false) throw new Error(`Europeana API error: ${data.error || "success=false"}`);
  const candidates = (data.items || []).flatMap(item => {
    const shown = first(item.edmIsShownBy);
    const preview = first(item.edmPreview) || shown;
    if (!shown && !preview) return [];
    const type = String(item.type || "IMAGE").toLowerCase();
    const kind = type.includes("video") ? "video" : type.includes("sound") ? "audio" : "image";
    if (mediaType === "video" && kind !== "video") return [];
    if (mediaType === "image" && kind !== "image") return [];
    if (mediaType === "audio" && kind !== "audio") return [];
    const rights = first(item.rights) || "";
    return [candidate("europeana", query, {
      providerId:item.id, title:first(item.title), description:first(item.dcDescription), mediaType:kind,
      previewUrl:preview, downloadUrl:shown || preview, recordUrl:first(item.edmIsShownAt) || `https://www.europeana.eu/item${item.id}`,
      creator:first(item.dcCreator), date:first(item.year), rawRights:rights
    })];
  });
  // Search results carry no file facts; the Record API webResource for edmIsShownBy declares MIME, bytes and size.
  if (qualificationProbe && candidates.length) {
    const top = candidates[0];
    const record = await request(`https://api.europeana.eu/record/v2${top.providerId}.json`, {headers:{"X-Api-Key":key,"accept":"application/json"}});
    const resource = (record?.object?.aggregations || []).flatMap(row => row.webResources || []).find(row => row.about === top.downloadUrl);
    if (resource) top.technicalEvidence = {...top.technicalEvidence, mimeType:resource.ebucoreHasMimeType ?? null, bytes:Number(resource.ebucoreFileByteSize) || null, width:Number(resource.ebucoreWidth) || null, height:Number(resource.ebucoreHeight) || null};
  }
  return providerResult(candidates,{totalAvailable:data.totalResults ?? candidates.length,next:data.nextCursor || null,responseShape:"items[] + totalResults + nextCursor"});
}

async function smithsonian(query, {limit, env, mediaType = "image", nativeQuery, offset = 0, requestJson: request = requestJson}) {
  const key = credential(env, "DATA_GOV_API_KEY");
  if (!key) throw new Error("DATA_GOV_API_KEY missing");
  const data = await request(asUrl("https://api.si.edu/openaccess/api/v1.0/search", {q:nativeQuery?.params?.q||(mediaType === "image" ? `${query} AND online_media_type:"Images"` : query), rows:Math.min(limit, 100), start:offset, api_key:key}));
  const candidates = (data.response?.rows || []).flatMap(row => {
    if (mediaType === "model3d") {
      const model = mapSmithsonianModel3d(row, query);
      return model ? [candidate("smithsonian", query, model)] : [];
    }
    if (mediaType !== "image") return [];
    const content = row.content || {};
    const media = content.descriptiveNonRepeating?.online_media?.media || [];
    // usage is an object ({access:"CC0"}) in current Open Access records; read its access text.
    const usageText = item => typeof item?.usage === "object" && item.usage ? String(item.usage.access || "") : String(item?.usage || "");
    const openMedia = media.find(item => item.content && item.type === "Images" && !/restricted/i.test(`${usageText(item)} ${item.rights || ""}`));
    if (!openMedia) return [];
    const freetext = content.freetext || {};
    const indexed = content.indexedStructured || {};
    const rights = `${usageText(openMedia)} ${openMedia.rights || ""} ${content.descriptiveNonRepeating?.metadata_usage?.access || ""}`.trim();
    const master = (openMedia.resources || []).filter(item => Number(item.width) > 0 && Number(item.height) > 0).sort((a, b) => b.width * b.height - a.width * a.height)[0];
    const isCc0 = /\bcc0\b|creative commons zero/i.test(rights);
    return [candidate("smithsonian", query, {
      providerId:row.id, title:row.title, description:first(freetext.notes)?.content, mediaType:"image",
      previewUrl:openMedia.thumbnail || openMedia.content, downloadUrl:openMedia.content,
      // record_link is an http:// n2t.net ARK; the resolver serves the same ARK over https.
      recordUrl:String(content.descriptiveNonRepeating?.record_link || "").replace(/^http:\/\/n2t\.net\//i, "https://n2t.net/") || `https://www.si.edu/object/${row.url || row.id}`,
      creator:first(freetext.name)?.content, date:first(indexed.date), rawRights:rights,
      license:isCc0 ? "cc0" : "review-required", rightsStatus:isCc0 ? "machine-recognized" : "review-required",
      width:master ? Number(master.width) : null, height:master ? Number(master.height) : null
    })];
  });
  return providerResult(candidates,{totalAvailable:data.response?.rowCount ?? candidates.length,responseShape:"response.rows[] + response.rowCount; model3d filters explicit CC0 glTF/GLB/STL media"});
}

async function internetArchive(query, {limit, mediaType, nativeQuery}) {
  // 2026-07-17: archive.org's advancedsearch.php and metadata endpoints have shown real
  // multi-request latency spikes under repeated querying (observed >20s response times causing
  // AbortError even after 3 retries) -- 40s timeout matches actually-observed behavior, not a
  // guess. Still retried by requestJson's transient-error handling on top of this.
  const IA_TIMEOUT_MS = 40000;
  const search = await requestJson(asUrl("https://archive.org/advancedsearch.php", {
    q:nativeQuery?.params?.q || `(${query})`, "fl[]":["identifier","title","licenseurl","collection","year"], rows:Math.min(limit, 12), output:"json"
  }), {}, IA_TIMEOUT_MS);
  const output = [];
  for (const doc of (search.response?.docs || []).slice(0, 8)) {
    const meta = await requestJson(`https://archive.org/metadata/${encodeURIComponent(doc.identifier)}`, {}, IA_TIMEOUT_MS);
    const files = meta.files || [];
    const selected = files.find(file => mediaType === "video" ? /MPEG4|h\.264|mp4/i.test(`${file.format || ""} ${file.name || ""}`) : ["audio","sfx","ambience","foley"].includes(mediaType) ? /VBR MP3|WAVE|Ogg|FLAC/i.test(`${file.format || ""} ${file.name || ""}`) : mediaType === "document" ? /PDF|JPEG|PNG|TIFF/i.test(`${file.format || ""} ${file.name || ""}`) : /JPEG|PNG|TIFF/i.test(`${file.format || ""} ${file.name || ""}`));
    const thumb = files.find(file => /Thumbnail/i.test(file.format || "") || /__ia_thumb\.jpg$/i.test(file.name || ""));
    if (!selected) continue;
    const collection = Array.isArray(meta.metadata?.collection) ? meta.metadata.collection.join(" ") : meta.metadata?.collection || "";
    const rights = meta.metadata?.licenseurl || doc.licenseurl || collection;
    const normalizedMediaType = ["audio","sfx","ambience","foley"].includes(mediaType) ? "audio" : mediaType;
    output.push(candidate("internet-archive", query, {
      providerId:doc.identifier, title:meta.metadata?.title || doc.title, description:meta.metadata?.description,
      mediaType:normalizedMediaType, previewUrl:thumb ? `https://archive.org/download/${doc.identifier}/${encodeURIComponent(thumb.name)}` : `https://archive.org/services/img/${doc.identifier}`,
      downloadUrl:`https://archive.org/download/${doc.identifier}/${encodeURIComponent(selected.name)}`,
      recordUrl:`https://archive.org/details/${doc.identifier}`, creator:meta.metadata?.creator, date:meta.metadata?.date || doc.year,
      width:selected.width, height:selected.height, duration:selected.length, rawRights:rights,
      license:/prelinger|opensource_movies|publicdomain/i.test(collection) ? "public-domain" : normalizeLicense(rights)
    }));
  }
  return providerResult(output,{totalAvailable:search.response?.numFound ?? output.length,responseShape:"response.docs[] + response.numFound; per-item metadata.files[]"});
}

async function openverse(query, {limit, mediaType, nativeQuery, page = 1, requestJson: request = requestJson}) {
  if (mediaType === "video") return providerResult([],{totalAvailable:0,responseShape:"provider has no video search route"});
  const audio = ["audio","sfx","ambience","foley"].includes(mediaType);
  const route = audio ? "audio" : "images";
  const data = await request(asUrl(`https://api.openverse.org/v1/${route}/`, {q:nativeQuery?.params?.q || query, license:"by,by-sa,cc0,pdm", license_type:nativeQuery?.params?.license_type || "commercial", category:nativeQuery?.params?.category, page_size:Math.min(limit, 20), page}));
  const candidates = (data.results || []).flatMap(item => {
    const downloadUrl = item.url || item.original_url;
    if (!downloadUrl) return [];
    return [candidate("openverse", query, {
      providerId:item.id, title:item.title, mediaType:audio ? "audio" : "image",
      previewUrl:item.thumbnail || downloadUrl, downloadUrl, recordUrl:item.foreign_landing_url,
      creator:item.creator, width:item.width, height:item.height, duration:item.duration,
      rawRights:`${item.license || ""} ${item.license_version || ""}`, attribution:item.attribution
    })];
  });
  return providerResult(candidates,{totalAvailable:data.result_count ?? candidates.length,next:data.next || null,responseShape:"results[] + result_count + next"});
}

async function nara(query, {limit, mediaType, env}) {
  const key = credential(env, "NARA_API_KEY");
  if (!key) throw new Error("NARA_API_KEY missing");
  const material={video:"Moving Images",audio:"Sound Recordings",map:"Maps and Charts",document:"Textual Records",image:"Photographs and other Graphic Materials"}[mediaType];
  const data = await requestJson(asUrl("https://catalog.archives.gov/api/v2/records/search", {q:query, availableOnline:"true", typeOfMaterials:material, limit:Math.min(limit, 100)}), {headers:{"x-api-key":key,"Content-Type":"application/json",accept:"application/json"}});
  const hits = data.body?.hits?.hits || data.hits?.hits || [];
  const candidates = hits.flatMap(hit => {
    const source = hit._source || hit, record = source.record || source;
    const digital = urlsIn(record.digitalObjects || record.objects || []);
    const direct = digital.find(url => mediaType === "video" ? /\.(mp4|mov|webm)(\?|$)/i.test(url) : mediaType === "document" ? /\.(pdf|jpe?g|png|tiff?)(\?|$)/i.test(url) : /\.(jpe?g|png|tiff?)(\?|$)/i.test(url));
    if (!direct) return [];
    return [candidate("nara", query, {
      providerId:record.naId || hit._id, title:record.title, description:record.scopeAndContentNote,
      mediaType, previewUrl:direct, downloadUrl:direct, recordUrl:`https://catalog.archives.gov/id/${record.naId || hit._id}`,
      creator:record.creatingOrganizationName || record.dataControlGroup?.groupName || record.ancestors?.at(-1)?.title,
      date:record.productionDates?.[0]?.logicalDate || record.productionDates?.[0]?.year || record.productionDateArray?.proposableQualifiableDate,
      rawRights:"U.S. National Archives record; rights/restrictions must be verified on item page", rightsStatus:"review-required",
      attribution:"This product uses the National Archives Catalog API but is not endorsed or certified by the National Archives and Records Administration."
    })];
  });
  const total = data.body?.hits?.total?.value ?? data.body?.hits?.total ?? data.hits?.total?.value ?? data.hits?.total ?? candidates.length;
  return providerResult(candidates,{totalAvailable:total,next:total>Math.min(limit,100)?Math.min(limit,100):null,responseShape:"body.hits.hits[]|hits.hits[] + hits.total"});
}

async function dpla(query, {limit, env}) {
  const key = credential(env, "DPLA_API_KEY");
  if (!key) throw new Error("DPLA_API_KEY missing");
  const data = await requestJson(asUrl("https://api.dp.la/v2/items", {q:query, page_size:Math.min(limit, 100), api_key:key}));
  const candidates = (data.docs || []).flatMap(item => {
    const source = item.sourceResource || {};
    const preview = item.object || first(item.hasView)?.object;
    const shown = first(item.hasView)?.isShownBy || preview;
    // Some DPLA-contributing institutions' isShownBy/object fields are a bare relative CGI path
    // (e.g. "/cgi-bin/thumbnail.exe?CISOROOT=...") rather than an absolute URL -- confirmed live,
    // one such candidate silently became a shortlisted primary, then failed materialization at
    // --strips ("library media file missing on disk", since materializeSource treats any non-http
    // string as a local file path) and only surfaced as a review gap hundreds of steps later.
    // Filter it out here instead, before it ever enters the candidate pool.
    if (!shown || !/^https?:\/\//i.test(shown)) return [];
    return [candidate("dpla", query, {
      providerId:item.id, title:first(source.title), description:first(source.description), mediaType:"image",
      previewUrl:(preview && /^https?:\/\//i.test(preview)) ? preview : shown, downloadUrl:shown, recordUrl:item.isShownAt,
      creator:first(source.creator), date:first(source.date)?.displayDate || first(source.date)?.begin,
      rawRights:item.rights || source.rights || "", rightsStatus:"review-required"
    })];
  });
  return providerResult(candidates,{totalAvailable:data.count ?? candidates.length,responseShape:"docs[] + count/start/limit"});
}

async function trove(query,{limit,mediaType,env,nativeQuery}){
  const key=credential(env,"TROVE_API_KEY");if(!key)throw new Error("TROVE_API_KEY missing");
  const category=nativeQuery?.params?.category||((mediaType==="image"||mediaType==="map")?"image":mediaType==="audio"?"music":mediaType==="document"?"diary":"all");
  const data=await requestJson(asUrl("https://api.trove.nla.gov.au/v3/result",{key,category,q:nativeQuery?.params?.q||query,n:Math.min(limit,100,Number(nativeQuery?.params?.n)||100),s:"*",sortBy:nativeQuery?.params?.sortBy||"relevance",reclevel:"full",include:"all",encoding:"json"}));
  if(!Array.isArray(data.category))throw new Error("Trove v3 response is missing category[]");
  const groups=data.category.map(entry=>entry.records||{}),records=groups.flatMap(group=>[...(group.work||[]),...(group.article||[]),...(group.record||[])]),wanted=mediaType==="video"?/\.(?:mp4|mov|webm)(?:\?|$)/i:mediaType==="audio"?/\.(?:mp3|wav|ogg|flac|m4a)(?:\?|$)/i:/\.(?:jpe?g|png|webp|tiff?|pdf)(?:\?|$)/i;
  const candidates=records.flatMap(record=>{const direct=urlsIn(record).find(url=>wanted.test(url));if(!direct)return[];const id=record.id||record.identifier||record.url;return[candidate("trove",query,{providerId:id,title:record.heading||record.title||record.name,description:record.snippet||record.description,mediaType:mediaType==="map"||mediaType==="document"?"image":mediaType,previewUrl:direct,downloadUrl:direct,recordUrl:record.troveUrl||record.url||`https://trove.nla.gov.au/work/${id}`,creator:first(record.contributor)||first(record.creator),date:record.issued||record.date,rawRights:String(record.rights||record.license||"Trove partner record; per-item rights review required"),rightsStatus:"review-required"})]});
  const total=groups.reduce((sum,group)=>sum+Number(group.total||0),0),next=groups.map(group=>group.nextStart).find(Boolean)||null;
  return providerResult(candidates,{totalAvailable:total||records.length,next,responseShape:"category[].records.{work|article|record}[] + total + nextStart"});
}

async function pexels(query, {limit, mediaType, env, item, nativeQuery, page = 1, requestJson: request = requestJson}) {
  const key = credential(env, "PEXELS_API_KEY");
  if (!key) throw new Error("PEXELS_API_KEY missing");
  const video = mediaType === "video";
  const data = await request(asUrl(video ? "https://api.pexels.com/v1/videos/search" : "https://api.pexels.com/v1/search", {
    query:nativeQuery?.params?.query || query,
    page,
    per_page:Math.min(limit, 80),
    orientation:nativeQuery?.params?.orientation || item?.orientation || "landscape",
    size:"medium",
  }), {headers:{authorization:key}});
  const candidates = (video ? data.videos || [] : data.photos || []).flatMap(item => {
    const files = video ? (item.video_files || []).filter(file => file.link && (!file.file_type || /mp4/i.test(file.file_type))) : [];
    const usableFiles = files.filter(file => Number(file.width || 0) >= 1280 && Number(file.height || 0) >= 720);
    const file = (usableFiles.length ? usableFiles : files).sort((a,b) =>
      Math.abs(Number(a.width || 0) - 1920) - Math.abs(Number(b.width || 0) - 1920) ||
      Number(b.height || 0) - Number(a.height || 0)
    )[0];
    const downloadUrl = video ? file?.link : item.src?.large2x || item.src?.original;
    if (!downloadUrl) return [];
    const title = item.alt || recordTitle(item.url, `Pexels ${video ? "video" : "photo"} ${item.id}`);
    return [candidate("pexels", query, {
      providerId:item.id, title, description:item.alt || title, mediaType:video ? "video" : "image",
      previewUrl:video ? item.image : item.src?.large, downloadUrl, recordUrl:item.url,
      creator:item.user?.name || item.photographer, width:file?.width || item.width, height:file?.height || item.height,
      duration:item.duration, rawRights:"Pexels License", license:"pexels-license"
    })];
  });
  // The contract pages by number. Pexels' video next_page is a URL with a doubled /v1/v1 path, and passing any URL on as the
  // cursor failed every page 2 (EP001 P04 2026-10-23: 233 of 519 Pexels requests SCHEMA_MISMATCH "invalid page cursor").
  const nextPage = data.next_page ? Number(new URL(data.next_page).searchParams.get("page")) : null;
  return providerResult(candidates,{totalAvailable:data.total_results ?? candidates.length,next:Number.isSafeInteger(nextPage) && nextPage > 1 ? nextPage : null,responseShape:`${video ? "videos" : "photos"}[] + total_results + next_page`});
}

// Pixabay rejects q values longer than 100 characters.  Authored search evidence remains the
// The provider's documentation publishes a 100-character boundary. Protected queries are never
// shortened to fit; the contract's lower engine cap is checked before this adapter is called.
export function pixabayRequestQuery(query, maxLength = 100) {
  const normalized = String(query || "").replace(/\s+/g, " ").trim();
  if (normalized.length > maxLength) throw new ContractError("CAPABILITY_UNAVAILABLE", "query exceeds the effective character limit", {length:normalized.length,limit:maxLength});
  return normalized;
}

async function pixabay(query, {limit, mediaType, env, nativeQuery, page = 1, requestJson: request = requestJson}) {
  const key = credential(env, "PIXABAY_API_KEY");
  if (!key) throw new Error("PIXABAY_API_KEY missing");
  const video = mediaType === "video";
  const requestedLimit=Math.max(1,Math.floor(Number(limit)||1));
  const pageSize=Math.max(3,Math.min(200,50,requestedLimit));
  const data = await request(asUrl(video ? "https://pixabay.com/api/videos/" : "https://pixabay.com/api/", {
    key,
    q:pixabayRequestQuery(nativeQuery?.params?.q || query),
    page,
    per_page:pageSize,
    safesearch:"true",
    order:"popular",
    min_width:1280,
    min_height:720,
    ...(nativeQuery?.params?.category ? {category:nativeQuery.params.category} : {}),
    ...(video ? {video_type:"film"} : {image_type:"photo",orientation:"horizontal"}),
  }));
  const candidates = (data.hits || []).flatMap(item => {
    const renditions = video ? Object.values(item.videos || {}).filter(file => file?.url) : [];
    const usableRenditions = renditions.filter(file => Number(file.width || 0) >= 1280 && Number(file.height || 0) >= 720 && Number(file.size || 0) <= 140_000_000);
    const file = (usableRenditions.length ? usableRenditions : renditions).sort((a,b) =>
      Math.abs(Number(a.width || 0) - 1920) - Math.abs(Number(b.width || 0) - 1920) ||
      Number(a.size || Number.MAX_SAFE_INTEGER) - Number(b.size || Number.MAX_SAFE_INTEGER)
    )[0];
    const downloadUrl = video ? file?.url : item.largeImageURL;
    if (!downloadUrl) return [];
    return [candidate("pixabay", query, {
      providerId:item.id, title:item.tags || `Pixabay ${item.id}`, mediaType:video ? "video" : "image",
      previewUrl:video ? item.picture_id ? `https://i.vimeocdn.com/video/${item.picture_id}_640x360.jpg` : downloadUrl : item.previewURL,
      downloadUrl, recordUrl:item.pageURL, creator:item.user, width:file?.width || item.imageWidth, height:file?.height || item.imageHeight,
      duration:item.duration, rawRights:"Pixabay Content License", license:"pixabay-content-license"
    })];
  }).slice(0,requestedLimit);
  return providerResult(candidates,{totalAvailable:data.totalHits ?? data.total ?? candidates.length,responseShape:"hits[] + total/totalHits"});
}

async function unsplash(query,{limit,mediaType,env,item,nativeQuery,page=1,requestJson:request=requestJson}){
  if(!["image","stock-photo","contemporary-broll"].includes(mediaType))return providerResult([],{totalAvailable:0,responseShape:"provider route supports still images only"});
  const key=credential(env,"UNSPLASH_ACCESS_KEY");if(!key)throw new Error("UNSPLASH_ACCESS_KEY missing");
  const orientation=nativeQuery?.params?.orientation||item?.orientation||"landscape";
  const data=await request(asUrl("https://api.unsplash.com/search/photos",{query:nativeQuery?.params?.query||query,page,per_page:Math.min(limit,30),order_by:"relevant",content_filter:"high",orientation}),{headers:{authorization:`Client-ID ${key}`,accept:"application/json","accept-version":"v1"}});
  if(!Array.isArray(data.results))throw new Error("Unsplash response is missing results[]");
  const candidates=data.results.flatMap(photo=>{const source=photo.urls?.raw||photo.urls?.full||photo.urls?.regular;const downloadUrl=resizedUnsplashUrl(source);if(!downloadUrl||!photo.links?.download_location)return[];const creator=photo.user?.name||photo.user?.username||"Unknown photographer";return[candidate("unsplash",query,{providerId:photo.id,title:photo.description||photo.alt_description||`Unsplash photo ${photo.id}`,description:photo.alt_description||photo.description,mediaType:"image",previewUrl:photo.urls?.small||photo.urls?.regular||downloadUrl,downloadUrl,downloadLocation:photo.links.download_location,recordUrl:photo.links?.html||`https://unsplash.com/photos/${photo.id}`,creator,width:photo.width,height:photo.height,date:photo.created_at,rawRights:"Unsplash License",license:"unsplash-license",rightsStatus:"machine-recognized",attribution:`Photo by ${creator} on Unsplash`})]});
  return providerResult(candidates,{totalAvailable:data.total??candidates.length,next:data.total_pages>1?2:null,responseShape:"results[] + total + total_pages"});
}

function freesoundRange(name, value) {
  if (value == null) return "";
  const pair = Array.isArray(value) ? value : [value.min, value.max];
  if (pair.length !== 2) throw new Error(`Freesound ${name} filter must be a [min,max] pair`);
  const low = pair[0] == null ? "*" : Number(pair[0]), high = pair[1] == null ? "*" : Number(pair[1]);
  if ((low !== "*" && !Number.isFinite(low)) || (high !== "*" && !Number.isFinite(high)) || (low !== "*" && high !== "*" && low > high) || (low === "*" && high === "*")) throw new Error(`Freesound ${name} range is invalid`);
  return `${name}:[${low} TO ${high}]`;
}

export function buildFreesoundSearchParams({query = "", limit = 10, acousticFilters = {}, nativeQuery = null, similarTo = null, similaritySpace = ""} = {}) {
  const filters = [
    freesoundRange("duration", acousticFilters.duration),
    freesoundRange("brightness", acousticFilters.brightness),
    freesoundRange("pitch", acousticFilters.pitch),
    freesoundRange("bpm", acousticFilters.bpm),
  ].filter(Boolean);
  const fields = "id,name,description,url,license,username,duration,previews,images,tags,bpm,brightness,pitch";
  const params = {page_size: Math.min(limit, 150), fields};
  if (filters.length) params.filter = filters.join(" ");
  if (nativeQuery?.params?.filter) params.filter = [params.filter, nativeQuery.params.filter].filter(Boolean).join(" ");
  if (similarTo != null && similarTo !== "") {
    const id = String(similarTo);
    if (!/^\d+$/.test(id)) throw new Error("Freesound similar-sound target must be a numeric sound ID");
    if (similaritySpace) params.similarity_space = String(similaritySpace);
    return {url: asUrl(`https://freesound.org/apiv2/sounds/${id}/similar/`, params), fields, filters};
  }
  params.query = query;
  return {url: asUrl("https://freesound.org/apiv2/search/", params), fields, filters};
}

// W461: the production adapter has no network branch, including qualification calls.
export async function freesound(query, {limit = 10, mediaType = "sfx", root = process.cwd()} = {}) {
  if (!["audio", "sfx", "ambience", "foley"].includes(mediaType)) return providerResult([]);
  const manifest = path.join(root, "production", "OWNED_SFX_LIBRARY.json");
  if (!fs.existsSync(manifest)) throw new ContractError("CAPABILITY_UNAVAILABLE", "Local Freesound SFX library is absent", {providerId: "freesound"});
  const library = JSON.parse(fs.readFileSync(manifest, "utf8"));
  if (!Array.isArray(library.cues)) throw new Error("Malformed SFX library");
  if (library.status === "empty-bootstrap-kit") throw new ContractError("CAPABILITY_UNAVAILABLE", "Local Freesound SFX library has not been filled", {providerId: "freesound"});
  const reviewed = new Set(library.review?.reviewedCueNames || []);
  const rows = library.cues.filter(row => row.provider === "freesound" && row.status === "approved" && reviewed.has(row.name));
  const terms = String(query).toLowerCase().split(/\W+/).filter(Boolean);
  const candidates = rows.flatMap(row => {
    if (normalizeArchivalRights("freesound", row.licenseUri).license !== "cc0" || !row.uploader || !row.freesoundId || !/^[a-f0-9]{64}$/.test(row.sha256 || "")) throw new Error("Invalid Freesound provenance");
    const file = path.resolve(root, row.file || "");
    if (!file.startsWith(path.resolve(root) + path.sep)) throw new Error("SFX library path escapes project");
    let cursor = path.resolve(root);
    for (const part of path.relative(cursor, file).split(path.sep)) {
      cursor = path.join(cursor, part);
      if (fs.lstatSync(cursor).isSymbolicLink()) throw new Error("SFX library symlink refused");
    }
    if (crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") !== row.sha256) throw new Error("SFX library hash mismatch");
    const searchable = [row.name, row.kind, row.description, ...(row.tags || [])].join(" ").toLowerCase();
    if (terms.length && !terms.some(term => searchable.includes(term))) return [];
    const url = pathToFileURL(file).href;
    return [candidate("freesound", query, {providerId: row.freesoundId, title: row.name, description: row.description,
      mediaType: "audio", previewUrl: url, downloadUrl: url, recordUrl: row.sourceUrl, creator: row.uploader,
      duration: row.durationSeconds, rawRights: row.licenseUri, license: "cc0", attribution: row.attribution,
      providerMetadata: {license: row.licenseUri, uploader: row.uploader, sha256: row.sha256, acquisition: "local-library"}})];
  }).slice(0, limit);
  return providerResult(candidates, {responseShape: "local CC0 SFX library; hash-verified provenance"});
}

const requestJsonDefault = requestJson;

function collectNasaSvsAssets(value, output = []) {
  if (typeof value === "string") { if (/^https?:\/\//i.test(value)) output.push(value); return output; }
  if (Array.isArray(value)) { for (const item of value) collectNasaSvsAssets(item, output); return output; }
  if (value && typeof value === "object") for (const item of Object.values(value)) collectNasaSvsAssets(item, output);
  return output;
}

function collectNasaSvsMedia(value, output = []) {
  if (Array.isArray(value)) { for (const item of value) collectNasaSvsMedia(item, output); return output; }
  if (!value || typeof value !== "object") return output;
  const url = value.url || value.href;
  if (typeof url === "string" && /^https?:\/\//i.test(url) && /\.(?:jpe?g|png|tiff?|exr|mp4|mov|webm)(?:[?#]|$)/i.test(url)) {
    output.push({url, filename:value.filename || url.split("/").at(-1), width:Number(value.width)||null, height:Number(value.height)||null, mediaType:value.media_type || value.mediaType || null, title:value.title || null});
  }
  for (const item of Object.values(value)) collectNasaSvsMedia(item, output);
  return output;
}

function nasaSvsCredits(value) {
  const parts = [];
  const visit = (item, role = "") => {
    if (typeof item === "string") { if (item.trim()) parts.push(role ? `${role}: ${item.trim()}` : item.trim()); return; }
    if (Array.isArray(item)) { for (const row of item) visit(row, role); return; }
    if (!item || typeof item !== "object") return;
    const currentRole = item.role || role;
    if (item.name) parts.push(`${currentRole ? `${currentRole}: ` : ""}${item.name}${item.employer ? ` (${item.employer})` : ""}`);
    else for (const [key, nested] of Object.entries(item)) if (key !== "role" && key !== "employer") visit(nested, currentRole || key);
  };
  visit(value);
  return [...new Set(parts)].join("; ");
}

function nasaSvsFrameSequences(detail, explicit) {
  if (Array.isArray(explicit) && explicit.length) return explicit.slice(0, 30);
  const root = detail.metadata || detail;
  const sequences = [];
  for (const group of root.media_groups || detail.media_groups || []) {
    const descriptor = [group.title, group.widget, group.caption, group.description].filter(Boolean).join(" ");
    const media = collectNasaSvsMedia(group.items || group.media || []);
    const frames = media.filter(item => /\/frames\//i.test(item.url));
    if (!frames.length && !/frame|sequence/i.test(descriptor)) continue;
    sequences.push({title:group.title || descriptor || "NASA SVS frame sequence", widget:group.widget || null, count:frames.length, frameExamples:frames.slice(0, 12).map(({url,filename,width,height})=>({url,filename,width,height}))});
  }
  return sequences.slice(0, 30);
}

function nasaSvsResolution(detail, assets) {
  const text = JSON.stringify(detail).match(/(?:\b(?:uhd|4k|1080p|720p|high[- ]?res|resolution)[^\"]{0,80})/i)?.[0] || "";
  const file = assets.find(url => /(?:uhd|4k|1080p|720p|hires|high[-_]?res)/i.test(url));
  return text || file?.match(/(?:uhd|4k|1080p|720p|hires|high[-_]?res)/i)?.[0] || "metadata-only";
}

async function nasaSvs(query, {limit, mediaType, nativeQuery, offset = 0, requestJson = requestJsonDefault}) {
  if (!["image", "video"].includes(mediaType)) return providerResult([],{totalAvailable:0,responseShape:"NASA SVS route supports image/video evidence only"});
  const searchUrl = asUrl("https://svs.gsfc.nasa.gov/api/search/", {search:nativeQuery?.params?.search||query,limit:Math.min(Number(limit)||10,50,Number(nativeQuery?.params?.limit)||50),offset:Number(offset)||Number(nativeQuery?.params?.offset)||0});
  const listing = await requestJson(searchUrl,{headers:{accept:"application/json"}});
  const items = Array.isArray(listing.results) ? listing.results.slice(0,Math.min(Number(limit)||10,50)) : [];
  const details = await Promise.all(items.map(async item => {
    const id = String(item.id || item.url || "").replace(/\/$/, "").split("/").at(-1);
    const detailUrl = /^https:\/\//i.test(item.url || "") && /\/api\//.test(item.url) ? item.url : `https://svs.gsfc.nasa.gov/api/${encodeURIComponent(id)}/`;
    return {item, detail:await requestJson(detailUrl,{headers:{accept:"application/json"}}), detailUrl};
  }));
  const candidates = details.flatMap(({item,detail,detailUrl}) => {
    const assets = collectNasaSvsAssets(detail);
    const mediaAssets = collectNasaSvsMedia(detail);
    const mediaMatches = mediaAssets.filter(asset => mediaType === "video" ? /\.(?:mp4|mov|webm)(?:[?#]|$)/i.test(asset.url) : /\.(?:jpe?g|png|tiff?)(?:[?#]|$)/i.test(asset.url));
    const selectedAsset = mediaMatches.find(asset => /(?:4k|uhd|1080p|hires|high[-_ ]?res)/i.test(`${asset.url} ${asset.filename}`)) || mediaMatches[0];
    const downloadUrl = selectedAsset?.url || assets.find(url => mediaType === "video" ? /\.(?:mp4|mov|webm)(?:[?#]|$)/i.test(url) : /\.(?:jpe?g|png|tiff?)(?:[?#]|$)/i.test(url));
    if (!downloadUrl) return [];
    const metadata = detail.metadata || detail;
    const id = String(metadata.id || item.id || item.url || "");
    const credits = nasaSvsCredits(metadata.credit || metadata.credits || metadata.credit_line || metadata.creator) || "NASA SVS; item credit not reported";
    const frameSequences = nasaSvsFrameSequences(detail, metadata.frame_sets || metadata.frame_sequences || metadata.frameSequences || metadata.frames || detail.frame_sets || detail.frame_sequences || detail.frames || []);
    const availableResolutions = [...new Set(assets.map(url => url.match(/(?:uhd|4k|1080p|720p|480p|hires)/i)?.[0]).filter(Boolean))];
    const assetResolutions = mediaMatches.filter(asset=>asset.width||asset.height).map(({url,width,height,filename})=>({url,width,height,filename})).slice(0,30);
    return [candidate("nasa-svs",query,{providerId:id,title:metadata.title||item.title,description:metadata.description||item.description||"",mediaType,previewUrl:assets.find(url=>/thumb|preview|still/i.test(url))||downloadUrl,downloadUrl,recordUrl:`https://svs.gsfc.nasa.gov/${encodeURIComponent(id)}/`,creator:credits,date:metadata.release_date||item.release_date||metadata.date||"",duration:metadata.duration,width:selectedAsset?.width||metadata.width,height:selectedAsset?.height||metadata.height,rawRights:`NASA SVS public-domain policy; item credit: ${credits}; third-party rights require review`,rightsStatus:"review-required",attribution:credits,providerMetadata:{releaseDate:metadata.release_date||item.release_date||null,publicationDate:metadata.publication_date||metadata.date||null,credit:credits,resolution:nasaSvsResolution(detail,assets),availableResolutions,assetResolutions,frameSequences,assetCount:assets.length,apiDetailUrl:detailUrl}})];
  });
  return providerResult(candidates,{totalAvailable:Number(listing.count||listing.total||items.length),next:listing.next||null,responseShape:"NASA SVS search results[] followed by per-item API detail; credits, release dates, media resolutions and frame-sequence metadata"});
}

async function usgs3dep(query,{terrainOperation="profile",path=[],bbox=null,resolutionM=10,pointsPerSegment=100,demResolution="1/3 arc-second",requestJson=requestJsonDefault}={}) {
  const result=terrainOperation==="dem-tiles"
    ? await searchUsgs3depDemTiles({bbox,resolution:demResolution,limit:25,requestJson})
    : await fetchUsgs3depProfile(path,{resolutionM,pointsPerSegment,requestJson});
  const geodataArtifact=terrainOperation==="profile"?{...result,rightsEvidence:{policyUrl:"https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits",statement:"USGS NLDI/3DEP service provenance; consult the USGS copyrights and credits policy. This qualification does not clear any individual product for publication.",status:"review-required"}}:result;
  return providerResult([], {totalAvailable:result.samples?.length??result.products?.length??0,responseShape:result.responseShape,geodataArtifacts:[geodataArtifact]});
}

async function nasa(query, {limit, mediaType, nativeQuery, page = 1, requestJson: request = requestJson, qualificationProbe = false, requestHeaders = null} = {}) {
  if (!["image", "video"].includes(mediaType)) return providerResult([], {totalAvailable: 0, responseShape: "provider route supports image/video only"});
  const search = await request(asUrl("https://images-api.nasa.gov/search", {
    // NASA's catalog returns relevant subject records for concise keywords, but most S12
    // narrative-derived six-word strings overconstrain its keyword search to zero results.
    q: nativeQuery?.params?.q || compactProviderQuery(query, 2) || query,
    media_type: nativeQuery?.params?.media_type || mediaType,
    year_start: nativeQuery?.params?.year_start,
    year_end: nativeQuery?.params?.year_end,
    page_size: Math.min(limit, 100),
    page,
  }));
  const items = (search.collection?.items || []).slice(0, Math.min(limit, 30));
  const resolved = await Promise.allSettled(items.map(async item => ({item, assets: await request(item.href)})));
  if (items.length && resolved.every(row => row.status === "rejected")) throw new Error("NASA asset-manifest resolution failed for every result");
  const candidates = (await Promise.all(resolved.flatMap(row => {
    if (row.status !== "fulfilled") return [];
    return [(async () => {
    const {item, assets} = row.value;
    const data = item.data?.[0] || {};
    const links = item.links || [];
    // images.nasa.gov's asset endpoint currently returns a top-level URL array. Keep accepting
    // the older wrapped form so a cached or partner response cannot silently lose its files.
    const assetRows = Array.isArray(assets) ? assets : assets?.collection?.items || [];
    const urls = assetRows.map(asset => typeof asset === "string" ? asset : asset?.href).filter(Boolean);
    const extensionPattern = mediaType === "video"
      ? /\.(?:mp4|mov|webm)(?:[?#].*)?$/i
      : /\.(?:jpe?g|png|tiff?)(?:[?#].*)?$/i;
    // Asset manifests commonly list thumbnail.jpg before large/original derivatives. Select a
    // full-size derivative when present and never promote a thumbnail to the downloadable source.
    const downloadUrl = urls
      .filter(url => extensionPattern.test(url) && !/(?:^|[/_.~-])(?:thumb|thumbnail)(?:[/_.~-]|\.)/i.test(new URL(url).pathname))
      .sort((left, right) => {
        const rank = value => {
          const file = new URL(value).pathname.split("/").pop().toLowerCase();
          if (/(?:~|[_-])orig(?:inal)?\./.test(file) || /^orig(?:inal)?\./.test(file)) return 4;
          if (/(?:~|[_-])large\./.test(file) || /^large\./.test(file)) return 3;
          if (/(?:~|[_-])medium\./.test(file) || /^medium\./.test(file)) return 2;
          return 1;
        };
        return rank(right) - rank(left);
      })[0];
    if (!downloadUrl) return null;
    const headerUrl = new URL(downloadUrl);
    if (headerUrl.protocol === "http:" && headerUrl.hostname === "images-assets.nasa.gov") headerUrl.protocol = "https:";
    const headers = qualificationProbe && typeof requestHeaders === "function" && !item.data?.[0]?.width && !item.data?.[0]?.height
      ? await requestHeaders(headerUrl.toString(), {accept: mediaType === "video" ? "video/*" : "image/*"}) : null;
    return candidate("nasa", query, {
      providerId: data.nasa_id || item.href,
      title: data.title,
      description: data.description || data.description_508,
      mediaType,
      previewUrl: links.find(x => x.render === "image")?.href || downloadUrl,
      downloadUrl,
      recordUrl: `https://images.nasa.gov/details/${encodeURIComponent(data.nasa_id || "")}`,
      creator: data.photographer || data.center || "NASA",
      date: data.date_created,
      rawRights: "NASA media usage guidelines; item credits and third-party restrictions require review",
      rightsStatus: "review-required",
      ...(headers ? {mime:headers.contentType,bytes:headers.contentLength} : {}),
    });
    })()];
  }))).filter(Boolean);
  return providerResult(candidates, {
    totalAvailable: search.collection?.metadata?.total_hits ?? candidates.length,
    responseShape: "collection.items[] then per-item top-level asset URL[] or legacy collection.items[].href",
  });
}

async function nasa3d(query,{limit,mediaType,nativeQuery,qualificationProbe=false,requestJson:request=requestJson}) {
  if (mediaType !== "model3d") return providerResult([],{totalAvailable:0,responseShape:"NASA 3D Resources route supports model3d only"});
  const result = await searchNASA3D(nativeQuery?.params?.localIndexQuery||query, {limit,qualificationProbe,requestJsonImpl:request});
  const candidates = result.candidates.map(row => candidate("nasa-3d", query, row));
  return providerResult(candidates, {totalAvailable: result.totalAvailable, next: result.next, responseShape: result.responseShape});
}

async function polyhaven(query,{limit,mediaType,nativeQuery,qualificationProbe=false,requestJson:request=requestJson}={}) {
  if (mediaType !== "model3d") return providerResult([],{totalAvailable:0,responseShape:"Poly Haven route supports model3d only"});
  const result = await searchPolyHaven(nativeQuery?.params?.q||query, {limit,requestJsonImpl:request,qualificationProbe});
  const candidates = result.candidates.map(row => candidate("polyhaven", query, row));
  return providerResult(candidates, {totalAvailable: result.totalAvailable, next: result.next, responseShape: result.responseShape});
}

async function sketchfab(query,{limit,mediaType,item,env=null,qualificationProbe=false,requestJson:request=requestJson,root=process.cwd(),probeQueries,licenseFilters,queryVariant,queryContract,fetchArchiveImpl}={}) {
  if (mediaType !== "model3d") return providerResult([],{totalAvailable:0,responseShape:"Sketchfab route supports model3d only"});
  const sourceFilters=getSourceQueryContract("sketchfab").filters;
  if (queryContract?.operation!=="downloadable-cc-model-search"||queryContract?.endpoint!=="https://api.sketchfab.com/v3/search"||sourceFilters?.downloadable!==true||sourceFilters?.mediaType!=="model3d"||JSON.stringify(sourceFilters?.license)!==JSON.stringify(["cc0","by","by-sa"]))
    throw new ContractError("SCHEMA_MISMATCH","Sketchfab source-query contract does not bind its downloadable CC filter policy",{providerId:"sketchfab"});
  const declaredFilters=Object.fromEntries((queryVariant?.filters||[]).map(row=>{let value=row.value;try{value=JSON.parse(value);}catch{}return[row.name,value];}));
  const expectedFilters={mediaType:"model3d",downloadable:true,license:["cc0","by","by-sa"],maxFaceCount:2_000_000,maxArchiveSize:SKETCHFAB_MAX_ARCHIVE_BYTES};
  if(Object.entries(expectedFilters).some(([name,value])=>JSON.stringify(declaredFilters[name])!==JSON.stringify(value)))
    throw new ContractError("SCHEMA_MISMATCH","Sketchfab query variant is missing its required bounded CC model filters",{providerId:"sketchfab"});
  const filters=licenseFilters||declaredFilters.license;
  const result=await searchSketchfabModels(query,{root,env:env||loadEnv(root),requestJson:request,requirement:item,limit,qualificationProbe,probeQueries,licenseFilters:filters});
  const candidates=result.candidates.map(row=>{
    const mapped=candidate("sketchfab",query,{
      providerId:row.providerItemId,title:row.title,description:row.description,mediaType:"model3d",assetType:"model",
      sourceUrl:row.modelUrl,downloadUrl:row.downloadEndpoint,recordUrl:row.modelUrl,previewUrl:row.previewUrl,
      creator:row.author,license:row.license,rawRights:row.rawRights,rightsStatus:"KNOWN",attribution:row.requiredAttribution,
      rights:{status:"KNOWN",license:row.license,statement:row.rights.statement,attribution:row.requiredAttribution,uri:row.modelUrl},
      rightsUri:row.modelUrl,sizeBytes:row.archiveSizeBytes,bytes:row.archiveSizeBytes,polygonCount:row.faceCount,
      hints:{faceCount:row.faceCount,vertexCount:row.vertexCount,likes:row.likeCount},
      providerMetadata:{...row.providerMetadata,previewFrames:row.previewFrames},
    });
    mapped.directUrl=row.downloadEndpoint;
    mapped.sourceUrl=row.modelUrl;
    mapped.recordUrl=row.modelUrl;
    mapped.modelUrl=row.modelUrl;
    mapped.downloadEndpoint=row.downloadEndpoint;
    mapped.sourceLicense=row.sourceLicense;
    mapped.licenseLabel=row.licenseLabel;
    mapped.requiredAttribution=row.requiredAttribution;
    mapped.previewFrames=row.previewFrames;
    mapped.previewMetadata=row.previewMetadata;
    mapped.author=row.author;
    mapped.tags=row.tags;
    mapped.faceCount=row.faceCount;
    mapped.vertexCount=row.vertexCount;
    mapped.archiveSizeBytes=row.archiveSizeBytes;
    mapped.technicalEvidence={...mapped.technicalEvidence,faceCount:row.faceCount,vertexCount:row.vertexCount,archiveSizeBytes:row.archiveSizeBytes};
    return mapped;
  });
  let downloadProof=null;
  if(qualificationProbe){
    if(typeof fetchArchiveImpl!=="function")throw new ContractError("CAPABILITY_UNAVAILABLE","Sketchfab qualification requires an explicit bounded archive-fetch seam",{providerId:"sketchfab"});
    const accepted=result.candidates[0];
    if(!accepted)throw Object.assign(new Error("Sketchfab qualification returned no downloadable CC model"),{code:"NO_COVERAGE"});
    const probeRoot=fs.mkdtempSync(path.join(root,"build","tmp","w756-sketchfab-probe-"));
    try{
      downloadProof=await downloadSketchfabModel({candidate:{...accepted,provider:"sketchfab",providerId:"sketchfab"},root,destinationDir:path.relative(root,path.join(probeRoot,"model")),env:env||loadEnv(root),requestJson:request,fetchArchiveImpl,maxBytes:SKETCHFAB_PROBE_MAX_BYTES});
    }finally{fs.rmSync(probeRoot,{recursive:true,force:true});}
    const mapped=candidates.find(row=>row.providerAssetId===accepted.providerItemId||row.providerId===accepted.providerItemId);
    if(!mapped)throw new ContractError("PROVIDER_SHAPE_ERROR","Sketchfab qualification model disappeared before proof was attached",{providerId:"sketchfab"});
    mapped.downloadProof={archiveBytes:downloadProof.archiveSizeBytes,modelFormat:downloadProof.modelFormat,modelSha256:downloadProof.modelSha256,extractedFiles:downloadProof.extractedFiles.length};
  }
  return {...providerResult(candidates,{totalAvailable:result.totalAvailable,responseShape:downloadProof?`${result.responseShape}; bounded glTF archive fetched and validated as glTF 2.0` : result.responseShape}),diagnostics:{rejectedCandidates:result.rejected,queries:result.queries,licenseFilters:result.licenseFilters},...(downloadProof?{downloadProof:{modelFormat:downloadProof.modelFormat,archiveBytes:downloadProof.archiveSizeBytes,modelSha256:downloadProof.modelSha256,extractedFiles:downloadProof.extractedFiles.length}}:{})};
}

async function logoDev(query,{limit,mediaType,env,nativeQuery,qualificationProbe=false,requestJson:requestJsonImpl=requestJson}){
  if(!["image","brand-logo","brand-assets"].includes(mediaType))return providerResult([],{totalAvailable:0,responseShape:"provider route supports brand images only"});
  const secret=credential(env,"LOGODEV_SECRET_KEY"),publicKey=credential(env,"LOGODEV_PUBLIC_KEY");
  if(!secret||!publicKey)throw new Error("LOGODEV_SECRET_KEY and LOGODEV_PUBLIC_KEY are required");
  const data=await requestJsonImpl(asUrl("https://api.logo.dev/search",{q:nativeQuery?.params?.q||query}),{headers:{authorization:`Bearer ${secret}`,accept:"application/json"}});
  const records=Array.isArray(data)?data:Array.isArray(data?.results)?data.results:Array.isArray(data?.data)?data.data:null;
  if(!records)throw Object.assign(new Error("Logo.dev Brand Search response lacks the documented result array"),{code:"PROVIDER_SHAPE_ERROR"});
  const eligible=qualificationProbe?records.filter(item=>String(item.name||"").trim().toLowerCase()==String(query).trim().toLowerCase()||String(item.domain||"").trim().toLowerCase()==`${String(query).trim().toLowerCase()}.com`).slice(0,1):records.slice(0,Math.min(limit,30));
   const candidates=await Promise.all(eligible.flatMap(item=>{const domain=String(item.domain||"").trim().toLowerCase();if(!domain)return[];const imageUrl=asUrl(`https://img.logo.dev/${domain}`,{token:publicKey,size:800,format:"png",fallback:"404"});return[(async()=>{let technicalEvidence={};if(qualificationProbe){/* img.logo.dev answers HEAD with 404; verify the image with a bounded GET. */const response=await httpRequest(imageUrl,{method:"GET",headers:{accept:"image/*"}});const mimeType=response.headers.get("content-type")||"";if(!/^image\//i.test(mimeType)){await response.body?.cancel();throw Object.assign(new Error("Logo.dev image service did not return an image"),{code:"PROVIDER_SHAPE_ERROR"});}technicalEvidence={mimeType,bytes:(await response.arrayBuffer()).byteLength||null};}return candidate("logo-dev",query,{providerId:domain,title:item.name||domain,description:`Official-domain brand asset candidate for ${domain}`,mediaType:"image",previewUrl:imageUrl,downloadUrl:imageUrl,recordUrl:`https://${domain}`,creator:item.name||domain,...technicalEvidence,rawRights:"Logo.dev brand-search and image-service terms; exact identity and editorial use require review",license:"logo-dev-brand-asset",rightsStatus:"review-required",attribution:`Brand asset for ${item.name||domain} via Logo.dev`});})()];}));
  return providerResult(candidates,{totalAvailable:records.length,responseShape:"Brand Search result array (top-level array, results[], or data[])"});
}

async function brandfetch(query,{mediaType,env,item,nativeQuery,qualificationProbe=false,requestJson:request=requestJson}){
  if(!["image","brand-logo","brand-assets"].includes(mediaType))return providerResult([],{totalAvailable:0,responseShape:"provider route supports brand images only"});
  const clientId=credential(env,"BRANDFETCH_CLIENT_ID");if(!clientId)throw Object.assign(new Error("BRANDFETCH_CLIENT_ID missing"),{code:"AUTH_UNAVAILABLE"});
  const domain=String(item?.domain||item?.brandDomain||nativeQuery?.params?.domain||query||"").trim().toLowerCase().replace(/^https?:\/\//,"").replace(/\/.*$/,"");
  if(!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain))throw new Error("brand-domain lookup requires an exact canonical hostname; fuzzy identifiers are not silently guessed");
  const searchUrl=`https://api.brandfetch.io/v2/search/${encodeURIComponent(domain)}?c=${encodeURIComponent(clientId)}`;
  const raw=await request(searchUrl,{headers:{accept:"application/json"}});
  const records=Array.isArray(raw)?raw:Array.isArray(raw?.results)?raw.results:Array.isArray(raw?.data)?raw.data:null;
  if(!records)throw Object.assign(new Error("Brandfetch Brand Search response lacks the documented result array"),{code:"PROVIDER_SHAPE_ERROR"});
  const exact=records.find(row=>String(row.domain||row.url||"").toLowerCase().replace(/^https?:\/\//,"").replace(/\/$/,"")===domain);
  if(!exact)return providerResult([],{totalAvailable:records.length,responseShape:"Brand Search result array; no exact returned domain"});
  const cdn=`https://cdn.brandfetch.io/domain/${encodeURIComponent(domain)}?c=${encodeURIComponent(clientId)}`;
  let head={};
  // Logo CDN: HEAD answers 404 and requests without a User-Agent are redirected to the hotlinking guidelines, so verify with a bounded GET.
  if(qualificationProbe){const response=await httpRequest(cdn,{method:"GET",headers:{accept:"image/*","user-agent":credential(env,"DOCUMENTARY_USER_AGENT")||"TQP-hyper-media-pipeline/1.0 (automated media sourcing)"}});const contentType=response.headers.get("content-type")||"";if(!/^image\//i.test(contentType)){await response.body?.cancel();throw Object.assign(new Error("Brandfetch Logo CDN did not return an image"),{code:"PROVIDER_SHAPE_ERROR"});}const bytes=(await response.arrayBuffer()).byteLength;head={contentType,contentLength:bytes||null};}
  // The documented Logo API link is the asset we verify and return.
  const imageUrl=cdn;
  const row=candidate("brandfetch",query,{providerId:String(exact.brandId||exact.id||domain),title:String(exact.name||domain),description:String(exact.description||""),mediaType:"image",previewUrl:imageUrl,downloadUrl:imageUrl,recordUrl:`https://${domain}`,creator:String(exact.name||domain),mimeType:head.contentType??null,bytes:head.contentLength??null,rawRights:"Brandfetch Brand Search/Logo API terms; exact brand identity and editorial use require review",license:"brandfetch-brand-asset",rightsStatus:"review-required",attribution:`Brand asset for ${exact.name||domain} via Brandfetch`});
  return providerResult([row],{totalAvailable:records.length,responseShape:"Brand Search result array exact domain; Logo API metadata from bounded HEAD"});
}

async function klipy(query,{limit,mediaType,env,nativeQuery,requestJson:request=requestJson}){
  if(!["image","gif","sticker"].includes(mediaType))return providerResult([],{totalAvailable:0,responseShape:"provider route supports GIF/sticker images only"});
  const key=credential(env,"KLIPY_API_KEY");if(!key)throw new Error("KLIPY_API_KEY missing");
  const params = nativeQuery?.params || {};
  const data=await request(asUrl("https://api.klipy.com/v2/search",{
    q:params.q||query,
    client_key:key,
    limit:Math.min(limit,50),
    contentfilter:"high",
  }));
  const results=Array.isArray(data.results)?data.results:Array.isArray(data.data)?data.data:[];
  if(!results.length && !Array.isArray(data.results) && !Array.isArray(data.data)) throw Object.assign(new Error("KLIPY response is missing results[]"),{code:"PROVIDER_SHAPE_ERROR"});
  const candidates=results.flatMap(item=>{const media=item.media_formats||item.file||{};const format=media.gif?.url?media.gif:media.webp?.url?media.webp:item.url?item:null;const url=format?.url||format?.src;if(!url)return[];return[candidate("klipy",query,{providerId:item.id||item.slug,title:item.title||`KLIPY ${item.id||item.slug}`,description:item.title,mediaType:"image",previewUrl:url,downloadUrl:url,recordUrl:item.url||`https://klipy.com`,creator:item.user?.display_name||item.user?.username||"KLIPY contributor",width:format.width,height:format.height,rawRights:"KLIPY content API terms and required attribution",license:"klipy-content-license",rightsStatus:"review-required",attribution:"Powered by KLIPY"})]});
  return providerResult(candidates,{totalAvailable:Number(data.total||data.count)||candidates.length,next:data.next||data.next_page||null,responseShape:"results[] + next; KLIPY v2 search response"});
}

// yt-dlp is a pip package, not always on PATH as a standalone binary (confirmed on this
// machine: available only via `python -m yt_dlp`). Same fallback resolution study_competitor.mjs
// already uses.
let resolvedYtDlp = null;
function resolveYtDlp({qualificationOnly = false} = {}) {
  if (resolvedYtDlp) return resolvedYtDlp;
  if(process.env.YT_DLP_PATH&&fs.existsSync(process.env.YT_DLP_PATH))return resolvedYtDlp={cmd:process.env.YT_DLP_PATH,pre:[]};
  const bare = spawnSync("yt-dlp", ["--version"], {shell:false, windowsHide:true, encoding:"utf8"});
  resolvedYtDlp = bare.status === 0 ? {cmd:"yt-dlp", pre:[]} : {cmd:process.env.YT_DLP_PYTHON||"python", pre:["-m", "yt_dlp"]};
  return resolvedYtDlp;
}

export const YOUTUBE_QUALIFICATION_FIELDS="%(.{id,webpage_url,title,license,duration,uploader,uploader_id,channel,channel_id,thumbnail,width,height,vcodec,ext})j";
export function youtubeQualificationArguments(query){return ["--ignore-config","--no-cache-dir","--skip-download","--no-playlist","--playlist-end","1","--print",YOUTUBE_QUALIFICATION_FIELDS,"--no-warnings","--socket-timeout","10","--retries","0","--extractor-retries","0",`ytsearch1:${query}`];}

/** Resolve the retained YouTube adapter's executable and argument prefix for transfer callers. */
export function resolveProjectYoutubeExecutable({qualificationOnly = false} = {}) {
  const resolved = resolveYtDlp({qualificationOnly});
  return {command: resolved.cmd, argsPrefix: [...resolved.pre]};
}

function ytDlpJson(args, {timeoutMs = 90_000, maxOutputBytes = 64e6, qualificationOnly = false} = {}) {
  const {cmd, pre} = resolveYtDlp({qualificationOnly});
  return new Promise((resolve, reject) => {
    const invocation = qualificationOnly ? [...pre, ...args] : [...pre, "--ignore-config", "--sleep-requests", "1", "--retries", "0", "--extractor-retries", "0", ...args, "--no-warnings"];
    const child = spawn(cmd, invocation, {shell:false, windowsHide:true, stdio:["ignore", "pipe", "pipe"]});
    let stdout = "", stderr = "", settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error); else resolve(value);
    };
    const append = (current, chunk) => {
      const next = current + chunk.toString("utf8");
      if (Buffer.byteLength(next) > maxOutputBytes) { const error=new Error("yt-dlp output exceeded its bounded capture size");error.code="PROBE_RESPONSE_TOO_LARGE";throw error; }
      return next;
    };
    child.stdout.on("data", chunk => { try { stdout = append(stdout, chunk); } catch (error) { child.kill(); finish(error); } });
    child.stderr.on("data", chunk => { try { stderr = append(stderr, chunk); } catch (error) { child.kill(); finish(error); } });
    child.on("error", error => {
      if (qualificationOnly) {
        const unavailable = new Error(`yt-dlp executable unavailable (${String(error?.code || "UNKNOWN")})`);
        unavailable.code = "CAPABILITY_UNAVAILABLE";
        return finish(unavailable);
      }
      finish(error);
    });
    child.on("close", status => {
      if (!qualificationOnly && args.includes("--ignore-errors")) {
        try {
          const partial = parseYoutubeDetailOutput({status, stdout, stderr});
          if (partial) return finish(null, partial);
        } catch (error) { return finish(error); }
      }
      if (status !== 0) {
        const diagnostic=String(stderr.trim().split(/\r?\n/).at(-1)||"unknown error").replace(/https?:\/\/\S+/gi,"<url>").slice(0,120);
        const error = new Error(qualificationOnly ? `yt-dlp metadata qualification failed (status ${status}): ${diagnostic}` : `yt-dlp failed (status=${status}): ${diagnostic}`);
        if (/sign in to confirm|not a bot|http error 429|too many requests|\b429\b/i.test(stderr)) error.code = "YOUTUBE_COOLDOWN";
        else if (qualificationOnly) error.code = "TRANSPORT_FAILURE";
        return finish(error);
      }
      try {
        const rows = qualificationOnly ? [JSON.parse(stdout.trim().split(/\r?\n/).filter(Boolean)[0])] : stdout.trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
        finish(null, qualificationOnly ? {rows, rawStdout:stdout} : rows);
      }
      catch (error) { finish(error); }
    });
    const timer = setTimeout(() => {
      child.kill();
      const error = new Error(`yt-dlp exceeded its ${timeoutMs}ms provider-query deadline`);
      error.code = "PROBE_RESPONSE_TIMEOUT";
      finish(error);
    }, timeoutMs);
  });
}

/** A failed detail extraction is local to an item only when every yt-dlp error names
 * an unavailable video. Unidentified errors leave the whole call's failure intact. */
export function parseYoutubeDetailOutput({status, stdout = "", stderr = ""}) {
  if (!Number.isInteger(status)) return null;
  if (/\b(?:timed out|connection|network|http error|too many requests|429|503|unable to download|unable to extract)\b/i.test(stderr)) return null;
  const errors = String(stderr).split(/\r?\n/).filter(line => /^ERROR:/i.test(line.trim()));
  const skippedItems = errors.map(line => {
    const match = line.match(/^ERROR:\s*\[youtube\]\s*([^:]+):\s*(.+)$/i);
    if (!match || !/video is not available|video unavailable|private video|video is private|removed|deleted|age.restricted|age.restriction|confirm your age|inappropriate for some users|not (?:made )?(?:this video )?available in your country|not available in your region|geo.restricted|members.only/i.test(match[2])) return null;
    return {providerId: match[1].trim(), reason: "video-unavailable"};
  });
  if (Number(status) !== 0 && (!errors.length || skippedItems.some(item => !item))) return null;
  const rows = String(stdout).trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  Object.defineProperty(rows, "skippedItems", {value: skippedItems.filter(Boolean)});
  return rows;
}

async function youtube(query, {limit, mediaType, env, item, nativeQuery, qualificationProbe=false, requestDeadlineMs=30000}) {
  if (mediaType !== "video") return providerResult([],{totalAvailable:0,responseShape:"provider route supports video only"});
  if (qualificationProbe) {
    const captured=await ytDlpJson(youtubeQualificationArguments(query), {timeoutMs:Math.min(30000,Number(requestDeadlineMs)||30000),maxOutputBytes:256*1024,qualificationOnly:true});
    const video=captured.rows.find(row=>row&&typeof row==="object"&&row.id&&row.webpage_url&&Number.isFinite(Number(row.duration))&&Number(row.duration)>0&&Number.isInteger(Number(row.width))&&Number(row.width)>0&&Number.isInteger(Number(row.height))&&Number(row.height)>0);
    if(!video)throw Object.assign(new Error("yt-dlp metadata omitted video identity, URL, duration, or dimensions"),{code:"TECHNICAL_REJECT"});
    const rights=youtubeRightsFor({license:video.license,channel:video.channel,uploader:video.uploader,uploaderId:video.uploader_id,channelId:video.channel_id,webpageUrl:String(video.webpage_url)});
    const row=candidate("youtube",query,{providerId:String(video.id),title:video.title||video.id,description:"",mediaType:"video",previewUrl:video.thumbnail||"",downloadUrl:String(video.webpage_url),recordUrl:String(video.webpage_url),creator:String(video.channel||video.uploader||""),duration:Number(video.duration),durationMs:Number(video.duration)*1000,width:Number(video.width),height:Number(video.height),mimeType:video.ext?`video/${video.ext}`:null,codec:video.vcodec&&video.vcodec!=="none"?video.vcodec:null,...rights});
    const output=providerResult([row],{totalAvailable:1,responseShape:"yt-dlp metadata-only ytsearch1 result with observed license, uploader, duration and measured format"});
    output.rawResponseHash=crypto.createHash("sha256").update(captured.rawStdout).digest("hex");
    return output;
  }
  const queryDeadlineAt = Date.now() + 90_000;
  const remainingMs = () => Math.max(1_000, queryDeadlineAt - Date.now());
  const policy = resolveYoutubeChannelPolicy({
    root: process.cwd(),
    strategyId: item?.domainStrategyId || item?.domain_strategy || item?.strategyId || null,
  });
  const sot = item?.sot && typeof item.sot === "object" ? item.sot : item;
  const hasSotIntent = Boolean(sot?.quoteText && (sot?.speakerRole || sot?.purpose || item?.kind === "sot"));
  const searchQuery = item?.sotSearchQuery || (hasSotIntent ? buildSotSearchQuery({
    quoteText: sot.quoteText, speaker: sot.speakerName || sot.speakerRole, event: sot.event || sot.sourceEvent, sourceHint: sot.sourceHint,
  }) : nativeQuery?.params?.q || query);
  const purpose = hasSotIntent ? "sot" : String(item?.purpose || item?.mediaPurpose || "b-roll").toLowerCase();
  // Default tightened 300s -> 180s (2026-07-29, user-directed): matches the user's own demonstrated
  // manual workflow (search "<subject> review", filter to under 3 minutes, then hand-pick usable
  // segments) -- per-item youtubeMaxDurationSec can still widen this for a beat that genuinely needs
  // a longer source (e.g. splicing multiple segments out of one longer ad/review), it is not a
  // universal hard 180s wall, just the honest default.
  const requestedDuration = Number(item?.youtubeMaxDurationSec || policy.maximumSourceDurationSec);
  const maxDurationSec = Math.min(requestedDuration, Number(policy.maximumSourceDurationSec));
  // The discovery stage needs enough fully described options for comparative review, not every
  // result a broad search can expose. The old limit*3 expression asked
  // yt-dlp for 120 results when a gap-expanded itemLimit was 40, then discarded at least 108 of
  // them before detail ranking. Four enriched candidates per query is above the comparison floor;
  // over-fetch only enough to survive duration/face preference loss.
  const detailCapacity = Math.min(Math.max(limit * 2, 2), 4);
  const searchCount = 15;
  const flat = await ytDlpJson([`ytsearch${searchCount}:${searchQuery}`, "--dump-json", "--flat-playlist", "--no-update", "--js-runtimes", "node"], {timeoutMs:remainingMs()});
  // FIX (2026-07-29, user-directed reversal): do NOT filter by URL /shorts/ or a duration floor --
  // a short-but-genuinely-landscape upload is a valid source and this would have discarded it on a
  // wrong proxy. The real disqualifier the user wants is ASPECT RATIO (no vertical), not duration or
  // the Shorts surface itself -- checked below once width/height are available from full per-video
  // extraction (flat-playlist rows don't carry them).
  const durationEligible = flat.filter(row => Number(row.duration || 0) > 0 && Number(row.duration) <= maxDurationSec).slice(0, Math.min(detailCapacity * 2, 8));
  if (durationEligible.length === 0) return providerResult([],{totalAvailable:flat.length,responseShape:"ytsearchN flat-playlist, none under maximumSourceDurationSec"});

  // Thumbnail face pre-check: cheap, before any full extraction or download. FIX (2026-07-29,
  // user-directed): this used to hard-reject any thumbnail with a presenter-style face, discarding
  // the whole video even when a later segment (a product shot, a mid-review cutaway) might be
  // exactly what a beat needs -- a face on the THUMBNAIL says nothing about every segment inside the
  // video. Face-free thumbnails are now only preferred, not required: they fill the detail-extraction
  // slots first, and a face-thumbnail video is only pulled in to fill remaining slots when face-free
  // supply runs short. The real, authoritative face gate stays downstream and unchanged --
  // fetch_history_media.mjs's clip-window check runs against the ACTUAL chosen segment, not the
  // thumbnail, and that is what can still reject a specific pick.
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "yt-thumb-"));
  const thumbPaths = new Map();
  try {
    await Promise.all(durationEligible.map(async row => {
      const thumbUrl = (row.thumbnails || []).sort((a,b) => Number(b.width||0) - Number(a.width||0))[0]?.url;
      if (!thumbUrl) return;
      const dest = path.join(tmpDir, `${row.id}.jpg`);
      try { await download(thumbUrl, dest, {maxBytes:8_000_000}); thumbPaths.set(row.id, dest); } catch { /* skip unreachable thumbnail */ }
    }));
    const faceResults = thumbPaths.size ? checkFaces([...thumbPaths.values()]) : new Map();
    // Candidate filtering allows expected SOT speakers, but requires an evaluable thumbnail. The
    // selected clip still needs purpose-aware sampled-frame review after exact segment selection.
    const hasThumbnailFace = (row) => {
      const thumbPath = thumbPaths.get(row.id);
      if (!thumbPath) return purpose === "sot"; // an unreviewable thumbnail cannot be treated as a screened SOT source
      const result = faceResults.get(thumbPath);
      const metadata = durationEligible.find(candidate => candidate.id === row.id) || {};
      return assessPresenterRisk({
        faceFrames: result ? [result] : [],
        title: row.title || metadata.title || "",
        channel: row.channel || metadata.channel || "",
        purpose,
        facePolicy: policy.faceCheck,
      }).rejected;
    };
    const thumbnailFaceEvidence = (row) => {
      const thumbPath = thumbPaths.get(row.id);
      const face = thumbPath ? faceResults.get(thumbPath) : null;
      if (!thumbPath || !face || face.error || typeof face.hasFace !== "boolean") return null;
      const metadata = durationEligible.find(candidate => candidate.id === row.id) || {};
      const screening = assessPresenterRisk({
        faceFrames: [face],
        title: row.title || metadata.title || "",
        channel: row.channel || metadata.channel || "",
        purpose,
        facePolicy: policy.faceCheck,
      });
      return {
        status: "checked",
        checked: 1,
        hasFace: face.hasFace,
        maxFaceAreaFraction: Number(face.maxFaceAreaFraction || 0),
        threshold: Number(policy.faceCheck?.maxFaceAreaFraction),
        presenterRejected: screening.rejected === true,
        decision: screening.reason,
      };
    };
    const faceFreeRows = durationEligible.filter(row => !hasThumbnailFace(row));
    const faceThumbnailRows = durationEligible.filter(row => hasThumbnailFace(row));
    const detailSlots = detailCapacity;
    const candidateRows = faceFreeRows.length >= detailSlots ? faceFreeRows : [...faceFreeRows, ...faceThumbnailRows];

    // Full per-video extraction (upload date, subscriber count) for face-free rows first, then
    // face-thumbnail rows only as needed to fill the remaining slots.
    // Resolve every shortlisted video in one asynchronous yt-dlp process. The previous adapter
    // launched up to twelve synchronous child processes per query, freezing the Node event loop
    // and preventing all nine other scheduler lanes from making observable progress.
    const detailUrls = candidateRows.slice(0, detailSlots).map(row => row.url || `https://www.youtube.com/watch?v=${row.id}`);
    const detailed = detailUrls.length
      ? await ytDlpJson(["--dump-json", "--skip-download", "--ignore-errors", ...detailUrls, "--no-update", "--js-runtimes", "node"], {timeoutMs:remainingMs()})
      : [];
    const presenterRejected = detailed.filter(video => hasThumbnailFace(video));
    const presenterSafe = detailed.filter(video => !hasThumbnailFace(video));

    // Preference ranking only (not a hard filter, none of these disqualify a candidate on their
    // own). Order (2026-07-29, user-directed, channel-size re-ranked up from last): (1) landscape/
    // square preferred over vertical -- not a hard exclusion, a vertical source is still usable once
    // given a treatment like layered-blur (build/config/image_treatment_policy.json), it just isn't
    // the best aspect ratio, so it ranks lower rather than being discarded. (2) SMALLER channel
    // preferred -- user-directed: a small channel is meaningfully less likely to run automated
    // copyright enforcement (Content ID, dedicated legal review) than a large one, so this is a real
    // risk-reduction signal, not a minor tiebreak, and ranks right after the hard visual requirement.
    // (3) face-free thumbnail preferred. (4) over-a-year-old uploads preferred over newer ones --
    // "starting with older videos preferably over a year old going up". (5) within each of those
    // tiers, oldest upload first ("going up" from there). (6) shorter duration as the final tiebreak.
    const ONE_YEAR_AGO = Number(new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString().slice(0,10).replace(/-/g,""));
    const isRecent = (video) => Number(video.upload_date || 0) > ONE_YEAR_AGO;
    const isVertical = (video) => Number(video.height || 0) > Number(video.width || 0);
    presenterSafe.sort((a,b) =>
      (Number(isVertical(a)) - Number(isVertical(b))) ||
      (Number(a.channel_follower_count || 0) - Number(b.channel_follower_count || 0)) ||
      (Number(hasThumbnailFace({id:a.id})) - Number(hasThumbnailFace({id:b.id}))) ||
      (Number(isRecent(a)) - Number(isRecent(b))) ||
      (Number(a.upload_date || 99999999) - Number(b.upload_date || 99999999)) ||
      (Number(a.duration || 99999999) - Number(b.duration || 99999999))
    );

    const candidates = presenterSafe.slice(0, limit).map(video => candidate("youtube", searchQuery, {
      providerId: video.id,
      title: video.title,
      description: video.description || video.title,
      mediaType: "video",
      previewUrl: (video.thumbnails || []).sort((a,b) => Number(b.width||0) - Number(a.width||0))[0]?.url || "",
      downloadUrl: video.webpage_url || `https://www.youtube.com/watch?v=${video.id}`,
      recordUrl: video.webpage_url || `https://www.youtube.com/watch?v=${video.id}`,
      creator: video.channel || video.uploader || "Unknown channel",
      date: video.upload_date ? `${video.upload_date.slice(0,4)}-${video.upload_date.slice(4,6)}-${video.upload_date.slice(6,8)}` : "",
      duration: Number(video.duration || 0) || null,
      width: Number(video.width || 0) || null,
      height: Number(video.height || 0) || null,
      isVertical: isVertical(video),
      ...youtubeRightsFor({license:video.license,channel:video.channel,uploader:video.uploader,uploaderId:video.uploader_id,channelId:video.channel_id,webpageUrl:video.webpage_url||`https://www.youtube.com/watch?v=${video.id}`}),
      durationMs:Number(video.duration||0)*1000||null,
      mimeType:video.ext?`video/${video.ext}`:null,
      codec:video.vcodec&&video.vcodec!=="none"?video.vcodec:null,
      youtubePolicyStrategy: policy.strategyId,
      maximumExcerptSeconds: Number(policy.maximumClipSeconds),
      maximumEpisodeRuntimeShare: Number(policy.maximumEpisodeRuntimeShare),
      sourceAudioDefault: "strip-always",
      channelYoutubeAudioDefault: policy.sourceAudioDefault,
      isolateSourceAudio: false,
      faceCheckPurpose: purpose,
      presenterScreening: {result:"checked-thumbnail-and-metadata",rejectedPresenters:presenterRejected.length,signals:policy.faceCheck.presenterHeuristic?.titleChannelSignals||[]},
      providerMetadata: {
        ytDlpMetadata: {
          id: String(video.id),
          title: String(video.title || ""),
          channel: String(video.channel || ""),
          uploader: String(video.uploader || ""),
          uploadDate: String(video.upload_date || ""),
          durationSec: Number(video.duration || 0),
        },
        thumbnailFaceCheck: thumbnailFaceEvidence(video),
      },
      attribution: `Source: ${video.channel || video.uploader || "YouTube"}`,
    }));
    const result = providerResult(candidates, {totalAvailable:flat.length, responseShape:"quote/speaker/event search -> channel duration filter -> purpose-aware presenter heuristic -> batched metadata-only dump-json"});
    if (detailed.skippedItems?.length) result.diagnostics = {rejectionReasons:{"video-unavailable":detailed.skippedItems.length}, rejections:detailed.skippedItems.map(item => ({providerId:item.providerId,reason:item.reason}))};
    return result;
  } finally {
    fs.rmSync(tmpDir, {recursive:true, force:true});
  }
}

// FIXTURE-LOCAL PROVIDER (2026-08-07). Serves candidates from a synthetic episode's generated
// media instead of the network, so the REAL sourcing, review and attestation stages can run
// end-to-end with no spend and no API keys.
//
// WHY A PROVIDER AND NOT FABRICATED ARTIFACTS. The alternative was to write candidates.json,
// selections.json and review_attestation.json directly. That would have meant committing a working
// recipe for forging the two-key media-review provenance -- the producer/reviewer run-id split that
// makes a selection trustworthy. Feeding the real producer instead means the attestation is
// genuinely produced by the real verifier, from genuinely distinct machine-issued run ids, and
// verify_media_review.mjs is not modified at all. Its checks (including the >90%-identical-score
// inert-rubric refusal) apply to the fixture exactly as they apply to a real episode.
//
// It refuses any episode outside the reserved synthetic range: this adapter returns assets that
// carry NO rights, so serving them into a real episode would put unlicensed media into a
// monetised upload.
async function fixtureLocal(query, {limit, mediaType}) {
  const root = process.cwd();
  const declared = (() => {
    try { return JSON.parse(fs.readFileSync(path.join(root, "build", "production_mode.json"), "utf8")).episode || ""; }
    catch { return ""; }
  })();
  const episode = assertFixtureEpisode(process.env.EPISODE_ID || declared, "serve fixture-local candidates");
  const manifestFile = path.join(root, "build", "fixtures", `${episode}_manifest.json`);
  if (!fs.existsSync(manifestFile))
    throw new Error(`fixture-local: no fixture manifest for ${episode} -- run: npm run fixture -- --spec build/fixtures/<spec>.json`);
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  const historyFile = path.join(root, manifest.mediaDir, "history_manifest.json");
  const assets = JSON.parse(fs.readFileSync(historyFile, "utf8")).assets || [];

  // Rank by real term overlap between the query and the asset's subject, so different beats get
  // genuinely different candidates in a different order. A provider that returned the same list
  // for every query would make the downstream review inert, which the verifier would then refuse --
  // correctly, and for a reason that had nothing to do with the code under test.
  const terms = relevanceTerms(query);
  const scored = assets
    .filter((asset) => !mediaType || asset.mediaType === mediaType)
    .map((asset) => {
      const haystack = `${asset.id} ${asset.subject || ""}`.toLowerCase();
      const hits = terms.filter((term) => haystack.includes(term)).length;
      return { asset, hits };
    })
    .sort((a, b) => b.hits - a.hits || a.asset.id.localeCompare(b.asset.id))
    .slice(0, Math.max(1, Number(limit) || 10));

// The corpus records each asset's licence as prose ("Pexels License -- free to use, ... retrieved
// <timestamp>"), which normalizeLicense() correctly reads as review-required. The canonical token the
// rights classifier understands is "<provider>-license". Derive it ONLY when the recorded prose
// actually names that provider's licence -- never from the provider field alone, or a manifest that
// simply failed to record a licence would silently acquire one.
function fixtureLicenceToken(asset) {
  const source = String(asset.source || "").trim().toLowerCase();
  const recorded = String(asset.license || "");
  // Plain text comparison rather than a built regex: the manifest is data, and interpolating it into
  // a pattern would both mis-escape (`\s` collapses to `s` in a template literal) and let a source
  // name carrying regex metacharacters change what is being asked.
  const normalized = recorded.toLowerCase().replace(/\s+/g, " ");
  if (source && (normalized.includes(`${source} license`) || normalized.includes(`${source} licence`))) return `${source}-license`;
  return "synthetic-fixture-no-rights";
}

  const candidates = scored.map(({ asset }) => {
    const absolute = path.resolve(root, asset.file);
    return candidate("fixture-local", query, {
      providerId: asset.id,
      title: asset.subject || asset.id,
      description: `Fixture corpus asset depicting ${asset.subject || asset.id}.`,
      mediaType: asset.mediaType,
      previewUrl: absolute,
      downloadUrl: absolute,
      recordUrl: asset.sourceUrl || "",
      creator: asset.creator || "unknown",
      width: asset.width,
      height: asset.height,
      duration: asset.durationSec,
      // RIGHTS BELONG TO THE ASSET, NOT TO THE SCENARIO (2026-08-07).
      //
      // This emitted the literal "synthetic-fixture-no-rights", which was truthful while the corpus
      // was fabricated drawtext frames. It is no longer: the corpus is real Pexels media carrying a
      // real licence, recorded per asset in the fixture's history_manifest. A SYNTHETIC SCENARIO IS
      // NOT A RIGHTS STATUS -- conflating the two made every fixture candidate unusable, because
      // normalizeLicense() reads the fixture term as review-required and licenseAllowed() then
      // refuses it, so no candidate could clear the rights gate no matter how well it scored. That
      // is what produced 0 selections across all 26 beats.
      //
      // FAIL CLOSED: an asset with no recorded licence keeps the no-rights term rather than
      // inheriting a neighbour's. Inventing a licence is the one failure worse than refusing one.
      rawRights: fixtureLicenceToken(asset),
      license: fixtureLicenceToken(asset),
      licenseNote: asset.license || null,
    });
  });
  return providerResult(candidates, {
    totalAvailable: assets.length,
    next: null,
    responseShape: "fixture manifest assets[] (local files, no network)",
  });
}

const clients = {wikimedia, "commons-agency":archivalProviderAdapters["commons-agency"], loc:archivalProviderAdapters.loc, europeana, smithsonian, "internet-archive":archivalProviderAdapters["internet-archive"], openverse, nara:archivalProviderAdapters.nara, dpla:archivalProviderAdapters.dpla, dvids:searchDvids, "noaa-photo":archivalProviderAdapters["noaa-photo"], usgs:archivalProviderAdapters.usgs, "web-discovery":searchWebDiscovery, "usgs-3dep":usgs3dep, "nasa-svs":nasaSvs, trove, pexels, pixabay, unsplash, freesound, nasa, "nasa-3d":nasa3d, polyhaven, sketchfab, "logo-dev":logoDev, brandfetch, klipy, youtube, "fixture-local":fixtureLocal};

// CORPUS FINGERPRINT (2026-08-07). Candidate reuse is keyed on the PLAN, so a cached batch survives
// any change to what the providers can actually return. That was fine while every provider was a
// remote API whose corpus we could not enumerate anyway, and it broke the moment a provider gained
// a local, enumerable corpus: the fixture corpus was swapped from generated placeholders to real
// media, every sourcing key stayed byte-identical, and the reuse path happily served candidates
// pointing at files that no longer existed.
//
// A provider with an enumerable local corpus returns a fingerprint of it here, and the candidate
// producer folds that into the item's sourcing key, so a changed candidate universe invalidates its
// own cache. Providers whose corpus lives behind a remote API return null and keep the previous
// behaviour -- there is nothing to fingerprint, and pretending otherwise would either invalidate
// every batch on every run or give a false guarantee.
export function providerCorpusFingerprint(providerId) {
  if (providerId === "freesound") {
    try { return crypto.createHash("sha256").update(fs.readFileSync(path.join(process.cwd(), "production", "OWNED_SFX_LIBRARY.json"))).digest("hex"); }
    catch { return CORPUS_STATE_UNKNOWN; }
  }
  if (providerId !== FIXTURE_PROVIDER_ID) return null;
  try {
    const root = process.cwd();
    const declared = JSON.parse(fs.readFileSync(path.join(root, "build", "production_mode.json"), "utf8")).episode || "";
    const episode = String(process.env.EPISODE_ID || declared).toUpperCase();
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "build", "fixtures", `${episode}_manifest.json`), "utf8"));
    const history = fs.readFileSync(path.join(root, manifest.mediaDir, "history_manifest.json"), "utf8");
    return crypto.createHash("sha256").update(history).digest("hex").slice(0, 16);
  } catch {
    // Unreadable corpus is not this function's failure to report -- the adapter itself throws a
    // precise error when it is actually asked for candidates. Returning the sentinel keeps the key
    // honest: "corpus state unknown" must not collide with a real fingerprint, AND must not let two
    // equally-unknown runs match each other. Reuse requires POSITIVE evidence that the corpus is
    // unchanged; "I could not tell, twice" is not that evidence. The producer refuses reuse on it.
    return CORPUS_STATE_UNKNOWN;
  }
}

// Exported so the reuse guard can recognise the state rather than string-matching a magic value.
export const CORPUS_STATE_UNKNOWN = "corpus-state-unknown";
export const supportedProviderIds = Object.freeze(Object.keys(clients));

function providerQueryVariant(providerId, query, options, queryKind, qualificationProbe = false, protectedContextQualificationVariant=null) {
  const root = options?.root || process.cwd(), episodeId=options?.episodeId||options?.episode?.episodeId||options?.episode||null;
  const contract = loadProviderContract(root, providerId);
  const validation = validateProviderContract(contract);
  if (!validation.ok) throw new ContractError("SCHEMA_MISMATCH", validation.errors.join("; "), {providerId});
  const filters = {...(options?.contractFilters || options?.filters || {})};
  if (options?.mediaType && !Object.hasOwn(filters, "mediaType") && contract.filters.supported.includes("mediaType")) filters.mediaType = options.mediaType;
  if (providerId === "sketchfab") {
    const required = {mediaType: "model3d", downloadable: true, license: ["cc0", "by", "by-sa"], maxFaceCount: 2_000_000, maxArchiveSize: SKETCHFAB_MAX_ARCHIVE_BYTES};
    for (const [name, value] of Object.entries(required)) {
      if (Object.hasOwn(filters, name) && JSON.stringify(filters[name]) !== JSON.stringify(value))
        throw new ContractError("CAPABILITY_UNAVAILABLE", `Sketchfab query filter ${name} conflicts with its required downloadable CC model policy`, {providerId});
      filters[name] = value;
    }
  }
  const variantInput = {
    contract,
    query,
    queryKind,
    requirementId: options?.requirementId || options?.item?.id || "provider-search",
    filters,
    protectedContext: options?.protectedContext,
    negativeContext: options?.negativeContext ?? [],
    cursor: options?.cursor ?? options?.nativeQuery?.cursor ?? null,
    root, episodeId,
  };
  const suppliedRaw=options?.queryVariant;
  const supplied=suppliedRaw&&typeof suppliedRaw==="object"?Object.fromEntries(Object.entries(suppliedRaw).filter(([key])=>key!=="resolvedRequest")):suppliedRaw;
  const variant = protectedContextQualificationVariant || (supplied ? supplied : qualificationProbe ? buildQualificationQueryVariant(variantInput) : buildQueryVariant(variantInput));
  if(supplied&&(!protectedContextQualificationVariant&&(supplied.providerId!==providerId||supplied.requirementId!==String(options?.requirementId||options?.item?.id||"provider-search")||supplied.contractHash!==contractHash(contract))))throw new ContractError("STALE_CHECKPOINT","supplied P04 query variant is not bound to the current provider request",{providerId});
  const errors = validateQueryVariant(variant).errors;
  if (errors.length) throw new ContractError("SCHEMA_MISMATCH", errors.join("; "), {providerId});
  return {contract, variant};
}

function buildQualificationQueryVariant({contract, query, queryKind, requirementId, filters = {}, negativeContext = [], cursor = null} = {}) {
  const contractValidation = validateProviderContract(contract);
  if (!contractValidation.ok) throw new ContractError("SCHEMA_MISMATCH", contractValidation.errors.join("; "), {providerId: contract?.providerId});
  if (typeof query !== "string" || !query.trim()) throw new ContractError("MISSING_FIELD", "provider query must be a nonempty string", {providerId: contract.providerId});
  if (!filters || typeof filters !== "object" || Array.isArray(filters)) throw new ContractError("SCHEMA_MISMATCH", "filters must be an object");
  const unsupported = Object.keys(filters).filter(name => !contract.filters.supported.includes(name));
  if (unsupported.length) throw new ContractError("CAPABILITY_UNAVAILABLE", "provider does not support one or more requested filters", {providerId: contract.providerId, filters: unsupported});
  if (!Array.isArray(negativeContext) || negativeContext.some(value => typeof value !== "string" || !value.trim())) throw new ContractError("SCHEMA_MISMATCH", "negativeContext must be an array of nonempty strings");
  const normalizedFilters = Object.entries(filters).sort(([a], [b]) => a.localeCompare(b)).map(([name, value]) => ({
    name,
    value: typeof value === "string" ? value : JSON.stringify(canonicalJson(value)),
  }));
  const core = {
    schemaVersion: QUERY_VARIANT_VERSION,
    requirementId: String(requirementId || "provider-qualification-probe"),
    providerId: contract.providerId,
    queryKind: String(queryKind),
    query,
    filters: normalizedFilters,
    protectedContext: {mode: "exact-query", exactQuery: query, entities: [], places: [], eras: [], exclusions: []},
    negativeContext: [...negativeContext],
    documentedMaxQueryChars: contract.documentedMaxQueryChars,
    effectiveMaxQueryChars: contract.effectiveMaxQueryChars,
    contractHash: contractHash(contract),
    cursor: cursor ?? null,
  };
  const canonicalKey = sha256(core);
  const variant = {schemaVersion: QUERY_VARIANT_VERSION, variantId: canonicalKey.slice(0, 24), ...core, canonicalKey};
  const errors = validateQueryVariant(variant).errors;
  if (errors.length) throw new ContractError("SCHEMA_MISMATCH", errors.join("; "), {providerId: contract.providerId});
  return variant;
}

function normalizeProviderResult(providerId, result, contract, queryVariant, query, options = {}) {
  const readPath = (object, pathName) => String(pathName || "").split(".").filter(Boolean).reduce((value, key) => value?.[key], object);
  const sourceCandidates = result && typeof result === "object" ? readPath(result, contract.response.itemsPath) : null;
  if (!result || typeof result !== "object" || !Array.isArray(sourceCandidates)) throw new ProviderShapeError(providerId, `provider adapter response is missing ${contract.response.itemsPath}`);
  const allowedEnvelope = new Set(["candidates", "totalAvailable", "next", "responseShape", "geodataArtifacts", "diagnostics", "downloadProof", "facets", "textSearch", "queryVariant", "contractHash", "paginationContract", "contractErrors", "quarantinedCandidates", "rawResponseHash"]);
  const unknownEnvelopeFields = Object.keys(result).filter(key => !allowedEnvelope.has(key));
  if (unknownEnvelopeFields.length) throw new ProviderShapeError(providerId, "adapter envelope contains fields outside its declared response contract", {unknownFields: unknownEnvelopeFields.sort()});
  if(result.rawResponseHash!==undefined&&!/^[a-f0-9]{64}$/.test(String(result.rawResponseHash)))throw new ProviderShapeError(providerId,"adapter envelope rawResponseHash is malformed");
  const totalAvailable = Number(readPath(result, contract.response.totalPath) ?? sourceCandidates.length);
  if (!Number.isFinite(totalAvailable) || totalAvailable < 0) throw new ProviderShapeError(providerId, "provider response has an invalid totalAvailable value");
  const cursor = readPath(result, contract.response.cursorPath) ?? null;
  if (cursor !== null && typeof cursor !== "string" && !Number.isSafeInteger(cursor)) throw new ProviderShapeError(providerId, "provider response has an invalid pagination cursor");
  if (cursor !== null && contract.pagination.style === "none") throw new ProviderShapeError(providerId, "provider returned a cursor without a declared pagination contract");
  const accepted = [];
  const quarantined = Array.isArray(result.quarantinedCandidates)
    ? result.quarantinedCandidates.filter(entry => entry && typeof entry === "object").map(entry => ({
      ...(typeof entry.candidateId === "string" ? {candidateId: entry.candidateId} : {}),
      ...(typeof entry.providerId === "string" ? {providerId: entry.providerId} : {}),
      ...(typeof entry.code === "string" ? {code: entry.code} : {}),
      ...(typeof entry.message === "string" ? {message: entry.message} : {}),
      ...(entry.quarantine && typeof entry.quarantine === "object" ? {quarantine: entry.quarantine} : {}),
    }))
    : [];
  const candidateIds = new Set();
  for (const source of sourceCandidates) {
    const raw = source && typeof source === "object" ? {...source} : source;
    if (raw && typeof raw === "object") delete raw.candidateV2;
    try {
      const candidateV2 = normalizeCandidateV2({
        providerId,
        raw,
        contract,
        requestContext: {query, queryVariant, queryVariantId: queryVariant.variantId, mediaType: options.mediaType},
      });
      if (candidateIds.has(candidateV2.candidateId)) {
        const quarantine = quarantineCandidate({raw, reason: "duplicate-candidate-identity", providerId});
        quarantined.push({candidateId: candidateV2.candidateId, providerId, code: "PROVIDER_SHAPE_ERROR", message: "provider page repeats a candidate identity", quarantine});
        continue;
      }
      candidateIds.add(candidateV2.candidateId);
      accepted.push({...source, candidateV2});
    } catch (error) {
      if (!(error instanceof CandidateNormalizationError) && !(error instanceof ProviderShapeError)) throw error;
      const quarantine = error.details?.quarantine || quarantineCandidate({raw, reason: error.code || "provider-shape-error", providerId});
      quarantined.push({
        ...(typeof source?.id === "string" ? {candidateId: source.id} : {}),
        providerId,
        code: error.code,
        message: error.message,
        quarantine,
      });
    }
  }
  if (sourceCandidates.length && !accepted.length) {
    throw new ProviderShapeError(providerId, "nonempty provider response normalized to zero CandidateV2 records", {quarantined});
  }
  return {
    ...result,
    candidates: accepted,
    queryVariant,
    contractHash: contractHash(contract),
    paginationContract: {style: contract.pagination.style, cursor, completed: cursor === null, totalAvailable, pageSize: contract.pagination.pageSize},
    contractErrors: accepted.length ? [] : [{code: "NO_COVERAGE", providerId, message: "provider returned an empty result page"}],
    quarantinedCandidates: quarantined,
  };
}

async function searchProviderInternal(providerId, query, options, {qualificationProbe = false, protectedContextQualificationVariant=null} = {}) {
  if (providerId === "freesound") {
    const result = await freesound(query, options || {});
    return {...result, rawResponseHash: sha256(result)};
  }
  const client = clients[providerId];
  if (!client) throw new Error(`No executable adapter for provider ${providerId}`);
  const descriptor = sourceQueryDescriptor({
    providerId,
    queryKind: options?.queryKind,
    query,
    operation: options?.operation,
    endpoint: options?.endpoint,
  });
  const {contract, variant: queryVariant} = providerQueryVariant(providerId, descriptor.normalizedQuery, options || {}, descriptor.queryKind, qualificationProbe, protectedContextQualificationVariant);
  const pageCursor = options?.cursor ?? options?.nativeQuery?.cursor ?? null;
  if (pageCursor !== null && contract.pagination.style === "none") {
    throw new ContractError("CAPABILITY_UNAVAILABLE", `provider ${providerId} does not declare pagination`, {providerId});
  }
  if (pageCursor !== null && ["page", "offset"].includes(contract.pagination.style)) {
    const numericCursor = Number(pageCursor);
    const minimum = contract.pagination.style === "page" ? 1 : 0;
    if (!Number.isSafeInteger(numericCursor) || numericCursor < minimum) {
      throw new ContractError("SCHEMA_MISMATCH", `provider ${providerId} received an invalid ${contract.pagination.style} cursor`, {providerId});
    }
  }
  const normalizedOptions = {
    ...(options || {}),
    // Adapters compute rows/page_size from limit; an absent limit sent rows=NaN (Europeana 400, Openverse). Default to the
    // contract's documented page size.
    limit: Number.isSafeInteger(Number(options?.limit)) && Number(options.limit) > 0 ? Number(options.limit) : contract.pagination?.pageSize ?? undefined,
    qualificationProbe,
    queryKind: descriptor.queryKind,
    operation: descriptor.operation,
    endpoint: descriptor.endpoint,
    providerContract: contract,
    queryVariant,
    root: options?.root || process.cwd(),
    episodeId: options?.episodeId || options?.episode?.episodeId || options?.episode || null,
    item: options?.item ? {...options.item, ...(descriptor.queryKind === "domain" ? {domain: descriptor.normalizedQuery} : {})} : options?.item,
  };
  // The qualification probe is what creates the capability; production admission applies to every other search (W495).
  if(!qualificationProbe&&queryVariant.protectedContext?.mode==="structured")normalizedOptions.protectedContextAdmission=admitProtectedContext({root:normalizedOptions.root,episodeId:normalizedOptions.episodeId,contract,variant:queryVariant});
  const requestJsonImpl = options?.requestJson || requestJson;
  let measuredTransaction=null;
  normalizedOptions.requestJson = (url, requestOptions = {}, timeoutMs = 20000, maxAttemptsOverride = 0) => {
    const maximum=contract.effectiveMaxQueryChars??contract.engineSafetyCap;
    const queryNames=new Set([contract.query?.parameter,"q","query","search","srsearch","search_api_fulltext"].filter(Boolean));
    let parsed;try{parsed=new URL(String(url));}catch{}
    if(parsed)for(const [key,value] of parsed.searchParams)if(queryNames.has(key)&&queryTermsForLimit(contract,value).length>maximum)throw new ContractError("CAPABILITY_UNAVAILABLE","query exceeds the effective character limit",{providerId,length:value.length,effectiveMaxQueryChars:maximum});
    if(typeof requestOptions.body==="string"){try{const body=JSON.parse(requestOptions.body);for(const [key,value]of Object.entries(body))if(queryNames.has(key)&&typeof value==="string"&&value.length>maximum)throw new ContractError("CAPABILITY_UNAVAILABLE","query exceeds the effective character limit",{providerId,length:value.length,effectiveMaxQueryChars:maximum});}catch(error){if(error instanceof ContractError)throw error;}}
    if(queryVariant.protectedContext?.mode==="structured"){
      const admission=qualificationProbe?null:admitProtectedContext({root:normalizedOptions.root,episodeId:normalizedOptions.episodeId,contract,variant:queryVariant});
      // User decision 2026-10-12 (W495): anchored-unqualified admission already proved the exact anchored query; the
      // measured exact-wire check applies to providers that hold a live capability.
      if(admission?.mode==="anchored-unqualified")return requestJsonImpl(url,requestOptions,timeoutMs,maxAttemptsOverride);
      if(qualificationProbe&&measuredTransaction)throw new ContractError("CAPABILITY_UNAVAILABLE","protected-context qualification is limited to one request per variant",{providerId});
      const wire=validateProtectedWireRequest({contract,variant:queryVariant,url,requestOptions});
      if(!wire.ok)throw new ContractError("CAPABILITY_UNAVAILABLE",`protected query wire request refused: ${wire.errors.join("; ")}`,{providerId});
      measuredTransaction={wireQueryHash:sha256(JSON.stringify(wire.wireQuery)),queryParameter:wire.queryParameter,endpointOrigin:wire.endpointOrigin,endpointPath:wire.endpointPath,requestHash:sha256({providerId,contractHash:contractHash(contract),variantKey:queryVariant.canonicalKey,wireQueryHash:sha256(wire.wireQuery)})};
    }
    const response=requestJsonImpl(url,requestOptions,timeoutMs,qualificationProbe?1:maxAttemptsOverride);
    if(qualificationProbe&&queryVariant.protectedContext?.mode==="structured")return Promise.resolve(response).then(value=>{if(measuredTransaction)measuredTransaction.responseHash=sha256(value);return value;});
    return response;
  };
  if (qualificationProbe) normalizedOptions.requestHeaders = async (url, {accept = "*/*"} = {}) => {
    const response = await httpRequest(url, {method:"HEAD", headers:{accept}, redirect:"error"}, 10000);
    const contentType = String(response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const contentLength = Number(response.headers.get("content-length"));
    if (!/^(?:image|video)\/[a-z0-9.+-]+$/.test(contentType) || !Number.isSafeInteger(contentLength) || contentLength <= 0) return null;
    return {contentType, contentLength};
  };
  // Provider adapters use different native names for the same documented pagination contract.
  // Keep the original cursor and add its declared native alias at this one boundary.
  if (pageCursor !== null) {
    const style = contract.pagination.style;
    if (style === "page" && normalizedOptions.page === undefined) normalizedOptions.page = Number(pageCursor);
    if (style === "offset" && normalizedOptions.offset === undefined) normalizedOptions.offset = Number(pageCursor);
    if (style === "cursor" && normalizedOptions.cursor === undefined) normalizedOptions.cursor = pageCursor;
    if (style === "link" && normalizedOptions.next === undefined) normalizedOptions.next = pageCursor;
  }
  // NARA terms explicitly prohibit caching returned catalog content. Injected request functions
  // are fixture seams and must never read or write a live-provider cache entry.
  const channelPolicy = !qualificationProbe && providerSearchIsCacheable(providerId, normalizedOptions) ? channelSearchCachePolicy(providerId) : null;
  const channelRoot = fs.existsSync(path.join(process.cwd(), "build", "channel_project.json"));
  const cacheIdentity = channelPolicy && channelRoot ? channelSearchIdentity(providerId, descriptor, normalizedOptions, contract) : null;
  const channelCached = cacheIdentity ? readChannelSearchCache({root: process.cwd(), identity: cacheIdentity, ...channelPolicy}) : {hit: false, result: null};
  const cacheFile = !qualificationProbe && !channelRoot && providerSearchIsCacheable(providerId, normalizedOptions) ? providerCacheFile(providerId, descriptor.normalizedQuery, normalizedOptions) : null;
  const cached = channelCached.hit ? channelCached.result : cacheFile ? readProviderCache(cacheFile) : null;
  if (cached) {
    if (normalizedOptions.telemetry && typeof normalizedOptions.telemetry === "object") normalizedOptions.telemetry.cacheHits = Number(normalizedOptions.telemetry.cacheHits || 0) + 1;
    if (normalizedOptions.telemetry && typeof normalizedOptions.telemetry === "object" && Array.isArray(normalizedOptions.telemetry.dispatchTrace) && normalizedOptions.sourceQueryTrace) {
      normalizedOptions.telemetry.dispatchTrace.push({...normalizedOptions.sourceQueryTrace, phase: "cache", provider: descriptor.providerId, queryKind: descriptor.queryKind, query: descriptor.normalizedQuery, operation: descriptor.operation, endpoint: descriptor.endpoint});
    }
    const normalized = normalizeProviderResult(providerId, cached, contract, queryVariant, descriptor.normalizedQuery, normalizedOptions);
    return {...normalized, rawResponseHash: sha256(cached)};
  }
  const result = await withRequestPolicy({totalDeadlineMs:Number(options?.requestDeadlineMs || 0), telemetry: normalizedOptions.telemetry || null}, () => dispatchSourceQuery({
    providerId,
    queryKind: descriptor.queryKind,
    query: descriptor.normalizedQuery,
    operation: descriptor.operation,
    endpoint: descriptor.endpoint,
    telemetry: normalizedOptions.telemetry || null,
    options: normalizedOptions,
    adapter: (normalizedQuery, adapterOptions) => client(normalizedQuery, adapterOptions),
  }));
  if (cacheIdentity) writeChannelSearchCache({root: process.cwd(), identity: cacheIdentity, result, ...channelPolicy});
  else if (cacheFile) writeProviderCache(cacheFile, result);
  const normalized = normalizeProviderResult(providerId, result, contract, queryVariant, descriptor.normalizedQuery, normalizedOptions);
  return {...normalized, rawResponseHash: result.rawResponseHash || sha256(result), ...(qualificationProbe&&protectedContextQualificationVariant?{qualificationTransaction:measuredTransaction?{...measuredTransaction,variantKey:queryVariant.canonicalKey,protectedContextHash:sha256(queryVariant.protectedContext),negativeContextHash:sha256(queryVariant.negativeContext)}:null}:{})};
}

/** Frozen two-variant qualification seam. Production callers cannot select this internal mode. */
export async function searchProtectedContextQualification({providerId,variant,root,episodeId,env,requestJson:requestJsonImpl}={}){
  if(!variant||variant.providerId!==providerId||variant.protectedContext?.mode!=="structured"||!["text","archival","stock"].includes(variant.queryKind))throw new ContractError("SCHEMA_MISMATCH","qualification query variant is invalid",{providerId});
  const result=await searchProviderInternal(providerId,variant.query,{root,episodeId,env,queryKind:variant.queryKind,requirementId:variant.requirementId,filters:Object.fromEntries((variant.filters||[]).map(row=>[row.name,row.value])),protectedContext:variant.protectedContext,negativeContext:variant.negativeContext,requestJson:requestJsonImpl,disableProviderCache:true},{qualificationProbe:true,protectedContextQualificationVariant:variant});
  if(!Array.isArray(result.candidates)||!/^[a-f0-9]{64}$/.test(String(result.rawResponseHash||"")))throw new ContractError("PROVIDER_SHAPE_ERROR","qualification response is not a valid normalized provider response",{providerId});
  if(!result.qualificationTransaction||!/^[a-f0-9]{64}$/.test(result.qualificationTransaction.responseHash||""))throw new ContractError("CAPABILITY_UNAVAILABLE","qualification request did not produce measured wire/response evidence",{providerId});
  return{response:result,transaction:result.qualificationTransaction};
}

export async function searchProvider(providerId, query, options) {
  return searchProviderInternal(providerId, query, options, {qualificationProbe: false});
}

/** One cursor-bound page of normalized candidates, with identity of the adapter envelope. */
export async function searchProviderPage(providerId, query, options = {}) {
  const result = await searchProviderInternal(providerId, query, options, {qualificationProbe: false});
  if (!/^[a-f0-9]{64}$/i.test(String(result.rawResponseHash || ""))) {
    throw new ProviderShapeError(providerId, "provider page is missing its raw response hash");
  }
  return {
    ...result,
    page: {
      cursor: options.cursor ?? options.nativeQuery?.cursor ?? null,
      nextCursor: result.paginationContract?.cursor ?? result.next ?? null,
      rawResponseHash: result.rawResponseHash,
    },
  };
}

/** One-item, non-caching adapter probe for provider qualification only. */
export async function searchProviderQualificationProbe({providerId, contract, env = process.env, requestDeadlineMs = 6500, fetchArchiveImpl = null} = {}) {
  if (!clients[providerId] || contract?.providerId !== providerId) {
    const error = new Error(`qualification probe contract is unavailable for ${providerId}`);
    error.code = "CAPABILITY_UNAVAILABLE";
    throw error;
  }
  const registryFile = path.join(process.cwd(), "build", "config", "provider_registry.json");
  const registry = JSON.parse(fs.readFileSync(registryFile, "utf8"));
  if (registry.providers?.find(row => row.id === providerId)?.enabled !== true) {
    const error = new Error(`provider ${providerId} is not enabled for qualification`);
    error.code = "CAPABILITY_UNAVAILABLE";
    throw error;
  }
  const current = loadProviderContract(process.cwd(), providerId);
  if (contractHash(current) !== contractHash(contract)) {
    const error = new Error("qualification probe contract does not match the checked-in provider contract");
    error.code = "SCHEMA_MISMATCH";
    throw error;
  }
  const canary = contract.qualificationProbe;
  if (!canary || typeof canary.query !== "string" || canary.query.length > (contract.effectiveMaxQueryChars ?? contract.engineSafetyCap)) {
    const error = new Error("qualification probe is missing a valid canary query or exceeds its effective query limit");
    error.code = "CAPABILITY_UNAVAILABLE";
    throw error;
  }
  const queryKind = canary.queryKind;
  const query = canary.query;
  const mediaType = canary.mediaType;
  return searchProviderInternal(providerId, query, {
    env,
    ...canary.options,
    queryKind,
    mediaType,
    limit: canary.pageSize,
    requestDeadlineMs,
    ...(fetchArchiveImpl ? {fetchArchiveImpl} : {}),
    qualificationOptions: canary.options,
    item: {id: "provider-qualification-probe", name: query, mediaType},
    requirementId: "provider-qualification-probe",
    disableProviderCache: true,
  }, {qualificationProbe: true});
}

/** Stable per-provider executable identity for S12 completed-job reuse. */
function adapterFingerprintForSource(providerId, sourceFingerprint, bindNormalizer) {
  const client = clients[providerId];
  if (!client) throw new Error(`No executable adapter for provider ${providerId}`);
  const archival = archivalProviderAdapters[providerId];
  const shared = ["wikimedia", "europeana"].includes(providerId)
    ? [compactProviderQuery.toString(), candidate.toString(), providerResult.toString(), assessCandidateRelevance.toString()]
    : providerId === "europeana"
      ? [candidate.toString(), providerResult.toString(), assessCandidateRelevance.toString()]
      : [];
  const archiveSource = archival ? archivalAdapterFingerprintSource(providerId) : "";
  // The page boundary defines cursor translation, raw response identity, and cache semantics.
  // Bind its source too so a checkpoint cannot survive a change to this shared executable layer.
  const implementation = [client.toString(), ...(archival && archival !== client ? [archival.toString()] : []), archiveSource, ...shared, sourceFingerprint].join("\n");
  return crypto.createHash("sha256").update(`${providerId}\0${implementation}${bindNormalizer ? `\0${candidateNormalizerFingerprint}` : ""}`).digest("hex");
}

export function providerAdapterFingerprint(providerId) {
  return adapterFingerprintForSource(providerId, providerSourceFingerprint, false);
}

// Pre-W561 provider_clients.mjs source digest. Retire with legacy page checkpoints.
const preW561AdapterFingerprints = new Map();
export function preW561ProviderAdapterFingerprint(providerId) {
  if (!preW561AdapterFingerprints.has(providerId)) preW561AdapterFingerprints.set(providerId,
    adapterFingerprintForSource(providerId, "ea6e9ba78cb1581bb404e9eeb3debe158a81f7d80de549b8071c7b2d94824cf7", true));
  return preW561AdapterFingerprints.get(providerId);
}

/** Projection identity is independent of the provider request and its transport adapter. */
export function providerNormalizerFingerprint() {
  return candidateNormalizerFingerprint;
}
