import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {isDesignedCandidateId} from "./designed_candidate.mjs";

const own = (value, key) => value !== null && typeof value === "object" && Object.hasOwn(value, key);
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const lexical = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const fail = (code, message) => { throw Object.assign(new Error(message), {code}); };
const stableValue = value => Array.isArray(value) ? value.map(stableValue) : isObject(value)
  ? Object.fromEntries(Object.keys(value).sort(lexical).map(key => [key, stableValue(value[key])])) : value;
const stableJson = value => JSON.stringify(stableValue(value));
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const policyHashFor = value => `sha256:${sha256(stableJson(value))}`;
const channelKey = profile => String(profile?.channelId || profile?.channel_id || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const readJson = (root, relative, label) => {
  const file = path.join(root, ...relative.split("/"));
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { fail("PLATFORM_COMPLIANCE_MISSING", `${label} is unavailable: ${error.message}`); }
};

function deepMerge(base, override) {
  const result = isObject(base) ? structuredClone(base) : {};
  for (const [key, value] of Object.entries(isObject(override) ? override : {}))
    result[key] = isObject(value) && isObject(result[key]) ? deepMerge(result[key], value) : structuredClone(value);
  return result;
}

/** Resolve the explicit channel policy and prove it matches the protected channel lock. */
export function loadPlatformCompliance({root = process.cwd(), profile = {}} = {}) {
  const channelId = channelKey(profile);
  const source = readJson(root, "build/config/platform_compliance_policy.json", "platform compliance policy");
  if (!channelId || !isObject(source?.byChannel) || !own(source.byChannel, channelId))
    fail("PLATFORM_COMPLIANCE_MISSING", `channel ${channelId || "(missing)"} has no explicit platform compliance policy`);
  const policy = deepMerge(source.defaults, source.byChannel[channelId]);
  const policyHash = policyHashFor(policy);
  const lockFile = readJson(root, "build/config/platform_compliance_locks.json", "platform compliance locks");
  const lock = lockFile?.locks?.[channelId];
  if (lockFile.schemaVersion !== 1 || !isObject(lock) || lock.policyHash !== policyHash)
    fail("PLATFORM_COMPLIANCE_LOCK_MISMATCH", `resolved ${channelId} platform compliance policy differs from its protected lock`);
  return {policy, policyHash, channelId};
}

const asRows = value => Array.isArray(value) ? value : Array.isArray(value?.items) ? value.items : Array.isArray(value?.candidates) ? value.candidates : [];
const candidateIndex = value => new Map(asRows(value).filter(row => row?.candidateId).map(row => [row.candidateId, row]));
const normalizeCategory = value => String(value || "").trim().toLowerCase();
const ORIGINAL_CATEGORIES = new Set([
  "map", "maps", "data", "chart", "model3d", "3d", "threedimensional", "annotation", "annotationoverrealmedia",
  "callout", "lower-third", "lowerthird", "document", "treatment-over-real", "catalog", "catalog-treatment",
]);
function categoryFor(registry, treatmentId) {
  const catalog = registry?.treatments ?? registry?.categories?.treatments ?? registry?.treatmentCategories?.treatments ?? registry;
  if (Array.isArray(catalog)) return catalog.find(row => row?.id === treatmentId || row?.treatmentId === treatmentId)?.category ?? null;
  if (isObject(catalog)) return catalog[treatmentId]?.category ?? null;
  return null;
}
const treatmentIsOriginal = (registry, treatmentId) => String(treatmentId || "").startsWith("catalog:") || ORIGINAL_CATEGORIES.has(normalizeCategory(categoryFor(registry, treatmentId)).replaceAll(" ", ""));
const generatedTypes = new Set(["ai-reconstruction", "generated-photoreal", "altered-real-footage", "ai-music-main-focus", "generated", "generated-media"]);
function providerFor(candidate) {
  return String(candidate?.providerId || candidate?.recipe?.providerId || candidate?.transferRecipe?.providerId || candidate?.provenance?.providerId || "").trim().toLowerCase();
}
function isGenerated(candidate) {
  const sourceType = String(candidate?.sourceType || candidate?.source_type || "").trim().toLowerCase();
  const provider = providerFor(candidate);
  return candidate?.generated === true || candidate?.rights?.status === "SYNTHETIC" || generatedTypes.has(sourceType) || /(?:^|[-_])generated(?:$|[-_])/.test(sourceType) || /(?:^|[-_])generated(?:$|[-_])/.test(provider);
}
function isThirdParty(candidate, candidateId) {
  if (isDesignedCandidateId(candidateId) || candidate?.mediaType === "designed" || candidate?.kind === "designed") return false;
  const provider = providerFor(candidate);
  return !["designed", "owned-library", "ai33"].includes(provider) && !isGenerated(candidate);
}
const sourceItem = candidate => candidate?.sourceItemKey ?? candidate?.providerItemId ?? candidate?.itemId ?? candidate?.providerRecordId ?? candidate?.sourceUrl ?? candidate?.candidateId ?? null;
const uploader = candidate => candidate?.uploaderKey ?? candidate?.uploaderId ?? candidate?.uploader ?? candidate?.ownerKey ?? candidate?.owner ??
  candidate?.providerMetadata?.uploaderId ?? candidate?.providerMetadata?.uploader ?? candidate?.providerMetadata?.channelId ?? candidate?.providerMetadata?.channelTitle ?? candidate?.providerMetadata?.channelName ?? candidate?.providerMetadata?.collectionId ?? candidate?.providerMetadata?.collectionTitle ??
  candidate?.transferRecipe?.providerMetadata?.uploaderId ?? candidate?.transferRecipe?.providerMetadata?.uploader ?? candidate?.transferRecipe?.providerMetadata?.channelId ?? candidate?.transferRecipe?.providerMetadata?.channelTitle ?? candidate?.transferRecipe?.providerMetadata?.channelName ?? candidate?.transferRecipe?.providerMetadata?.collectionId ?? candidate?.transferRecipe?.providerMetadata?.collectionTitle ?? null;
const sourceTypeFor = candidate => candidate?.sourceType ?? candidate?.source_type ?? (isGenerated(candidate) ? "generated" : null);
const validInterval = row => Number.isFinite(Number(row?.startMs)) && Number.isFinite(Number(row?.endMs)) && Number(row.endMs) > Number(row.startMs);
const duration = row => Math.max(0, Number(row.endMs) - Number(row.startMs));

function makeSegment({startMs, endMs, candidateId, treatmentId, candidate, registry, sourceType} = {}) {
  const designed = isDesignedCandidateId(candidateId) || candidate?.mediaType === "designed" || candidate?.kind === "designed";
  return {
    startMs: Number(startMs), endMs: Number(endMs),
    origin: isThirdParty(candidate || {}, candidateId) ? "third-party" : "original",
    sourceItemKey: sourceItem(candidate || {}), uploaderKey: uploader(candidate || {}),
    hasOriginalElement: designed || treatmentIsOriginal(registry, treatmentId),
    sourceType: sourceType ?? sourceTypeFor(candidate || {}), generated: isGenerated(candidate || {}),
  };
}
function flagOriginalOverlaps(segments) {
  const original = segments.filter(row => row.hasOriginalElement && validInterval(row));
  return segments.map(row => ({...row, hasOriginalElement: row.hasOriginalElement || original.some(item => item !== row && item.startMs < row.endMs && item.endMs > row.startMs)}));
}

/** Project the P07 allocation and resolved overlays into timed source segments. */
export function segmentsFromAllocation({allocation, candidates, overlays, registry} = {}) {
  const byId = candidateIndex(candidates), segments = [];
  for (const beat of allocation?.beats || []) {
    const candidate = byId.get(beat.candidateId) || (isDesignedCandidateId(beat.candidateId) ? {candidateId: beat.candidateId, mediaType: "designed"} : {});
    segments.push(makeSegment({startMs: beat.wordStartMs ?? beat.startMs, endMs: beat.wordEndMs ?? beat.endMs, candidateId: beat.candidateId, treatmentId: beat.treatmentId, candidate, registry}));
  }
  for (const overlay of overlays?.overlays || []) {
    const candidateId = overlay.selectedCandidateId || overlay.candidateId;
    const candidate = byId.get(candidateId) || (isDesignedCandidateId(candidateId) ? {candidateId, mediaType: "designed"} : {});
    segments.push(makeSegment({startMs: overlay.wordStartMs ?? overlay.startMs, endMs: overlay.wordEndMs ?? overlay.endMs, candidateId, treatmentId: overlay.treatmentId, candidate, registry}));
  }
  // Fail closed: a timed row that cannot be measured would silently drop out of every originality limit.
  if (segments.some(row => !validInterval(row))) throw Object.assign(new TypeError("P07 allocation/overlay row lacks measurable word timing"), {code: "MISSING_FIELD"});
  return flagOriginalOverlaps(segments.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs));
}

/** Project P10 graph nodes through their materialized asset provenance. */
export function segmentsFromGraph({graph, manifest, registry} = {}) {
  const assets = new Map(asRows(manifest?.assets || manifest).map(row => [row.assetId, row]));
  const segments = [];
  for (const node of graph?.nodes || []) {
    if (node.kind && node.kind !== "visual") continue;
    const asset = assets.get(node.assetId) || {};
    const candidateId = asset.candidateId || node.candidateId || null;
    const candidate = asset.candidate || asset.item || asset;
    const source = {
      ...candidate,
      providerId: candidate.providerId || asset.recipe?.providerId || asset.providerId,
      providerItemId: candidate.providerItemId || asset.recipe?.providerItemId || asset.providerItemId,
      sourceItemKey: candidate.sourceItemKey || asset.sourceItemKey,
      uploaderKey: candidate.uploaderKey || asset.uploaderKey,
      sourceType: candidate.sourceType || asset.sourceType,
      generated: candidate.generated === true || asset.generated === true,
      kind: candidate.kind || asset.kind,
      mediaType: candidate.mediaType || asset.mediaType,
    };
    segments.push(makeSegment({startMs: node.wordStartMs ?? Number(node.startSec) * 1000, endMs: node.wordEndMs ?? Number(node.endSec) * 1000,
      candidateId, treatmentId: node.treatmentId, candidate: source, registry, sourceType: source.sourceType}));
  }
  if (segments.some(row => !validInterval(row))) throw Object.assign(new TypeError("P10 graph visual node lacks measurable timing"), {code: "MISSING_FIELD"});
  return flagOriginalOverlaps(segments.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs));
}

/** Convert aligned narration words into merged spoken intervals, bridging gaps up to 600 ms. */
export function narrationSpans(alignment) {
  const words = Array.isArray(alignment) ? alignment : alignment?.words || alignment?.wordSpans || alignment?.spans || alignment?.items || alignment?.beatWordSpans || [];
  const rows = words.filter(validInterval).map(row => ({startMs: Number(row.startMs), endMs: Number(row.endMs)})).sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const merged = [];
  for (const row of rows) {
    const last = merged.at(-1);
    if (last && row.startMs - last.endMs <= 600) last.endMs = Math.max(last.endMs, row.endMs);
    else merged.push({...row});
  }
  return merged;
}

function mergeIntervals(intervals, {bridgeMs = 0} = {}) {
  const sorted = intervals.filter(validInterval).map(row => ({startMs: Number(row.startMs), endMs: Number(row.endMs)})).sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const merged = [];
  for (const row of sorted) {
    const last = merged.at(-1);
    if (last && row.startMs <= last.endMs + bridgeMs) last.endMs = Math.max(last.endMs, row.endMs);
    else merged.push({...row});
  }
  return merged;
}
const unionDuration = intervals => mergeIntervals(intervals).reduce((sum, row) => sum + duration(row), 0);
function subtractIntervals(interval, covers) {
  let pieces = [{startMs: interval.startMs, endMs: interval.endMs}];
  for (const cover of covers) {
    const next = [];
    for (const piece of pieces) {
      if (cover.endMs <= piece.startMs || cover.startMs >= piece.endMs) next.push(piece);
      else {
        if (cover.startMs > piece.startMs) next.push({startMs: piece.startMs, endMs: cover.startMs});
        if (cover.endMs < piece.endMs) next.push({startMs: cover.endMs, endMs: piece.endMs});
      }
    }
    pieces = next;
  }
  return pieces.filter(validInterval);
}
function shareViolation(violations, rule, actual, limit, atMs = 0, minimum = false) {
  if (minimum ? actual < limit : actual > limit) violations.push({rule, actual, limit, atMs});
}

/** Measure source concentration, original elements, narration coverage and quotation share. */
export function assessOriginality({segments = [], narration = [], runtimeMs, quotedWordShare = 0, policy = {}} = {}) {
  const rules = policy.originality || policy;
  const runtime = Number(runtimeMs);
  const timed = segments.filter(validInterval).map(row => ({...row, startMs: Number(row.startMs), endMs: Number(row.endMs)})).sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const thirdParty = timed.filter(row => row.origin === "third-party");
  const violations = [];
  for (const row of thirdParty) if (duration(row) > rules.maxThirdPartyShotMs) violations.push({rule: "maxThirdPartyShotMs", actual: duration(row), limit: rules.maxThirdPartyShotMs, atMs: row.startMs});

  const noOriginal = thirdParty.filter(row => row.hasOriginalElement !== true);
  const runs = [];
  for (const row of noOriginal) {
    const last = runs.at(-1);
    if (last && row.startMs <= last.endMs) last.endMs = Math.max(last.endMs, row.endMs);
    else runs.push({startMs: row.startMs, endMs: row.endMs});
  }
  for (const row of runs) if (duration(row) > rules.maxThirdPartyRunMs) violations.push({rule: "maxThirdPartyRunMs", actual: duration(row), limit: rules.maxThirdPartyRunMs, atMs: row.startMs});

  const originalDuration = unionDuration(timed.filter(row => row.hasOriginalElement === true));
  const originalShare = runtime > 0 ? originalDuration / runtime : 0;
  shareViolation(violations, "minOriginalElementShare", originalShare, rules.minOriginalElementShare, 0, true);

  const speech = mergeIntervals((Array.isArray(narration) ? narration : narrationSpans(narration))
    .map(row => ({startMs: Math.max(0, Number(row.startMs)), endMs: Math.min(runtime, Number(row.endMs))})).filter(validInterval));
  const unnarrated = mergeIntervals(thirdParty.flatMap(row => subtractIntervals(row, speech)));
  for (const row of unnarrated) if (duration(row) > rules.maxUnnarratedThirdPartyMs) violations.push({rule: "maxUnnarratedThirdPartyMs", actual: duration(row), limit: rules.maxUnnarratedThirdPartyMs, atMs: row.startMs});

  const narrationDuration = unionDuration(speech);
  const narrationCoverage = runtime > 0 ? narrationDuration / runtime : 0;
  shareViolation(violations, "minNarrationCoverage", narrationCoverage, rules.minNarrationCoverage, 0, true);

  for (const [rule, field] of [["maxSourceItemShare", "sourceItemKey"], ["maxSourceUploaderShare", "uploaderKey"]]) {
    const grouped = new Map();
    for (const row of thirdParty) {
      const key = row[field];
      if (key === null || key === undefined || String(key) === "") continue;
      if (!grouped.has(String(key))) grouped.set(String(key), []);
      grouped.get(String(key)).push(row);
    }
    for (const [key, rows] of grouped) {
      const share = runtime > 0 ? unionDuration(rows) / runtime : 0;
      if (share > rules[rule]) violations.push({rule, actual: share, limit: rules[rule], atMs: Math.min(...rows.map(row => row.startMs)), sourceKey: key});
    }
  }

  const quotedShare = Number.isFinite(Number(quotedWordShare)) ? Number(quotedWordShare) : 0;
  shareViolation(violations, "maxQuotedNarrationShare", quotedShare, rules.maxQuotedNarrationShare, 0);
  return {violations};
}

const tokenWords = value => String(value || "").toLocaleLowerCase("en-GB").match(/[\p{L}\p{N}]+/gu) || [];
const treatmentIdOf = value => typeof value === "string" ? value : value?.treatmentId || value?.id || value?.value || "";
const ngrams = (values, n) => {
  const rows = values.filter(Boolean);
  if (!Number.isInteger(n) || n < 1 || rows.length < n) return [];
  return Array.from({length: rows.length - n + 1}, (_, index) => rows.slice(index, index + n).join(" "));
};
const jaccard = (left, right) => {
  const a = new Set(left || []), b = new Set(right || []), union = new Set([...a, ...b]);
  if (!union.size) return 0;
  let common = 0;
  for (const item of a) if (b.has(item)) common++;
  return common / union.size;
};
const normalizeThumbnail = value => String(value || "").replace(/\s+/g, " ").trim().toLocaleLowerCase("en-GB");

/** Build the stable cross-episode comparison signature. */
export function episodeSignature({treatmentSequence = [], title = "", scriptText = "", thumbnailTexts = [], policy = {}} = {}) {
  const rules = policy.templating || policy;
  const policyWords = tokenWords(scriptText);
  const scriptNgramRows = ngrams(policyWords, rules.scriptNgram ?? 8).map(value => sha256(value));
  const treatments = treatmentSequence.map(treatmentIdOf);
  const treatmentNgramRows = ngrams(treatments, rules.treatmentNgram ?? 4);
  return {
    treatmentNgrams: treatmentNgramRows,
    titleTokens: [...new Set(tokenWords(title).filter(word => word.length >= 3))],
    scriptNgrams: scriptNgramRows,
    thumbnailTexts: (Array.isArray(thumbnailTexts) ? thumbnailTexts : [thumbnailTexts]).map(value => String(value ?? "")),
  };
}

/** Reject repeated treatment/title/script patterns and duplicate thumbnail copy. */
export function assessTemplating({signature = {}, priorSignatures = [], policy = {}} = {}) {
  const rules = policy.templating || policy;
  const compareCount = Math.max(0, Number(rules.compareLastEpisodes) || 0);
  const priors = compareCount ? priorSignatures.slice(-compareCount) : [];
  const violations = [];
  for (const prior of priors) {
    const treatmentSimilarity = jaccard(signature.treatmentNgrams, prior.treatmentNgrams);
    if (treatmentSimilarity > rules.maxTreatmentSequenceJaccard) violations.push({rule: "maxTreatmentSequenceJaccard", actual: treatmentSimilarity, limit: rules.maxTreatmentSequenceJaccard, atMs: null});
    const titleSimilarity = jaccard(signature.titleTokens, prior.titleTokens);
    if (titleSimilarity > rules.maxTitleTokenJaccard) violations.push({rule: "maxTitleTokenJaccard", actual: titleSimilarity, limit: rules.maxTitleTokenJaccard, atMs: null});
  }
  const currentScript = new Set(signature.scriptNgrams || []);
  const previousScript = new Set(priors.flatMap(prior => prior.scriptNgrams || []));
  const overlap = currentScript.size ? [...currentScript].filter(item => previousScript.has(item)).length / currentScript.size : 0;
  if (overlap > rules.maxScriptNgramOverlap) violations.push({rule: "maxScriptNgramOverlap", actual: overlap, limit: rules.maxScriptNgramOverlap, atMs: null});
  if (rules.distinctThumbnailText !== false) {
    const seen = new Set(priors.flatMap(prior => (prior.thumbnailTexts || []).map(normalizeThumbnail)).filter(Boolean));
    const repeated = (signature.thumbnailTexts || []).find(value => seen.has(normalizeThumbnail(value)));
    if (repeated !== undefined) violations.push({rule: "distinctThumbnailText", actual: String(repeated), limit: "distinct from prior episodes", atMs: null});
  }
  return {violations};
}

function audioMarksAiMusicFocus(audioPlan) {
  if (audioPlan?.aiMusicMainFocus === true || audioPlan?.mainFocus === "ai-music-main-focus" || audioPlan?.music?.mainFocus === true || audioPlan?.musicFocus?.mainFocus === true) return true;
  const rows = [...(audioPlan?.tracks || []), ...(audioPlan?.cues || []), ...(audioPlan?.music ? [audioPlan.music] : []), ...(audioPlan?.musicFocus ? [audioPlan.musicFocus] : [])];
  return rows.some(row => row?.sourceType === "ai-music-main-focus" || row?.mainFocus === true && (row?.providerId === "ai33" || row?.generated === true));
}

/** Determine synthetic disclosure metadata from visual sources and music focus. */
export function syntheticDisclosure({segments = [], audioPlan = {}, policy = {}} = {}) {
  const settings = policy.synthetic || policy;
  const discloseWhen = new Set(settings.discloseWhen || []);
  const reasons = [];
  for (const segment of segments) {
    const sourceType = String(segment?.sourceType || "");
    if (discloseWhen.has(sourceType)) reasons.push(sourceType);
    else if (segment?.generated === true && discloseWhen.has("generated")) reasons.push("generated");
  }
  if (audioMarksAiMusicFocus(audioPlan) && discloseWhen.has("ai-music-main-focus")) reasons.push("ai-music-main-focus");
  const uniqueReasons = [...new Set(reasons)];
  const reconstructive = uniqueReasons.some(reason => ["ai-reconstruction", "generated-photoreal", "altered-real-footage"].includes(reason));
  const lines = [settings.descriptionLines?.narration].filter(value => typeof value === "string" && value.length > 0);
  if (reconstructive && typeof settings.descriptionLines?.reconstruction === "string" && settings.descriptionLines.reconstruction.length > 0)
    lines.push(settings.descriptionLines.reconstruction);
  return {containsSyntheticMedia: uniqueReasons.length > 0, reasons: uniqueReasons, descriptionLines: lines};
}

const escapeRegex = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const containsWholeWord = (text, term) => {
  const phrase = escapeRegex(term).replace(/\s+/g, "\\s+");
  return new RegExp(`(?<![\\p{L}\\p{N}_])${phrase}(?![\\p{L}\\p{N}_])`, "iu").test(String(text || ""));
};
const BUILT_IN_PROFANITY = ["fuck", "shit", "bitch", "cunt", "asshole", "bastard", "damn"];

/** Check forbidden packaging language and prove each source-backed thumbnail is in the cut. */
export function assessPackaging({title = "", description = "", tags = [], thumbnailTexts = [], thumbnailSourceHashes = [], cutAssetHashes = [], policy = {}} = {}) {
  const rules = policy.sensitive || policy;
  const packaging = policy.packaging || policy;
  const descriptionFirstLine = String(description || "").split(/\r?\n/, 1)[0];
  const fields = [title, descriptionFirstLine, ...(Array.isArray(tags) ? tags : [tags]), ...(Array.isArray(thumbnailTexts) ? thumbnailTexts : [thumbnailTexts])];
  const violations = [];
  for (const term of rules.titleThumbnailForbiddenTerms || []) {
    if (fields.some(value => containsWholeWord(value, term))) violations.push({rule: "titleThumbnailForbiddenTerms", actual: term, limit: "absent from title, first description line, tags, and thumbnail text", atMs: null});
  }
  if (rules.profanity === "none") {
    for (const term of BUILT_IN_PROFANITY) {
      if (fields.some(value => containsWholeWord(value, term))) violations.push({rule: "profanity", actual: term, limit: "none", atMs: null});
    }
  }
  if (packaging.thumbnailSourceMustAppearInCut) {
    const cut = new Set((cutAssetHashes || []).map(value => String(value).toLowerCase()));
    for (const hash of thumbnailSourceHashes || []) if (!cut.has(String(hash).toLowerCase()))
      violations.push({rule: "thumbnailSourceMustAppearInCut", actual: hash, limit: "source hash present in final cut", atMs: null});
  }
  return {violations};
}

/** Bind all assessments into the hash-addressed, fail-closed P12 receipt shape. */
export function complianceReceipt({episodeId, runId, policyHash, policy = {}, originality, templating, synthetic, syntheticDisclosure: syntheticResult, packaging, checks = []} = {}) {
  const disclosure = synthetic || syntheticResult || {};
  const assessments = [originality, templating, packaging].filter(Boolean);
  const rows = [...checks];
  for (const assessment of assessments) for (const violation of assessment.violations || [])
    rows.push({rule: violation.rule, status: "FAIL", actual: violation.actual, limit: violation.limit});
  const normalizedChecks = rows.map(row => ({
    rule: String(row.rule), status: row.status === "FAIL" ? "FAIL" : "PASS",
    actual: row.actual ?? null, limit: row.limit ?? null,
  }));
  const body = {
    schemaVersion: "PlatformComplianceReceiptV1", episodeId, runId, policyHash,
    checks: normalizedChecks,
    containsSyntheticMedia: disclosure.containsSyntheticMedia === true,
    syntheticReasons: Array.isArray(disclosure.reasons) ? disclosure.reasons : [],
    madeForKids: policy.audience?.madeForKids === true,
    descriptionLines: Array.isArray(disclosure.descriptionLines) ? disclosure.descriptionLines : [],
    status: normalizedChecks.some(row => row.status === "FAIL") ? "FAIL" : "PASS",
  };
  return {...body, receiptHash: `sha256:${sha256(stableJson(body))}`};
}
