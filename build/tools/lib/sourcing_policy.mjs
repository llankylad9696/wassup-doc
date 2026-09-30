import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { validateTerminalReviewAttestation } from "./terminal_review_recovery.mjs";

// API_TIERS (2026-07-27, P5b fix): previously hand-duplicated as an identical literal Set in 3
// files (validate_media_plan.mjs, media_census.mjs, fetch_history_media.mjs) -- real drift risk,
// since nothing kept them in sync if one changed (this project's most repeated failure mode; see
// lib/episode_mode.mjs's header). Derived instead from provider_registry.json's own tier values,
// excluding "generated-last" (the AI-generation fallback, never an API tier) -- a new API tier
// registered there is picked up everywhere this import is used, with nothing to hand-sync.
export function apiTiers(root = process.cwd()) {
  const registry = JSON.parse(fs.readFileSync(path.join(root, "build", "config", "provider_registry.json"), "utf8"));
  return new Set(registry.providers.map(p => p.tier).filter(tier => tier && tier !== "generated-last"));
}

// Evidence cards are a project-designed terminal treatment, not a provider tier. Keep the
// provider registry's real-media order intact and insert this zero-egress rung immediately before
// the older designed/generated terminal classes. Consumers that validate ladder ordering must use
// this projection rather than treating an evidence-card as an API provider.
export const EVIDENCE_CARD_TIER = "evidence-card";
export function sourcingTierOrder(registryOrOrder = []) {
  const configured = Array.isArray(registryOrOrder)
    ? registryOrOrder
    : (registryOrOrder?.policy?.fallbackOrder || []);
  const order = [...configured];
  if (!order.includes(EVIDENCE_CARD_TIER)) {
    const generatedIndex = order.indexOf("generated-last");
    order.splice(generatedIndex >= 0 ? generatedIndex : order.length, 0, EVIDENCE_CARD_TIER);
  }
  return order;
}

export const REQUIRED_SEARCH_ROLES = Object.freeze(["literal-subject", "visible-action", "contextual-substitute"]);
export const DOCUMENTARY_SEARCH_ROLES = Object.freeze(["literal-subject", "named-entity", "date-era", "location", "primary-source-artifact", "archival-audiovisual", "contextual-substitute"]);
export const MIN_QUERIES_PER_PASS = 2;

const PLACEHOLDER = /(?:contextual\s+visual\s+evidence|query\s*family|family\s*\d+|placeholder|\btbd\b|\btodo\b|<[^>]+>|\[insert|(?:^|\s)item\d+[_-])/i;
const INTERNAL_WORKFLOW_TOKEN = /(?:\b(?:ep|doc)\d{3,4}\b|\bitem\d+\b|\b(?:v|version)\d+\b|\b(?:api|selected|candidate|allocation|rung|tier|provider)\b)/i;
// PORTABILITY (2026-08-06): these two vocabularies are subtractive -- every word in them is
// REMOVED from provider queries, and QUERY_STOPWORDS additionally gates query-quality validation.
// Several entries are this channel's SUBJECT matter, not universal noise: strip "food" and
// "kitchen" and the query "food review" collapses to one term and is rejected by
// validateSearchPasses' two-term floor, while a true-crime channel's "kitchen evidence" is
// mutilated the same way. They now default to the lists below (this channel unchanged) and can be
// replaced per channel via build/config/documentary_sourcing_policy.json's queryStopwords /
// queryFiller. Malformed = hard throw: silently falling back to another niche's stopword list is
// precisely the failure this override exists to prevent.
const DEFAULT_QUERY_STOPWORDS = [
  "about", "after", "again", "against", "before", "between", "close", "context", "contextual",
  "during", "evidence", "food", "foods", "footage", "from", "image", "images", "into", "kitchen",
  "more", "other", "photo", "photos", "product", "products", "scene", "shot", "shots", "stock",
  "that", "their", "these", "this", "those", "video", "videos", "visual", "with",
];
const DEFAULT_QUERY_FILLER = [
  "and", "the", "a", "an", "in", "on", "at", "for", "of", "to", "is", "are", "was", "were", "showing",
  "comparing", "reading", "inspection", "editorial", "still", "consumer", "genuine", "truthful",
  "legible", "current", "clean", "official", "relevant", "narration", "supporting", "category",
];
function configuredVocabulary(key, fallback) {
  // Domain strategy is the owning layer for query vocabulary. The documentary policy remains a
  // compatibility fallback for older isolated roots, but an active strategy always wins so a
  // channel cannot inherit another domain?s terms merely because this module is shared.
  try {
    const strategyConfig = JSON.parse(fs.readFileSync(path.join(process.cwd(), "build", "config", "domain_strategies.json"), "utf8"));
    const profile = JSON.parse(fs.readFileSync(path.join(process.cwd(), "build", "intelligence", "channel_profile.json"), "utf8"));
    const aliases = strategyConfig.aliases || {};
    const requested = String(profile.domain_strategy || profile.niche_id || strategyConfig.defaultStrategy || "generic").trim().toLowerCase();
    const strategy = strategyConfig.strategies?.[aliases[requested] || requested];
    const domainValue = strategy?.sourcing?.[key];
    if (domainValue !== undefined) {
      if (!Array.isArray(domainValue) || !domainValue.length || domainValue.some(word => typeof word !== "string" || !word.trim())) {
        throw new Error(`domain strategy sourcing.${key} must be a non-empty array of non-empty strings`);
      }
      return new Set(domainValue.map(word => word.toLowerCase()));
    }
  } catch (error) {
    if (error?.message?.includes("domain strategy sourcing")) throw error;
  }
  let policy = null;
  try { policy = JSON.parse(fs.readFileSync(path.join(process.cwd(), "build", "config", "documentary_sourcing_policy.json"), "utf8")); }
  catch { return new Set(fallback); } // absent/unreadable policy file is handled by its own gates
  const configured = policy?.[key];
  if (configured === undefined) return new Set(fallback);
  if (!Array.isArray(configured) || !configured.length || configured.some(word => typeof word !== "string" || !word.trim())) {
    throw new Error(`documentary_sourcing_policy.json ${key} must be a non-empty array of non-empty strings`);
  }
  return new Set(configured.map(word => word.toLowerCase()));
}
const QUERY_STOPWORDS = configuredVocabulary("queryStopwords", DEFAULT_QUERY_STOPWORDS);

function meaningfulTerms(value, minLen = 4) {
  return [...new Set(String(value || "").toLowerCase().split(/[^a-z0-9]+/).filter(term => term.length >= minLen && !QUERY_STOPWORDS.has(term)))];
}

// Provider search terms that don't carry visual meaning -- these survive QUERY_STOPWORDS (each is
// >=4 chars and not a workflow/placeholder token) but add nothing a stock search engine can match
// on. Kept separate from QUERY_STOPWORDS because that set also gates query-quality VALIDATION
// (validateSearchPasses below); conflating the two would let a query pass validation with fewer
// real terms than intended.
const QUERY_FILLER = configuredVocabulary("queryFiller", DEFAULT_QUERY_FILLER);

// Condense a long narrative/descriptive phrase (authored for narration or mustShow context, e.g.
// "researcher comparing two archival records at a museum table") into a
// short, real keyword-style query a stock/archival search engine can actually match on. FIX
// (2026-07-29, user-directed): every provider query in this project was interpolating these
// narrative phrases VERBATIM -- a 10-12 word compound sentence -- into literal keyword-search APIs
// (Pexels/Pixabay/Unsplash/Wikimedia/etc are not semantic search; they token-match a handful of
// words). Confirmed live: this was the single largest cause of the pipeline's near-total
// media-review failure rate, more fundamental than candidate breadth or scoring floors -- a human
// editor searching stock libraries types "archivist comparing two dated records", not a full scene
// description. Order-preserving (keeps the most contextually load-bearing words first, since they
// appeared first in the authored phrase) and capped short, matching how real stock queries read.
export function shortQuery(text, maxTerms = 5) {
  const words = String(text || "").split(/[^a-zA-Z0-9]+/).filter(Boolean);
  const kept = words.filter(word => word.length >= 3 && !QUERY_FILLER.has(word.toLowerCase()));
  return (kept.length ? kept : words).slice(0, maxTerms).join(" ");
}

// Extracted from fetch_history_media.mjs (2026-07-28): preflight_media_sources.mjs's new
// essentiality check (lib/provider_essentiality.mjs) needs to know EXACTLY which providers a plan
// item would query, using the identical matching rule fetch_history_media.mjs uses to actually
// query them -- two independent copies of "which providers does this item use" drifting apart
// would silently make the essentiality check wrong (CLAUDE.md's most-repeated failure mode).
export const intersects = (a, b) => a.some(value => b.includes(value));

// POOLED SOURCING (2026-07-29, user-directed): "It isn't supposed to be fallback -- pull from all
// sources and use ranked allocations until the storyboard is satisfied. Each source is treated
// equally, then review ranks them." Before this, an item's single item.tier picked exactly ONE API
// tier and every other tier that could supply the same mediaType was only reached through a
// slower, sequential documented-miss descent -- meaning a beat with a genuine on-topic candidate
// sitting in a different tier (youtube-transformative, open-media-api, logo-api, historical-api)
// almost never saw it, because a cheap tier returning ANY result (even off-topic) counted as
// "success" and the ladder never descended. Every enabled, capability-matching provider for an
// item's mediaType is now queried together in one pass, regardless of tier -- the best real match
// wins by the existing relevanceScore/review ranking, not by which tier happened to be first.
// generated-last is excluded here on principle (it is never a live-API search route); apiTiers()
// already excludes it from the schema-v3 item.tier value, this is belt-and-suspenders.
export function applicableTiersFor(mediaType, registry) {
  return [...new Set(registry.providers
    .filter(provider => provider.enabled && provider.tier !== "generated-last" && intersects(provider.capabilities || [], [mediaType]))
    .map(provider => provider.tier))];
}

export function relevantProviders(item, registry) {
  const capabilities = [...new Set([item.mediaType, ...(item.capabilities || [])])];
  const preferred = item.preferredProviders || [];
  return registry.providers
    .filter(provider => provider.enabled && provider.tier !== "generated-last" && intersects(provider.capabilities || [], capabilities))
    .sort((a, b) => {
      const ai = preferred.indexOf(a.id), bi = preferred.indexOf(b.id);
      if (ai >= 0 || bi >= 0) return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi);
      return (a.priority || 50) - (b.priority || 50);
    });
}

// MEDIA-TYPE FALLBACK LADDER (2026-07-31, user-directed: "no beats should ever be forced to a
// specific media type ... if nothing is found it should find an alternate from another source").
// A beat's authored mediaType (document/video/image/logo) is still the FIRST thing tried -- this
// only fires for items that already came up short after a real widened search (gapNames in
// fetch_history_media.mjs), so it never substitutes for genuine on-topic sourcing, it only stops a
// beat from being permanently unfillable because its one authored mediaType has zero real-world
// coverage for that specific claim (e.g. a corporate-ownership fact with no archival-document
// coverage but real logo/brand-footage coverage). Order follows this project's own standing
// treated-still-first default (CLAUDE.md): image is the most broadly available real-evidence class,
// so it is preferred before falling further to video, with document as the last resort everywhere
// (it has the narrowest provider coverage of any class in this project).
const MEDIA_TYPE_FALLBACK_LADDER = Object.freeze({
  document: ["image", "video"],
  video: ["image"],
  image: ["video"],
  logo: ["image"],
  "brand-logo": ["image"],
});
const MAP_INTENT = /\b(?:map|mapped|mapping|route|routes|journey|voyage|crossing|coast|coastal|harbour|harbor|port|ocean|sea|river|island|region|territory|border|location|geograph\w*|latitude|longitude|coordinates)\b/i;
const MODEL3D_INTENT = /\b(?:ship|vessel|boat|wreck|hull|engine|machine|aircraft|vehicle|building|structure|bridge|artifact|artefact|object|device|instrument|locomotive|submarine|monument|architecture)\b/i;

function contentMatchedFallbackTypes(item = {}) {
  const text = [item.name, item.narrativeContext, item.visualIntent, item.intendedUse, item.description,
    ...(Array.isArray(item.mustShow) ? item.mustShow : []), ...(Array.isArray(item.visualTags) ? item.visualTags : [])].map(String).join(" ");
  return [...(MAP_INTENT.test(text) ? ["map"] : []), ...(MODEL3D_INTENT.test(text) ? ["model3d"] : [])];
}

export function mediaTypeFallbackLadder(mediaType, item = {}) {
  return [...new Set([...(MEDIA_TYPE_FALLBACK_LADDER[mediaType] || []), ...contentMatchedFallbackTypes(item)])];
}

/** Map-provider adapters may return a distinct `map` visual class. It is reviewed as an image;
 * the queryPass still records that the map endpoint was exercised during widening. */
export function normalizeFallbackCandidate(candidate = {}, fallbackMediaType = "") {
  return fallbackMediaType === "map" && candidate.mediaType === "map"
    ? {...candidate, mediaType: "image"}
    : candidate;
}

/** Return alternate-media-type widening providers, including a provider already queried at the
 * primary type when it supports both. Its alternate endpoint is a distinct acquisition attempt. */
export function fallbackProviderEntries(item = {}, resolveRelevantProviders) {
  if (typeof resolveRelevantProviders !== "function") throw new TypeError("fallbackProviderEntries requires the caller's authorized provider resolver");
  return mediaTypeFallbackLadder(item.mediaType, item).flatMap(fallbackMediaType =>
    resolveRelevantProviders({...item, mediaType: fallbackMediaType}).map(provider => ({provider, fallbackMediaType})));
}

// Exact-domain logo routes normally yield one current identity from each of the two configured
// brand providers -- a 4-candidate floor made a fully exhausted, genuinely comparative 2-provider
// result impossible to select. Every other media class keeps the broader floor. Shared so
// provider_essentiality.mjs's "does this item already have enough candidates without provider X"
// check uses the exact same threshold fetch_history_media.mjs enforces at selection time.
export function minimumComparisons(item = {}) {
  return item.tier === "logo-api" ? 2 : 4;
}

export function adaptiveSearchCoverage(candidates = [], {minimumCandidates = 4, expectedProviders = [], queryRoles = []} = {}) {
  const unique = new Map();
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    const identity = String(candidate?.downloadUrl || candidate?.recordUrl || candidate?.id || "").trim();
    if (identity && !unique.has(identity)) unique.set(identity, candidate);
  }
  const rows = [...unique.values()];
  const providers = new Set(rows.map(candidate => String(candidate?.provider || "").trim()).filter(Boolean));
  const roles = new Set(rows.map(candidate => String(candidate?.queryRole || "").trim()).filter(Boolean));
  const providerFloor = Math.min(2, new Set((Array.isArray(expectedProviders) ? expectedProviders : []).map(String).filter(Boolean)).size || 1);
  const roleFloor = Math.min(2, new Set((Array.isArray(queryRoles) ? queryRoles : []).map(String).filter(Boolean)).size || 1);
  const candidateFloor = Math.max(1, Number(minimumCandidates) || 4);
  return {
    candidateCount: rows.length,
    providerCount: providers.size,
    queryRoleCount: roles.size,
    candidateFloor,
    providerFloor,
    queryRoleFloor: roleFloor,
    complete: rows.length >= candidateFloor && providers.size >= providerFloor && roles.size >= roleFloor,
  };
}

export function narrativeStockVideoCoverage(candidates = [], {minimumCandidates = 4, expectedProviders = [], isAccepted = () => true} = {}) {
  const unique = new Map();
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    if (!candidate || candidate.mediaType !== "video" || candidate.queryRole !== "narrative-stock-context" ||
        !GENERIC_STOCK_VIDEO_PROVIDERS.includes(String(candidate.provider || "")) || candidate.relevanceWarning === true ||
        !(Number(candidate.relevanceScore) >= 25) || !(Number(candidate.duration) > 0) ||
        !(candidate.downloadUrl || candidate.previewUrl) || !isAccepted(candidate)) continue;
    const identity = String(candidate.downloadUrl || candidate.recordUrl || candidate.id || "").trim();
    if (identity && !unique.has(identity)) unique.set(identity, candidate);
  }
  const rows = [...unique.values()];
  const providers = new Set(rows.map(candidate => String(candidate.provider || "")));
  const expected = new Set((Array.isArray(expectedProviders) ? expectedProviders : [])
    .map(String).filter(provider => GENERIC_STOCK_VIDEO_PROVIDERS.includes(provider)));
  const providerFloor = Math.min(2, expected.size);
  const candidateFloor = Math.max(1, Number(minimumCandidates) || 4);
  return {candidateCount: rows.length, providerCount: providers.size, candidateFloor, providerFloor,
    complete: providerFloor > 0 && rows.length >= candidateFloor && providers.size >= providerFloor};
}

export function requiredSearchRoles(item = {}) {
  return item.sourcingProfile === "documentary-evidence-first" ? DOCUMENTARY_SEARCH_ROLES : REQUIRED_SEARCH_ROLES;
}

export function passReviewsForCoverage(item = {}, coverageErrors = []) {
  const passed = Array.isArray(coverageErrors) && coverageErrors.length === 0;
  return Object.fromEntries(requiredSearchRoles(item).map(role => [role, passed]));
}

export function normalizeSearchPasses(item = {}) {
  return Array.isArray(item.searchPasses) ? item.searchPasses.map((pass, index) => ({
    pass: Number(pass.pass || index + 1),
    role: String(pass.role || "").trim(),
    rationale: String(pass.rationale || "").trim(),
    queries: [...new Set((pass.queries || []).map(query => String(query).trim()).filter(Boolean))],
  })) : [];
}

export function flattenedQueries(item = {}) {
  return normalizeSearchPasses(item).flatMap(pass => pass.queries);
}

export const GENERIC_STOCK_VIDEO_PROVIDERS = Object.freeze(["pexels", "pixabay"]);
export const GENERIC_STOCK_VIDEO_RESULT_CAP = 8;

function queryEntityTerms(item = {}) {
  const explicit = [item.entityName, item.subjectName, item.namedEntity, item.entityNames, item.namedEntities]
    .flatMap(value => Array.isArray(value) ? value : [value])
    .filter(value => typeof value === "string")
    .join(" ");
  return new Set(explicit.toLowerCase().split(/[^a-z0-9]+/).filter(term => term.length >= 3));
}

/** Build generic, beat-specific stock-video searches without repeating quoted narration or named entities. */
export function genericNarrativeVideoQueries(item = {}) {
  if (String(item.visualRole || "").toLowerCase() !== "narrative-broll") return [];
  const entityTerms = queryEntityTerms(item);
  const sources = [item.visualIntent, item.intendedUse, item.narrativeContext,
    ...(Array.isArray(item.mustShow) ? item.mustShow : [])]
    .filter(value => typeof value === "string" && value.trim());
  const words = [];
  for (const source of sources) {
    const unquoted = source.replace(/[\"“][^\"”]*[\"”]/g, " ");
    for (const word of unquoted.split(/[^a-zA-Z0-9]+/).filter(Boolean)) {
      const lower = word.toLowerCase();
      if (word.length < 4 || QUERY_STOPWORDS.has(lower) || QUERY_FILLER.has(lower) || entityTerms.has(lower) || /^\d+$/.test(word)) continue;
      // Stock searches should describe visible activity and setting, not a named person, brand, or place.
      if (/^[A-Z][a-z]+$/.test(word) || /^[A-Z]{2,}$/.test(word)) continue;
      if (!words.includes(lower)) words.push(lower);
    }
  }
  const usable = words.slice(0, 7);
  const first = usable.slice(0, 4);
  const second = usable.slice(2, 6);
  const base = usable.length ? usable : ["people", "hands", "work", "process"];
  const phrases = [
    `${(first.length >= 2 ? first : base.slice(0, 4)).join(" ")} documentary footage`,
    `${(second.length >= 2 ? second : base.slice(0, 4)).join(" ")} work process video`,
  ];
  return [...new Set(phrases.map(value => value.replace(/\s+/g, " ").trim()))];
}

// PER-PROVIDER QUERY SHAPING (2026-07-29, user-directed): "for youtube it should search properly
// ... wonderbread review, wonderbread ad, wonderbread ... but that wouldn't be good for pixabay --
// each source should be searched with optimal searching as is best for each platform." The 3
// authored searchPasses (literal-subject/visible-action/contextual-substitute) are already the
// right shape for stock/open-media/historical APIs -- literal keyword matchers that should never
// see a brand name they can't index and stock policy forbids implying brand impersonation for.
// YouTube is the opposite case: it is a rich, tolerant, brand-aware search engine, and its own
// whole tier exists specifically to find real brand review/ad/commentary content (see
// build/config/youtube_transformative_policy.json) -- searching it with the same brand-stripped
// category terms as Pexels wastes the one provider actually indexed for exactly this content.
// item.youtubeQueries (authored once, video items only, in the active channel plan) carries
// literal subject + content-type terms for this provider only;
// every other provider keeps the existing searchPasses-derived queries unchanged.
//
// logo-dev is a provider-shaped identifier operation (2026-07-29, doc audit): api.logo.dev/search does company-name
// PREFIX matching, not keyword search -- confirmed against docs.logo.dev. The searchPasses queries
// for brand-logo items append "brand logo"/"company mark" suffixes (right for image-tag search,
// wrong here -- they break prefix matching against a company-name index). item.brandName (authored
// once, brand-logo items only) carries the bare, unsuffixed brand name for this provider only.
// Brand-domain lookup is typed by source_query_contract.mjs and is not sent through this keyword
// query shaper.
export function providerQueryJobs(provider, item, searchPasses, {includeGenericStockVideo = true} = {}) {
  if (provider.id === "youtube" && item.visualRole === "narrative-broll") return [];
  if (provider.id === "youtube" && Array.isArray(item.youtubeQueries) && item.youtubeQueries.length) {
    return item.youtubeQueries.map((query, index) => ({ query, queryPass: index + 1, queryRole: "youtube-brand-search" }));
  }
  if (provider.id === "logo-dev" && item.brandName) {
    return [{ query: item.brandName, queryPass: 1, queryRole: "brand-name-prefix-search" }];
  }
  const jobs = searchPasses.flatMap(pass => pass.queries.map(query => ({ query, queryPass: pass.pass, queryRole: pass.role })));
  if (includeGenericStockVideo && GENERIC_STOCK_VIDEO_PROVIDERS.includes(provider.id) && item.visualRole === "narrative-broll") {
    const queries = Array.isArray(item.genericStockVideoQueries) && item.genericStockVideoQueries.length
      ? item.genericStockVideoQueries : genericNarrativeVideoQueries(item);
    jobs.push(...queries.map(query => ({query, queryPass: 1, queryRole: "narrative-stock-context", searchMediaType: "video", resultLimit: GENERIC_STOCK_VIDEO_RESULT_CAP})));
  }
  return jobs;
}

export function validateSearchPasses(item = {}, label = item.name || "media item") {
  const passes = normalizeSearchPasses(item), roles = requiredSearchRoles(item), errors = [];
  if (passes.length !== roles.length) errors.push(`${label}: searchPasses must contain exactly ${roles.length} passes required by ${item.sourcingProfile || "contextual-default"}`);
  for (let index = 0; index < roles.length; index++) {
    const pass = passes[index], role = roles[index];
    if (!pass || pass.pass !== index + 1 || pass.role !== role) { errors.push(`${label}: search pass ${index + 1} must be ${role}`); continue; }
    if (pass.rationale.length < 30) errors.push(`${label}: ${role} pass needs a substantive rationale`);
    if (pass.queries.length < MIN_QUERIES_PER_PASS) errors.push(`${label}: ${role} pass needs at least ${MIN_QUERIES_PER_PASS} distinct queries`);
    for (const query of pass.queries) {
      if (query.length < 12) errors.push(`${label}: query is too short: ${query}`);
      if (PLACEHOLDER.test(query)) errors.push(`${label}: placeholder/generic query is forbidden: ${query}`);
      if (INTERNAL_WORKFLOW_TOKEN.test(query)) errors.push(`${label}: internal workflow tokens are forbidden in provider queries: ${query}`);
      const queryTerms = meaningfulTerms(query);
      if (queryTerms.length < 2) errors.push(`${label}: query needs at least two concrete subject/action terms: ${query}`);
      if (role === "literal-subject") {
        const intentSource = [
          ...(Array.isArray(item.mustShow) ? item.mustShow : []),
          item.visualIntent,
          item.intendedUse,
        ].filter(Boolean).join(" ");
        // A short required subject (e.g. "dog", "cat", 3 letters) has no >=4-char meaningfulTerms,
        // which would otherwise silently skip this check (fail-open) instead of validating against
        // the real, shorter subject word. Fall back to a looser term length rather than bypass it.
        let intentTerms = new Set(meaningfulTerms(intentSource));
        let queryTermsForIntent = queryTerms;
        if (!intentTerms.size) {
          intentTerms = new Set(meaningfulTerms(intentSource, 1));
          queryTermsForIntent = meaningfulTerms(query, 1); // match short subjects at the same term length
        }
        if (intentTerms.size && !queryTermsForIntent.some(term => intentTerms.has(term))) {
          errors.push(`${label}: literal-subject query does not name the required product/subject: ${query}`);
        }
      }
    }
  }
  const all = passes.flatMap(pass => pass.queries.map(query => query.toLowerCase()));
  if (new Set(all).size !== all.length) errors.push(`${label}: query text must be unique across all search passes`);
  if (item.sourcingProfile === "documentary-evidence-first") {
    const intent = item.evidenceIntent || {};
    if (String(intent.factToSupport || "").trim().length < 30) errors.push(`${label}: documentary evidenceIntent.factToSupport must state the exact fact or story beat`);
    if (!Array.isArray(intent.preferredSourceTypes) || intent.preferredSourceTypes.length < 2) errors.push(`${label}: documentary evidenceIntent.preferredSourceTypes needs at least two archival/evidence forms`);
    if (!Array.isArray(intent.storyFunctions) || !intent.storyFunctions.length) errors.push(`${label}: documentary evidenceIntent.storyFunctions must identify hook, setup, proof, transition, turning-point, aftermath, or legacy purpose`);
  }
  return errors;
}

// FIX (2026-07-31): this used to assume every expected provider is queried with the item's plain
// searchPasses queries. Two real dispatch-time behaviors in fetch_history_media.mjs/providerQueryJobs
// break that assumption -- youtube uses item.youtubeQueries (brand-aware terms, not the stripped
// searchPasses text) and logo-dev uses the bare item.brandName -- so expectedAttempts previously
// generated tuples that could never match a real attempt for either provider. Dormant until today:
// this only executes for a documented-miss item, and no prior episode had ever reached one with
// youtube/logo-dev in its expected-provider set. Route through the SAME providerQueryJobs() dispatch
// uses, per provider id, so the expected query text always matches what was actually queried.
export function expectedAttempts(record = {}) {
  const passes = normalizeSearchPasses(record);
  return (record.expectedProviders || []).flatMap(providerId =>
    providerQueryJobs({ id: providerId }, record, passes).map(job => ({ provider: providerId, role: job.queryRole, query: job.query }))
  );
}

export function attemptCoverageErrors(record = {}, label = record.name || "media item") {
  const errors = [];
  for (const expected of expectedAttempts(record)) {
    // Match on provider+query+role only, not queryPass: a media-type-fallback attempt (queried
    // because a documented-miss/gap item widened into an adjacent mediaType, e.g. video candidates
    // for an image-tier beat) retags queryPass with a "-mediatype-fallback-<type>" string suffix at
    // dispatch time (fetch_history_media.mjs), which never equals the plain numeric pass here. The
    // query text and role are already the real, provider-shaped evidence of what was searched; the
    // pass number is bookkeeping, not proof of exhaustion.
    const attempt = (record.providersAttempted || []).find(row => row.provider === expected.provider && row.query === expected.query && row.queryRole === expected.role);
    if (!attempt) errors.push(`${label}: provider/query not attempted: ${expected.provider} :: ${expected.role} :: ${expected.query}`);
    else if (attempt.status !== "ok" && record.outcome !== "selected") errors.push(`${label}: provider/query failed: ${expected.provider} :: ${expected.role} :: ${expected.query}`);
  }
  return errors;
}

function validateSupervisorTerminalProof(miss = {}, label, {root, episode, currentBatchHash} = {}) {
  const ref = miss.exhaustion?.supervisorTerminalProof;
  if (!ref) return {valid: false, errors: []};
  const errors = [];
  if (!root || !episode || !currentBatchHash) return {valid: false, errors: [`${label}: supervisor terminal proof validation requires root, episode, and current batch identity` ]};
  const attestationPath = String(ref.attestationPath || "");
  const absolute = path.resolve(root, attestationPath);
  if (!attestationPath || absolute === root || !absolute.startsWith(`${path.resolve(root)}${path.sep}`) || !fs.existsSync(absolute)) {
    return {valid: false, errors: [`${label}: supervisor terminal proof path is missing or outside the project root`]};
  }
  let attestation;
  try { attestation = JSON.parse(fs.readFileSync(absolute, "utf8")); }
  catch { return {valid: false, errors: [`${label}: supervisor terminal proof is unreadable`]}; }
  const sha256 = crypto.createHash("sha256").update(fs.readFileSync(absolute)).digest("hex");
  if (sha256 !== ref.attestationSha256) errors.push(`${label}: supervisor terminal proof hash changed`);
  const attestedNames = (Array.isArray(attestation?.gaps) ? attestation.gaps : []).map(row => String(row?.name || "")).filter(Boolean);
  if (!attestedNames.includes(String(label))) errors.push(`${label}: supervisor terminal proof does not name this allocation`);
  if (String(ref.episode || "").toUpperCase() !== String(episode).toUpperCase() ||
      String(attestation?.episode || "").toUpperCase() !== String(episode).toUpperCase()) {
    errors.push(`${label}: supervisor terminal proof episode changed`);
  }
  if (ref.resultingBatchHash !== currentBatchHash) errors.push(`${label}: supervisor terminal proof is not bound to the current post-ladder candidate batch`);
  const scope = validateTerminalReviewAttestation({
    attestation,
    currentNames: attestedNames,
    episode: ref.episode,
    batchHash: ref.proofBatchHash,
    gapSha256: ref.proofGapSha256,
  });
  if (!scope.valid) errors.push(`${label}: supervisor terminal proof no longer proves bounded exhausted widening`);
  if (ref.proofBatchHash !== attestation?.batchHash || ref.proofGapSha256 !== attestation?.gapSha256) {
    errors.push(`${label}: supervisor terminal proof source identities changed`);
  }
  return {valid: errors.length === 0, errors};
}

export function validateExhaustionAttestation(miss = {}, record = {}, label = record.name || "media item", context = {}) {
  const exhaustion = miss.exhaustion || {};
  const coverageErrors = attemptCoverageErrors(record, label);
  const requiredRoles = requiredSearchRoles(record);
  const passReviews = exhaustion.passReviews && typeof exhaustion.passReviews === "object" && !Array.isArray(exhaustion.passReviews)
    ? exhaustion.passReviews
    : {};
  const declaredRoles = Object.keys(passReviews).sort();
  const rolesMatch = JSON.stringify(declaredRoles) === JSON.stringify([...requiredRoles].sort());
  const terminal = validateSupervisorTerminalProof(miss, label, context);
  const terminalProofSupplied = Boolean(exhaustion.supervisorTerminalProof);
  const errors = terminalProofSupplied ? terminal.errors : [];
  if (terminal.valid) {
    // A supervisor proof closes the bounded recovery budget, not every provider/query tuple.
    // Preserve that distinction as explicit, checkable data rather than promoting the miss to a
    // false all-providers-exhausted claim.
    if (exhaustion.allConfiguredProvidersAttempted !== (coverageErrors.length === 0))
      errors.push(`${label}: allConfiguredProvidersAttempted does not match current provider/query evidence`);
    if (exhaustion.noRelevantCandidateAfterAllPasses !== (coverageErrors.length === 0))
      errors.push(`${label}: noRelevantCandidateAfterAllPasses does not match current provider/query evidence`);
    if (exhaustion.coverageComplete !== (coverageErrors.length === 0) ||
        JSON.stringify(exhaustion.coverageGaps || []) !== JSON.stringify(coverageErrors))
      errors.push(`${label}: bounded-proof coverage record differs from current provider/query evidence`);
    if (!rolesMatch || requiredRoles.some(role => passReviews[role] !== (coverageErrors.length === 0)))
      errors.push(label + ": bounded-proof passReviews must truthfully reflect provider/query coverage");
  } else {
    errors.push(...coverageErrors);
    for (const field of ["allConfiguredProvidersAttempted", "noRelevantCandidateAfterAllPasses"]) {
      if (exhaustion[field] !== true) errors.push(`${label}: miss exhaustion.${field} must be true`);
    }
    const passReviews = exhaustion.passReviews && typeof exhaustion.passReviews === "object" && !Array.isArray(exhaustion.passReviews) ? exhaustion.passReviews : {};
    if (!rolesMatch) errors.push(label + ": miss exhaustion.passReviews must name exactly the current required search roles");
    for (const role of requiredRoles) if (passReviews[role] !== true) errors.push(label + ": miss exhaustion.passReviews." + role + " must be true");
  }
  if (String(miss.contextualSubstituteRationale || "").trim().length < 40) errors.push(`${label}: miss needs a substantive contextualSubstituteRationale`);
  return errors;
}
