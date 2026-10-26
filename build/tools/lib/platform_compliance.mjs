import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {isDesignedCandidateId} from "./designed_candidate.mjs";
import {assessFreshnessGate} from "./channel_freshness.mjs";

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
function categoryFor(registry, treatmentId) {
  const catalog = registry?.treatments ?? registry?.categories?.treatments ?? registry?.treatmentCategories?.treatments ?? registry;
  if (Array.isArray(catalog)) return catalog.find(row => row?.id === treatmentId || row?.treatmentId === treatmentId)?.category ?? null;
  if (isObject(catalog)) return catalog[treatmentId]?.category ?? null;
  return null;
}
const generatedTypes = new Set(["ai-reconstruction", "generated-photoreal", "altered-real-footage", "ai-music-main-focus", "generated", "generated-media"]);
function providerFor(candidate) {
  return String(candidate?.providerId || candidate?.recipe?.providerId || candidate?.transferRecipe?.providerId || candidate?.provenance?.providerId || "").trim().toLowerCase();
}
function isGenerated(candidate) {
  const sourceType = String(candidate?.sourceType || candidate?.source_type || "").trim().toLowerCase();
  const provider = providerFor(candidate);
  return candidate?.generated === true || candidate?.rights?.status === "SYNTHETIC" || generatedTypes.has(sourceType) || /(?:^|[-_])generated(?:$|[-_])/.test(sourceType) || /(?:^|[-_])generated(?:$|[-_])/.test(provider);
}
const sourceItem = candidate => candidate?.sourceItemKey ?? candidate?.providerItemId ?? candidate?.itemId ?? candidate?.providerRecordId ?? candidate?.sourceUrl ?? candidate?.candidateId ?? null;
const uploader = candidate => candidate?.uploaderKey ?? candidate?.uploaderId ?? candidate?.uploader ?? candidate?.ownerKey ?? candidate?.owner ??
  candidate?.providerMetadata?.uploaderId ?? candidate?.providerMetadata?.uploader ?? candidate?.providerMetadata?.channelId ?? candidate?.providerMetadata?.channelTitle ?? candidate?.providerMetadata?.channelName ?? candidate?.providerMetadata?.collectionId ?? candidate?.providerMetadata?.collectionTitle ??
  candidate?.transferRecipe?.providerMetadata?.uploaderId ?? candidate?.transferRecipe?.providerMetadata?.uploader ?? candidate?.transferRecipe?.providerMetadata?.channelId ?? candidate?.transferRecipe?.providerMetadata?.channelTitle ?? candidate?.transferRecipe?.providerMetadata?.channelName ?? candidate?.transferRecipe?.providerMetadata?.collectionId ?? candidate?.transferRecipe?.providerMetadata?.collectionTitle ?? null;
const sourceTypeFor = candidate => candidate?.sourceType ?? candidate?.source_type ?? (isGenerated(candidate) ? "generated" : null);
const validInterval = row => Number.isFinite(Number(row?.startMs)) && Number.isFinite(Number(row?.endMs)) && Number(row.endMs) > Number(row.startMs);
const duration = row => Math.max(0, Number(row.endMs) - Number(row.startMs));

const normalizedKind = value => String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Resolve the versioned, auditable content-class table. Unknown classes never receive a default. */
export function loadComplianceContentClasses({root = process.cwd()} = {}) {
  const table = readJson(root, "build/config/compliance_content_classes.json", "compliance content classes");
  if (table.schemaVersion !== 1 || !Array.isArray(table.classes) || !table.classes.length || table.providerOrigins !== undefined && !isObject(table.providerOrigins))
    fail("PLATFORM_COMPLIANCE_CONTENT_CLASS_INVALID", "compliance content-class table is missing or malformed");
  if (Object.values(table.providerOrigins || {}).some(origin => !["third-party", "original", "generated"].includes(origin)))
    fail("PLATFORM_COMPLIANCE_CONTENT_CLASS_INVALID", "content-class provider origin mapping is malformed");
  const byName = new Map();
  for (const row of table.classes) {
    if (!row || typeof row.kind !== "string" || !row.kind || !["third-party", "original", "generated"].includes(row.origin) ||
        typeof row.originalElement !== "boolean" || typeof row.originalElementCondition !== "string" || !row.originalElementCondition ||
        typeof row.disclosureClass !== "string" || !row.disclosureClass || !["visual", "audio"].includes(row.projectionScope) || typeof row.basis !== "string" || !row.basis.trim() ||
        row.aliases !== undefined && (!Array.isArray(row.aliases) || row.aliases.some(alias => typeof alias !== "string" || !alias.trim())))
      fail("PLATFORM_COMPLIANCE_CONTENT_CLASS_INVALID", "a compliance content-class row is malformed");
    if (row.originalElement && row.originalElementCondition !== "bound-evidence-slots-present")
      fail("PLATFORM_COMPLIANCE_CONTENT_CLASS_INVALID", `content class ${row.kind} has an unsupported original-element condition`);
    if (!row.originalElement && !["none", "never"].includes(row.originalElementCondition))
      fail("PLATFORM_COMPLIANCE_CONTENT_CLASS_INVALID", `content class ${row.kind} has an unsupported non-original condition`);
    for (const name of [row.kind, ...(row.aliases || [])]) {
      const key = normalizedKind(name);
      if (!key || byName.has(key)) fail("PLATFORM_COMPLIANCE_CONTENT_CLASS_INVALID", `content-class name ${name} is empty or duplicated`);
      byName.set(key, row);
    }
  }
  return {table, byName};
}

function hasBoundEvidenceSlots(values = []) {
  const hasBoundRow = value => Array.isArray(value) ? value.some(hasBoundRow) : isObject(value)
    ? ["evidenceRef", "sourceEvidence", "sourceEvidenceSha256", "sourceId", "claimRef", "claimId", "sourceRef", "bound"].some(key => Boolean(value[key]))
    : typeof value === "string" && value.trim().length > 0;
  const hasSourceIds = value => Array.isArray(value) ? value.some(hasSourceIds) : isObject(value)
    ? Object.values(value).some(hasSourceIds) : typeof value === "string" && value.trim().length > 0;
  const hasDataValueBinding = value => isObject(value) && /^[a-f0-9]{64}$/i.test(String(value.dataValueSetHash || "")) &&
    Array.isArray(value.valueIds) && value.valueIds.length > 0 && value.valueIds.every(id => typeof id === "string" && id.trim().length > 0);
  const keys = ["boundEvidenceSlots", "evidenceRefs", "claimRefs", "claimRef", "textSourceRef", "dataSourceRef", "sourceEvidence", "boundEvidence", "dataValueBinding"];
  const sourceKeys = ["catalogSlotBindingSources", "slotBindingSources"];
  const hasBoundReferences = value => isObject(value) && keys.some(key => hasBoundRow(value[key]));
  return values.some(value => isObject(value) && (hasBoundReferences(value) || hasDataValueBinding(value.dataValueBinding) ||
    sourceKeys.some(key => hasSourceIds(value[key])) ||
    isObject(value.complianceEvidence) && (hasBoundReferences(value.complianceEvidence) || hasDataValueBinding(value.complianceEvidence.dataValueBinding) || sourceKeys.some(key => hasSourceIds(value.complianceEvidence[key]))) ||
    Array.isArray(value.parameterOptions) && value.parameterOptions.some(option => sourceKeys.includes(option?.name) && hasSourceIds(option?.value))));
}

function resolveContentClass({contentClasses, contentKind, node, asset, candidate, treatmentId, registry, candidateId} = {}) {
  const byName = contentClasses.byName;
  const select = value => byName.get(normalizedKind(value));
  const explicit = contentKind || node?.contentKind || node?.contentClass || node?.layerType || node?.semanticKind ||
    node?.treatmentParameters?.contentKind || node?.treatmentParameters?.kind || asset?.contentKind || candidate?.contentKind;
  let row = select(explicit);
  if (explicit && !row) fail("PLATFORM_COMPLIANCE_CONTENT_KIND_UNKNOWN", `unknown timed content kind ${String(explicit)}`);
  if (!row && (isDesignedCandidateId(candidateId) || candidate?.mediaType === "designed" || candidate?.kind === "designed" || asset?.kind === "designed"))
    row = select("catalog-segment");
  if (!row && isGenerated(candidate || {}) && sourceTypeFor(candidate) === "ai-reconstruction") row = select("ai-reconstruction");
  if (!row && isGenerated(candidate || {})) row = select("generated-illustration");
  if (!row) {
    const category = categoryFor(registry, treatmentId);
    const categoryRow = select(category);
    if (categoryRow && !["footage", "still"].includes(categoryRow.kind)) row = categoryRow;
  }
  if (!row) {
    const mediaKind = candidate?.mediaType || candidate?.media_type || candidate?.kind || asset?.mediaType || asset?.kind || node?.layer || node?.kind;
    row = select(mediaKind);
  }
  if (!row) {
    const treatmentRow = select(treatmentId);
    if (treatmentRow) row = treatmentRow;
  }
  if (!row) fail("PLATFORM_COMPLIANCE_CONTENT_KIND_UNKNOWN", `unknown timed content kind ${String(explicit || candidate?.mediaType || candidate?.kind || asset?.kind || node?.kind || "(missing)")}`);
  const provider = providerFor(candidate || asset || {});
  const generated = row.origin !== "generated" && isGenerated(candidate || asset || {});
  const providerOrigin = contentClasses.table.providerOrigins?.[provider] || row.providerOrigins?.[provider];
  const origin = generated || row.origin === "generated" || providerOrigin === "generated" ? "generated" :
    provider ? providerOrigin || "third-party" : row.origin;
  const hasOriginalElement = row.originalElement === true && (row.originalElementCondition === "bound-evidence-slots-present" && hasBoundEvidenceSlots([node, node?.treatmentParameters, asset, candidate]));
  return {row, origin, hasOriginalElement};
}

function makeSegment({startMs, endMs, candidateId, treatmentId, candidate, asset = {}, node = {}, registry, contentClasses, contentKind, sourceType} = {}) {
  const resolved = resolveContentClass({contentClasses, contentKind, node, asset, candidate, treatmentId, registry, candidateId});
  return {
    startMs: Number(startMs), endMs: Number(endMs),
    origin: resolved.origin,
    sourceItemKey: sourceItem(candidate || {}), uploaderKey: uploader(candidate || {}),
    hasOriginalElement: resolved.hasOriginalElement,
    contentKind: resolved.row.kind, disclosureClass: resolved.row.disclosureClass, projectionScope: resolved.row.projectionScope,
    sourceType: sourceType ?? sourceTypeFor(candidate || {}), generated: resolved.origin === "generated",
  };
}
function flagOriginalOverlaps(segments) {
  const original = mergeIntervals(segments.filter(row => row.projectionScope !== "audio" && row.hasOriginalElement && validInterval(row)));
  return segments.flatMap(row => {
    if (row.projectionScope === "audio" || row.hasOriginalElement || row.origin !== "third-party" || !validInterval(row)) return [row];
    const overlaps = original.filter(item => item.startMs < row.endMs && item.endMs > row.startMs);
    if (!overlaps.length) return [row];
    const boundaries = [...new Set([Number(row.startMs), Number(row.endMs), ...overlaps.flatMap(item => [Math.max(Number(row.startMs), item.startMs), Math.min(Number(row.endMs), item.endMs)])])].sort((a, b) => a - b);
    return boundaries.slice(1).map((endMs, index) => {
      const startMs = boundaries[index];
      const covered = overlaps.some(item => item.startMs <= startMs && item.endMs >= endMs);
      return {...row, startMs, endMs, hasOriginalElement: covered};
    });
  });
}

/** Project the P07 allocation and resolved overlays into timed source segments. */
export function segmentsFromAllocation({allocation, candidates, overlays, registry, root = process.cwd()} = {}) {
  const byId = candidateIndex(candidates), segments = [], contentClasses = loadComplianceContentClasses({root});
  for (const beat of allocation?.beats || []) {
    const candidate = byId.get(beat.candidateId) || (isDesignedCandidateId(beat.candidateId) ? {candidateId: beat.candidateId, mediaType: "designed"} : {});
    segments.push(makeSegment({startMs: beat.wordStartMs ?? beat.startMs, endMs: beat.wordEndMs ?? beat.endMs, candidateId: beat.candidateId, treatmentId: beat.treatmentId,
      contentKind: beat.contentKind, node: beat, candidate, registry, contentClasses}));
  }
  for (const overlay of overlays?.overlays || []) {
    const candidateId = overlay.selectedCandidateId || overlay.candidateId;
    const candidate = byId.get(candidateId) || (isDesignedCandidateId(candidateId) ? {candidateId, mediaType: "designed"} : {});
    segments.push(makeSegment({startMs: overlay.wordStartMs ?? overlay.startMs, endMs: overlay.wordEndMs ?? overlay.endMs,
      candidateId, treatmentId: overlay.treatmentId, contentKind: overlay.contentKind || overlay.kind, node: overlay, candidate, registry, contentClasses}));
  }
  // Fail closed: a timed row that cannot be measured would silently drop out of every originality limit.
  if (segments.some(row => !validInterval(row))) throw Object.assign(new TypeError("P07 allocation/overlay row lacks measurable word timing"), {code: "MISSING_FIELD"});
  return flagOriginalOverlaps(segments.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs));
}

/** Project P10 graph nodes through their materialized asset provenance. */
export function segmentsFromGraph({graph, manifest, registry, root = process.cwd()} = {}) {
  const assets = new Map(asRows(manifest?.assets || manifest).map(row => [row.assetId, row]));
  const segments = [], contentClasses = loadComplianceContentClasses({root});
  for (const node of graph?.nodes || []) {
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
    const resolved = resolveContentClass({contentClasses, contentKind: node.contentKind || node.contentClass || node.layerType || node.semanticKind || asset.contentKind,
      node, asset, candidate: source, candidateId, treatmentId: node.treatmentId, registry});
    if (resolved.row.projectionScope === "audio" && node.kind === "visual")
      fail("PLATFORM_COMPLIANCE_CONTENT_CLASS_INVALID", `visual graph node ${node.nodeId || "(unknown)"} resolved to an audio content class`);
    segments.push(makeSegment({startMs: node.wordStartMs ?? Number(node.startSec) * 1000, endMs: node.wordEndMs ?? Number(node.endSec) * 1000,
      candidateId, treatmentId: node.treatmentId, candidate: source, asset, node, registry, contentClasses, sourceType: source.sourceType}));
  }
  if (segments.some(row => !validInterval(row))) throw Object.assign(new TypeError("P10 graph layer lacks measurable timing"), {code: "MISSING_FIELD"});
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
  const visualTimed = timed.filter(row => row.projectionScope !== "audio");
  const thirdParty = visualTimed.filter(row => row.origin === "third-party");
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

  const originalDuration = unionDuration(visualTimed.filter(row => row.hasOriginalElement === true));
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
  return {violations, metrics: {runtimeMs: runtime, visualLayerCount: visualTimed.length, thirdPartyLayerCount: thirdParty.length,
    originalElementDurationMs: originalDuration, originalElementShare: originalShare, narrationDurationMs: narrationDuration,
    narrationCoverage, thirdPartyDurationMs: unionDuration(thirdParty), quotedWordShare: quotedShare}};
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
export function episodeSignature({treatmentSequence = [], title = "", scriptText = "", thumbnailTexts = [], episodeChoices = null, policy = {}} = {}) {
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
    ...(episodeChoices ? {episodeChoices: structuredClone(episodeChoices), freshnessDimensions: Object.fromEntries(["structureArchetype", "hookType", "chapterOpenerFamilies", "treatmentFamilies", "musicCueFamilies", "thumbnailCompositionClasses", "titleFormula"].map(key => [key, structuredClone(episodeChoices[key])]))} : {}),
  };
}

/** Reject repeated treatment/title/script patterns and duplicate thumbnail copy. */
export function assessTemplating({signature = {}, priorSignatures = [], policy = {}, freshnessPolicy = null, episodeId = null} = {}) {
  const rules = policy.templating || policy;
  const compareCount = Math.max(0, Number(rules.compareLastEpisodes) || 0);
  const priors = compareCount ? priorSignatures.slice(-compareCount) : [];
  const violations = [];
  let maxTreatmentSimilarity = 0, maxTitleSimilarity = 0;
  for (const prior of priors) {
    const treatmentSimilarity = jaccard(signature.treatmentNgrams, prior.treatmentNgrams);
    maxTreatmentSimilarity = Math.max(maxTreatmentSimilarity, treatmentSimilarity);
    if (treatmentSimilarity > rules.maxTreatmentSequenceJaccard) violations.push({rule: "maxTreatmentSequenceJaccard", actual: treatmentSimilarity, limit: rules.maxTreatmentSequenceJaccard, atMs: null});
    const titleSimilarity = jaccard(signature.titleTokens, prior.titleTokens);
    maxTitleSimilarity = Math.max(maxTitleSimilarity, titleSimilarity);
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
  let freshness = null;
  if (freshnessPolicy && signature.episodeChoices) {
    const ledgerRows = priors.filter(prior => prior.episodeChoices).map((prior, index) => ({episodeId: prior.episodeId || `prior-${index}`, episodeChoices: prior.episodeChoices}));
    freshness = assessFreshnessGate({episodeChoices: signature.episodeChoices, ledgerRows, policy: freshnessPolicy, episodeId});
    for (const violation of freshness.violations) violations.push({rule: `channelFreshness:${violation.dimension}.${violation.rule}`, actual: violation.actual ?? violation.choice ?? null, limit: violation.limit, atMs: null});
  }
  return {violations, metrics: {priorEpisodeCount: priors.length, treatmentSequenceJaccard: maxTreatmentSimilarity, titleTokenJaccard: maxTitleSimilarity,
    scriptNgramOverlap: overlap, repeatedThumbnailText: (signature.thumbnailTexts || []).some(value =>
      priors.some(prior => (prior.thumbnailTexts || []).some(old => normalizeThumbnail(old) === normalizeThumbnail(value)))),
    ...(freshness ? {freshness} : {})}};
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
    if (segment?.disclosureClass && segment.disclosureClass !== "none") reasons.push(segment.disclosureClass);
    else if (discloseWhen.has(sourceType)) reasons.push(sourceType);
    else if (segment?.generated === true && discloseWhen.has("generated")) reasons.push("generated");
  }
  if (audioMarksAiMusicFocus(audioPlan) && discloseWhen.has("ai-music-main-focus")) reasons.push("ai-music-main-focus");
  const uniqueReasons = [...new Set(reasons)];
  const reconstructive = uniqueReasons.some(reason => ["ai-reconstruction", "generated-photoreal", "altered-real-footage"].includes(reason));
  const lines = [settings.descriptionLines?.narration].filter(value => typeof value === "string" && value.length > 0);
  if (reconstructive && typeof settings.descriptionLines?.reconstruction === "string" && settings.descriptionLines.reconstruction.length > 0)
    lines.push(settings.descriptionLines.reconstruction);
  if (uniqueReasons.includes("generated-illustration"))
    lines.push("Some images are AI-generated illustrations for explanation and are not documentary photographs.");
  return {containsSyntheticMedia: uniqueReasons.length > 0, reasons: uniqueReasons, descriptionLines: [...new Set(lines)]};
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

const attributionRequired = value => /\bcc[\s/_-]?by(?:[\s/_-]?sa)?\b|\bcreative commons attribution\b|\bodbl\b|\bosm\b|openstreetmap/i.test(String(value || ""));
const normalizedSearch = value => String(value || "").toLocaleLowerCase("en-GB");
function allNamed(values, text) {
  const haystack = normalizedSearch(text);
  return values.filter(value => typeof value === "string" && value.trim()).every(value => haystack.includes(normalizedSearch(value).trim()));
}
function textHits(text, terms) {
  return [...new Set((terms || []).filter(term => containsWholeWord(text, term)))];
}
function timedTextForWindow(alignment, endMs) {
  const words = Array.isArray(alignment) ? alignment : alignment?.words || alignment?.wordSpans || alignment?.spans || alignment?.items || [];
  return words.filter(row => Number.isFinite(Number(row?.startMs)) && Number(row?.startMs) < endMs && Number(row?.endMs) > 0)
    .sort((a, b) => Number(a.startMs) - Number(b.startMs)).map(row => String(row.text || row.word || "")).filter(Boolean).join(" ");
}
function intervalsForContentKind(segments, kind, field) {
  return mergeIntervals(segments.filter(row => row.contentKind === kind && (field === "all" || row[field] === true)));
}

/** Build the P12-only readiness report and keep each section independently auditable. */
export function buildMonetizationReadinessReport({segments = [], runtimeMs, originality, templating, synthetic, packaging, policy = {},
  alignment, titleVariants = [], thumbnailTexts = [], metadataDescription = "", pinnedCommentDraft = "", advertiserFriendlyReview = null,
  copyrightAssets = [], clipUseRecords = [], audioCredits = [], dataCredits = [], creditsDocumentText = "", policySourceSnapshots = [],
  policySources = [], finalSha256 = null, angleStatement = null, differentiationNote = null, episodeChoices = null, freshnessGate = null, provenance = [], now = new Date()} = {}) {
  const sections = [], makeSection = (id, pass, evidence) => sections.push({id, status: pass ? "PASS" : "FAIL", evidence});
  const runtime = Number(runtimeMs), visualSegments = segments.filter(row => row.projectionScope !== "audio");
  const kinds = [...new Set(segments.map(row => row.contentKind).filter(Boolean))].sort(lexical);
  const byContentKind = kinds.map(kind => {
    const rows = segments.filter(row => row.contentKind === kind);
    const totalDurationMs = unionDuration(intervalsForContentKind(segments, kind, "all"));
    const originalDurationMs = unionDuration(intervalsForContentKind(segments, kind, "hasOriginalElement"));
    const thirdPartyDurationMs = unionDuration(mergeIntervals(rows.filter(row => row.origin === "third-party" && row.projectionScope !== "audio")));
    return {contentKind: kind, segmentCount: rows.length, totalDurationMs, originalDurationMs, thirdPartyDurationMs,
      originalElement: rows.some(row => row.hasOriginalElement === true), projectionScopes: [...new Set(rows.map(row => row.projectionScope || "visual"))].sort(lexical)};
  });
  const originalityMetrics = originality?.metrics || {};
  const reusedEvidence = {runtimeMs: Number.isFinite(runtime) ? runtime : null, metrics: originalityMetrics, byContentKind,
    policyLimits: structuredClone(policy.originality || {}), violations: structuredClone(originality?.violations || [])};
  makeSection("reused-content-position", Boolean(originality && originality.violations?.length === 0 && Number.isFinite(runtime) && runtime > 0), reusedEvidence);

  const templateLimits = policy.templating || {};
  const templateMetrics = templating?.metrics || {};
  const templateMetricsComplete = Number.isFinite(Number(templateMetrics.priorEpisodeCount)) &&
    ["treatmentSequenceJaccard", "titleTokenJaccard", "scriptNgramOverlap"].every(key => Number.isFinite(Number(templateMetrics[key])));
  const templatingEvidence = {comparedEpisodeCount: templateMetrics.priorEpisodeCount ?? null, metrics: structuredClone(templateMetrics),
    distanceToLimits: {treatmentSequenceJaccard: Number(templateLimits.maxTreatmentSequenceJaccard) - Number(templateMetrics.treatmentSequenceJaccard || 0),
      titleTokenJaccard: Number(templateLimits.maxTitleTokenJaccard) - Number(templateMetrics.titleTokenJaccard || 0),
      scriptNgramOverlap: Number(templateLimits.maxScriptNgramOverlap) - Number(templateMetrics.scriptNgramOverlap || 0)},
    violations: structuredClone(templating?.violations || []), policyLimits: structuredClone(templateLimits),
    appealDossier: {angleStatement: String(angleStatement || ""), differentiationNote: String(differentiationNote || ""), episodeChoices: episodeChoices ? structuredClone(episodeChoices) : null,
      freshnessGate: freshnessGate ? structuredClone(freshnessGate) : null, provenance: structuredClone(provenance || []), originality: structuredClone(originality?.metrics || {}),
      disclosure: {containsSyntheticMedia: synthetic?.containsSyntheticMedia === true, reasons: synthetic?.reasons || [], requiredDescriptionLines: synthetic?.descriptionLines || []}, finalSha256}};
  makeSection("inauthentic-template-distance", Boolean(templating && templateMetricsComplete && templating.violations?.length === 0), templatingEvidence);

  const disclosure = synthetic || {};
  const requiredDisclosureLines = Array.isArray(disclosure.descriptionLines) ? disclosure.descriptionLines : [];
  const disclosureMissing = requiredDisclosureLines.filter(line => !normalizedSearch(metadataDescription).includes(normalizedSearch(line)));
  const undisclosedGeneratedKinds = [...new Set(visualSegments.filter(row => row.disclosureClass && row.disclosureClass !== "none" && disclosure.containsSyntheticMedia !== true).map(row => row.contentKind))];
  makeSection("disclosure", Boolean(disclosure && undisclosedGeneratedKinds.length === 0 && disclosureMissing.length === 0), {
    containsSyntheticMedia: disclosure.containsSyntheticMedia === true, reasons: disclosure.reasons || [], requiredDescriptionLines: requiredDisclosureLines,
    missingDescriptionLines: disclosureMissing, undisclosedGeneratedKinds, descriptionEvidence: metadataDescription ? "deterministic-youtube-metadata" : null,
  });

  const first30EndMs = Math.min(30000, Number.isFinite(runtime) && runtime > 0 ? runtime : 30000);
  const first30Text = timedTextForWindow(alignment, first30EndMs);
  const openingProfanity = textHits(first30Text, BUILT_IN_PROFANITY);
  const packageTerms = (packaging?.violations || []).filter(row => row.rule === "titleThumbnailForbiddenTerms" || row.rule === "profanity");
  const requiredVisualReview = advertiserFriendlyReview;
  const reviewValid = requiredVisualReview?.status === "PASS" && requiredVisualReview?.finalSha256 === finalSha256 &&
    Number(requiredVisualReview?.startMs) === 0 && Number(requiredVisualReview?.endMs) >= first30EndMs &&
    requiredVisualReview?.graphicImagery === "none" && requiredVisualReview?.sensitiveEvents === "none" &&
    typeof requiredVisualReview?.reviewerRunId === "string" && requiredVisualReview.reviewerRunId.length > 0 &&
    typeof requiredVisualReview?.producerRunId === "string" && requiredVisualReview.producerRunId.length > 0 &&
    requiredVisualReview.reviewerRunId !== requiredVisualReview.producerRunId;
  const advertiserEvidence = {
    firstThirtySeconds: {status: first30Text && !openingProfanity.length && reviewValid ? "PASS" : "FAIL", startMs: 0, endMs: first30EndMs,
      narrationTextAvailable: Boolean(first30Text), profanityTerms: openingProfanity, boundVisualReview: reviewValid ? requiredVisualReview : null},
    titleThumbnailTerms: {status: titleVariants.length > 0 && thumbnailTexts.length > 0 && !packageTerms.some(row => row.rule === "titleThumbnailForbiddenTerms") ? "PASS" : "FAIL",
      titleVariantCount: titleVariants.length, thumbnailTextCount: thumbnailTexts.length,
      violations: packageTerms.filter(row => row.rule === "titleThumbnailForbiddenTerms")},
    profanity: {status: !openingProfanity.length && !packageTerms.some(row => row.rule === "profanity") ? "PASS" : "FAIL",
      openingNarrationTerms: openingProfanity, packagingViolations: packageTerms.filter(row => row.rule === "profanity")},
    sensitiveEvents: {status: reviewValid ? "PASS" : "FAIL", evidence: reviewValid ? requiredVisualReview : null,
      reason: reviewValid ? null : "current final lacks an independent bound first-thirty-seconds graphic/sensitive-event review"},
  };
  const certificationCategories = ["graphicImagery", "sensitiveEvents", "shockingContent", "profanity"];
  advertiserEvidence.studioSelfCertificationPrefill = {
    instruction: "Review the exact final in YouTube Studio and confirm each suggested answer before submitting self-certification.",
    source: reviewValid ? "independent current-final advertiser-friendly review" : "no complete current-final category review",
    categories: Object.fromEntries(certificationCategories.map(category => {
      const observed = reviewValid ? requiredVisualReview[category] : null;
      return [category, {suggestedAnswer: observed === "none" ? "No" : observed === "finding" ? "Yes" : observed === "uncertain" ? "Not sure" : "Human review required",
        observed: observed || "not-reviewed", finalSha256: reviewValid ? requiredVisualReview.finalSha256 : null, requiresHumanConfirmation: true}];
    })),
  };
  makeSection("advertiser-friendly", Object.values(advertiserEvidence).filter(row => row && typeof row.status === "string").every(row => row.status === "PASS"), advertiserEvidence);

  const riskRows = (copyrightAssets || []).map((asset, index) => {
    const rightsBasis = asset?.rightsBasis || asset?.rights?.basis || asset?.rights?.license || asset?.license || asset?.licence || null;
    const rightsEvidence = asset?.rightsEvidence || asset?.rights?.statement || asset?.rights?.evidenceUri || asset?.evidence || asset?.licenseUrl || null;
    const sourceUrl = asset?.source?.url || asset?.sourceUrl || asset?.url || null;
    const status = asset?.status || asset?.rightsStatus || null;
    const risk = !rightsBasis || !rightsEvidence || Boolean(status && status !== "recorded") || rightsBasis === "fair-use-assessed" ? "high" : "possible";
    return {id: String(asset?.id || asset?.candidateId || asset?.cueId || `copyright-asset-${index + 1}`), class: String(asset?.class || asset?.kind || asset?.mediaType || "third-party-media"),
      title: asset?.title || asset?.source?.title || null, sourceUrl, rightsBasis, rightsEvidence: rightsEvidence ? "recorded" : "missing", status: status || (risk === "high" ? "review-required" : "recorded"),
      contentIdRisk: risk, reason: risk === "high" ? "rights evidence is incomplete or remains subject to human review" : "third-party content can still receive an automated claim"};
  });
  const highCopyrightRisks = riskRows.filter(row => row.contentIdRisk === "high");
  makeSection("copyright-content-id", highCopyrightRisks.length === 0, {riskList: riskRows, highRiskCount: highCopyrightRisks.length,
    policy: structuredClone(policy.copyright || {})});

  const creditOutput = `${creditsDocumentText}\n${metadataDescription}\n${pinnedCommentDraft}`;
  const requiredCredits = [];
  const creditSources = [
    ...clipUseRecords.map(row => ({kind: "excerpt", id: row.id || row.candidateId, title: row.source?.title, name: row.source?.owner || row.credit?.text,
      url: row.source?.url, license: [row.rightsBasis, row.rightsEvidence, row.credit?.text].filter(Boolean).join(" ")})),
    ...audioCredits.map((row, index) => ({kind: "audio", id: row.id || `audio-credit-${index + 1}`, title: row.title, name: row.attribution || row.credit,
      url: row.url, license: [row.license, row.rightsBasis].filter(Boolean).join(" ")})),
    ...dataCredits.map((row, index) => ({kind: "data", id: row.id || `data-credit-${index + 1}`, title: row.title, name: row.attribution || row.credit,
      url: row.url, license: [row.license, row.rightsBasis].filter(Boolean).join(" ")})),
  ];
  for (const row of creditSources) {
    const requires = attributionRequired(row.license) || /fair-use-assessed/i.test(row.license);
    if (!requires) continue;
    const missing = [];
    if (!row.title || !allNamed([row.title], creditOutput)) missing.push("title");
    if (!row.name || !allNamed([row.name], creditOutput)) missing.push("creator-or-source-name");
    if (!row.url || !allNamed([row.url], creditOutput)) missing.push("source-url");
    if (/cc[\s/_-]?by|creative commons attribution/i.test(row.license) && !allNamed([row.license.match(/cc[\s/_-]?by(?:[\s/_-]?sa)?/i)?.[0] || ""], creditOutput)) missing.push("license-name");
    requiredCredits.push({kind: row.kind, id: String(row.id || "unknown"), status: missing.length ? "FAIL" : "PASS", missing});
  }
  const missingCredits = requiredCredits.filter(row => row.status === "FAIL");
  makeSection("credits-completeness", missingCredits.length === 0, {requiredAttributions: requiredCredits, missingAttributions: missingCredits,
    creditedExcerptCount: requiredCredits.filter(row => row.kind === "excerpt").length, evidence: creditsDocumentText ? "credits-document-and-youtube-description" : "youtube-description-only"});

  const snapshotByUrl = new Map((policySourceSnapshots || []).filter(row => row?.url).map(row => [row.url, row]));
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
  const requiredSources = policySources.length ? policySources : policy.sources || [];
  const sourceRows = requiredSources.map(source => {
    const snapshot = snapshotByUrl.get(source.url);
    const dateMs = Date.parse(snapshot?.snapshotDate || "");
    const ageDays = Number.isFinite(nowMs) && Number.isFinite(dateMs) ? Math.floor((nowMs - dateMs) / 86400000) : null;
    return {url: source.url, snapshotDate: snapshot?.snapshotDate || null, sha256: snapshot?.sha256 || null, status: snapshot?.status || null, ageDays,
      current: Boolean(snapshot && /^sha256:[a-f0-9]{64}$/i.test(String(snapshot.sha256 || "")) && ageDays !== null && ageDays >= 0 && ageDays <= 14)};
  });
  makeSection("policy-source-snapshots", sourceRows.length === requiredSources.length && sourceRows.length > 0 && sourceRows.every(row => row.current), {sources: sourceRows,
    requiredSourceCount: requiredSources.length, currentSourceCount: sourceRows.filter(row => row.current).length, freshnessLimitDays: 14});

  return {schemaVersion: "MonetizationReadinessReportV1", status: sections.every(row => row.status === "PASS") ? "PASS" : "FAIL", sections,
    policySourceSnapshots: sourceRows.map(({url, snapshotDate, sha256, status}) => ({url, snapshotDate, sha256, status}))};
}

/** Bind all assessments into the hash-addressed, fail-closed P12 receipt shape. */
export function complianceReceipt({episodeId, runId, policyHash, policy = {}, originality, templating, synthetic, syntheticDisclosure: syntheticResult, packaging, readinessReport = null, policySourceSnapshots = [], checks = []} = {}) {
  const disclosure = synthetic || syntheticResult || {};
  const assessments = [originality, templating, packaging].filter(Boolean);
  const rows = [...checks];
  for (const assessment of assessments) for (const violation of assessment.violations || [])
    rows.push({rule: violation.rule, status: "FAIL", actual: violation.actual, limit: violation.limit});
  for (const section of readinessReport?.sections || [])
    rows.push({rule: `monetizationReadiness:${section.id}`, status: section.status === "PASS" ? "PASS" : "FAIL", actual: section.status || "MISSING", limit: "PASS"});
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
    ...(readinessReport ? {readinessReport, policySourceSnapshots} : {}),
    status: normalizedChecks.some(row => row.status === "FAIL") || readinessReport?.status !== undefined && readinessReport.status !== "PASS" ? "FAIL" : "PASS",
  };
  return {...body, receiptHash: `sha256:${sha256(stableJson(body))}`};
}
