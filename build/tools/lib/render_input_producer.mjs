// RENDER-INPUT PRODUCER — deterministic bridge from locked state to the Slice-C schema.
// This module is deliberately pure: the gated CLI owns filesystem and stage authority; this file
// only projects already-resolved authoritative inputs and refuses every missing ownership source.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { buildRenderInput, validateRenderInput, checkRenderStatTraceability, buildPModeRenderInput, RenderInputError } from "./render_input.mjs";
import { readEpisodeItemStructure } from "./item_structure.mjs";
import { resolveItemTimestamps } from "./timestamp_resolver.mjs";
import { analyzeStill, StillFocusError } from "./still_focus.mjs";
import { trackSubject, SubjectTrackingError } from "./subject_tracking.mjs";

export class RenderInputProducerError extends Error {}

const own = (object, key) => Object.prototype.hasOwnProperty.call(object || {}, key);
const fail = (message) => { throw new RenderInputProducerError(message); };
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const digestFile = file => digest(fs.readFileSync(file));
const text = value => String(value ?? "").trim();
const object = value => value && typeof value === "object" && !Array.isArray(value) ? value : null;

export class TreatmentPrecomputeError extends Error {
  constructor(code, message, details = {}) { super(message); this.name = "TreatmentPrecomputeError"; this.code = code; this.details = details; }
}

function safeFile(root, file, label) {
  const relative = text(file).replaceAll("\\", "/");
  if (!relative || path.isAbsolute(relative) || relative.split("/").includes("..")) throw new TreatmentPrecomputeError(`${label}_PATH_INVALID`, `${label} must be a repository-relative path`, { file });
  const resolved = path.resolve(root, relative);
  if (!resolved.startsWith(`${path.resolve(root)}${path.sep}`) || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) throw new TreatmentPrecomputeError(`${label}_MISSING`, `${label} is missing: ${relative}`, { file: relative });
  return { relative, resolved };
}

function expectedHash(value, label) {
  const hash = text(value).toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new TreatmentPrecomputeError(`${label}_HASH_MISSING`, `${label} must carry an expected sha256`, { value });
  return hash;
}

function verifyBoundFile(root, file, expected, label) {
  const bound = safeFile(root, file, label);
  const actual = digestFile(bound.resolved);
  const wanted = expectedHash(expected, label);
  if (actual !== wanted) throw new TreatmentPrecomputeError(`${label}_HASH_MISMATCH`, `${label} sha256 does not match its acquisition binding`, { file: bound.relative, expected: wanted, actual });
  return { file: bound.relative, sha256: actual, resolved: bound.resolved };
}

function cacheDirectory(root, episode, kind) {
  const safeEpisode = text(episode).toUpperCase().replace(/[^A-Z0-9_-]/g, "_") || "unbound";
  const safeKind = text(kind).replace(/[^A-Za-z0-9_-]/g, "_") || "treatment";
  return path.join(root, "build", "runtime", "media-cache", "treatments", safeEpisode, safeKind);
}

function groundingFrom(row, params) {
  const candidates = [params?.initialBox, params?.targetBox, row?.reviewGrounding, row?.grounding, row?.targetBox, row?.mustShow];
  const values = candidates.flatMap(value => Array.isArray(value) ? value : [value]);
  for (const value of values) {
    const box = value?.box || value?.bbox || value?.target || value;
    if (object(box) && ["x", "y", "w", "h"].every(key => Number.isFinite(Number(box[key]))) && Number(box.w) > 0 && Number(box.h) > 0) {
      return { x: Number(box.x), y: Number(box.y), w: Number(box.w), h: Number(box.h) };
    }
  }
  return null;
}

function ladderRows(row) {
  const supplied = Array.isArray(row?.treatmentLadder) ? row.treatmentLadder : [];
  const rows = supplied.length ? supplied : [{ treatmentId: row?.treatmentId, status: "selected", params: row?.treatmentParams || {}, reason: "authoritative storyboard selection" }];
  return rows.filter(candidate => text(candidate?.treatmentId));
}

function shouldPrecompute(row, force = false) {
  return force || row?.precompute === true || row?.precomputeRequested === true || row?.treatmentLadder !== undefined || row?.treatmentParams?.precompute === true || text(row?.treatmentParams?.precomputeKind);
}

function decisionRows(rows) {
  return rows.map(candidate => ({
    treatmentId: text(candidate.treatmentId),
    status: ["selected", "ineligible", "failed"].includes(candidate.status) ? candidate.status : "ineligible",
    reason: text(candidate.reason) || "treatment ladder candidate",
    ...(candidate.params && typeof candidate.params === "object" && !Array.isArray(candidate.params) ? { params: structuredClone(candidate.params) } : {}),
    ...(candidate.rationale ? { rationale: text(candidate.rationale) } : {}),
  }));
}

function markDecision(rows, id, status, reason) {
  const found = rows.find(candidate => candidate.treatmentId === id);
  if (found) { found.status = status; found.reason = reason; }
  else rows.push({ treatmentId: id, status, reason });
}

function bindingInput(row, treatmentId, params) {
  const candidate = treatmentId === row.treatmentId ? row : {};
  return {
    ...candidate,
    ...row,
    treatmentId,
    treatmentParams: params,
    file: row.file,
    timelineStartSec: row.timelineStartSec,
    timelineEndSec: row.timelineEndSec,
  };
}

function bindOneTreatment(row, treatmentId, params, { root, episode, cacheDir, adapters = {} } = {}) {
  const next = structuredClone(params || {});
  if (treatmentId === "still-motion") {
    const image = safeFile(root, row.file, "STILL_FOCUS_IMAGE");
    const result = (adapters.stillFocus || analyzeStill)({
      image: image.resolved,
      root,
      cacheDir: cacheDir || cacheDirectory(root, episode, "still-focus"),
      options: { parallax: next.parallax === true || next.wantMask === true },
      ...(adapters.stillFocusPython ? { pythonCommand: adapters.stillFocusPython } : {}),
    });
    next.focus = structuredClone(result.focus);
    next.precompute = { kind: "still-focus", cacheKey: result.cacheKey, cacheFile: path.relative(root, result.cacheFile).replaceAll("\\", "/"), cacheSha256: digestFile(result.cacheFile), imageSha256: result.imageSha256, ...(result.mask?.file ? { maskFile: path.relative(root, result.mask.file).replaceAll("\\", "/"), maskSha256: result.mask.sha256 || digestFile(result.mask.file) } : {}) };
    return next;
  }
  if (treatmentId === "tracked-annotation") {
    const grounding = groundingFrom(row, next);
    if (!grounding) throw new TreatmentPrecomputeError("TRACK_GROUNDING_MISSING", "tracked-annotation requires an independently reviewed normalized target box");
    const video = safeFile(root, row.file, "TRACK_VIDEO");
    const result = (adapters.subjectTracking || trackSubject)({
      video: video.resolved,
      startTime: Number(row.timelineStartSec),
      endTime: Number(row.timelineEndSec),
      bbox: grounding,
      fps: Number(next.fps || row.fps || 30),
      root,
      cacheDir: cacheDir || cacheDirectory(root, episode, "subject-tracking"),
      ...(adapters.subjectTrackingPython ? { pythonCommand: adapters.subjectTrackingPython } : {}),
    });
    next.initialBox = grounding;
    next.keyframes = structuredClone(result.keyframes);
    next.tracking = { cacheKey: result.cacheKey, cacheFile: path.relative(root, result.cacheFile).replaceAll("\\", "/"), cacheSha256: digestFile(result.cacheFile), videoSha256: result.videoSha256, lostFraction: Number(result.lostFraction || 0) };
    return next;
  }
  if (["map-locator", "map-route", "map-choropleth", "globe-corridor"].includes(treatmentId)) {
    const binding = object(next.geodataBinding) || object(row.geodataBinding) || object(next.tileBundle) || object(row.tileBundle);
    const file = binding?.bundleFile || binding?.tileBundleFile || binding?.file || binding?.path;
    const bound = verifyBoundFile(root, file, binding?.sha256 || binding?.bundleSha256 || binding?.tileBundleSha256, "GEODATA_BUNDLE");
    next.geodataBinding = { ...structuredClone(binding), file: bound.file, sha256: bound.sha256 };
    return next;
  }
  if (treatmentId === "object-3d") {
    const model = object(next.model) || object(row.model) || {};
    const modelFile = next.modelFile || row.modelFile || model.file || model.path;
    const modelSha = next.modelSha256 || row.modelSha256 || model.sha256 || model.fileSha256;
    const modelBound = verifyBoundFile(root, modelFile, modelSha, "MODEL_ASSET");
    const contactFile = next.contactSheetFile || row.contactSheetFile || model.contactSheetFile || model.contactSheet || row.reviewArtifact?.file || model.reviewArtifact?.file;
    const contactSha = next.contactSheetSha256 || row.contactSheetSha256 || model.contactSheetSha256 || model.contactSheetHash || row.reviewArtifactSha256 || row.reviewArtifact?.sha256 || model.reviewArtifactSha256 || model.reviewArtifact?.sha256;
    const contactBound = verifyBoundFile(root, contactFile, contactSha, "MODEL_CONTACT_SHEET");
    const attestationFile = next.reviewAttestationFile || row.reviewAttestationFile || model.reviewAttestationFile || model.attestationFile;
    const attestation = safeFile(root, attestationFile, "MODEL_REVIEW_ATTESTATION");
    let doc;
    try { doc = JSON.parse(fs.readFileSync(attestation.resolved, "utf8")); } catch (error) { throw new TreatmentPrecomputeError("MODEL_ATTESTATION_INVALID", `model review attestation is unreadable: ${error.message}`); }
    const attestedModel = text(doc.modelSha256 || doc.modelFileSha256 || doc.assetSha256).toLowerCase();
    const attestedContact = text(doc.contactSheetSha256 || doc.contactSheetHash).toLowerCase();
    if (!((doc.attested === true || doc.reviewed === true || ["pass", "passed", "approved", "accepted"].includes(text(doc.status).toLowerCase())) && attestedModel === modelBound.sha256 && attestedContact === contactBound.sha256)) throw new TreatmentPrecomputeError("MODEL_ATTESTATION_INVALID", "model review attestation does not bind the model and contact-sheet hashes");
    next.modelFile = modelBound.file;
    next.modelSha256 = modelBound.sha256;
    next.contactSheetFile = contactBound.file;
    next.contactSheetSha256 = contactBound.sha256;
    next.reviewAttestationFile = attestation.relative;
    next.reviewAttestationSha256 = digestFile(attestation.resolved);
    return next;
  }
  return next;
}

/** Bind deterministic local treatment precomputes and promote the next truthful rung on failure. */
export function bindTreatmentPrecompute(row = {}, options = {}) {
  if (!shouldPrecompute(row, options.force === true)) return { row: structuredClone(row), changed: false, treatmentLadder: row.treatmentLadder };
  const root = path.resolve(options.root || process.cwd());
  const candidates = ladderRows(row);
  const decisions = decisionRows(candidates);
  const attempted = [];
  for (const candidate of candidates) {
    const id = text(candidate.treatmentId);
    if (attempted.includes(id)) continue;
    attempted.push(id);
    if (candidate.status === "ineligible" && !candidate.params) continue;
    const params = id === row.treatmentId ? (row.treatmentParams || candidate.params || {}) : (candidate.params || {});
    try {
      const boundParams = bindOneTreatment(bindingInput(row, id, params), id, params, { ...options, root });
      for (const decision of decisions) if (decision.treatmentId !== id && decision.status === "eligible") { decision.status = "ineligible"; decision.reason = "lower fallback rung after successful precompute"; }
      markDecision(decisions, id, "selected", candidate.reason || "precompute bound successfully");
      const bound = { ...structuredClone(row), treatmentId: id, treatmentParams: boundParams, treatmentRationale: text(candidate.rationale || candidate.reason) || row.treatmentRationale || null, treatmentLadder: decisions, treatmentParamsHash: digest(JSON.stringify(boundParams)) };
      return { row: bound, changed: id !== row.treatmentId || JSON.stringify(boundParams) !== JSON.stringify(row.treatmentParams || {}), treatmentLadder: decisions, selected: id };
    } catch (error) {
      const code = error?.code || (error instanceof StillFocusError ? error.code : error instanceof SubjectTrackingError ? error.code : "PRECOMPUTE_FAILED");
      markDecision(decisions, id, "failed", `${code}: ${error.message}`);
    }
  }
  throw new TreatmentPrecomputeError("TREATMENT_LADDER_EXHAUSTED", `no truthful treatment rung could be precomputed for ${row.allocationId || row.beatId || "allocation"}`, { treatmentLadder: decisions });
}

function editorialIndex(scenes) {
  if (!Array.isArray(scenes)) fail("storyboardFinal.editorialScenes[] is missing — locked storyboard editorial decisions are required; the producer may not fill them");
  const globals = new Map(), items = new Map(), chapters = [];
  for (const scene of scenes) {
    if (scene?.kind === "global") globals.set(scene.slot, scene);
    else if (scene?.kind === "item") items.set(scene.itemNumber, scene);
    else if (scene?.kind === "chapter") chapters.push(scene);
  }
  return { globals, items, chapters };
}

function assetFor(manifest, beatId, n) {
  const assets = Array.isArray(manifest?.assets) ? manifest.assets : [];
  const found = assets.find((asset) => asset?.beatId === beatId);
  if (!found?.file) fail(`ITEMS[${n}].img: accepted media selection has no asset for script anchor beat "${beatId}" — expected mediaSelections.assets[].beatId/file`);
  return String(found.file).replaceAll("\\", "/");
}

function itemUpstream({ entitiesByBeat, item, n }) {
  const entity = entitiesByBeat.get(item.anchorBeatId);
  if (!entity) fail(`ITEMS[${n}]: authoritative entity manifest has no row for script anchor beat "${item.anchorBeatId}" — name/cue must come from lib/entity_manifest.mjs, never fallback prose`);
  if (typeof entity.subject !== "string" || !entity.subject.trim()) fail(`ITEMS[${n}].name: entity manifest row "${item.anchorBeatId}" has no subject`);
  if (typeof entity.cue !== "string" || !entity.cue.trim()) fail(`ITEMS[${n}].cue: entity manifest row "${item.anchorBeatId}" has no transcript-aligned cue`);
  if (!Number.isFinite(entity.startSec)) fail(`ITEMS[${n}].announce: entity manifest row "${item.anchorBeatId}" has no finite transcript-aligned startSec`);
  return entity;
}

function creativeField({ row, scene, n, key }) {
  if (!scene?.copy || !own(scene.copy, key))
    fail(`ITEMS[${n}].${key}: missing locked storyboard editorialScenes[] item decision — contract classifies this field CREATIVE_AUTHORED (${row.source}) and the producer has no authority to choose it`);
  return scene.copy[key];
}

// ITEMS[].end is a structural boundary, not an editorial placement.  The canonical script/entity
// pair owns section starts: entities preserve authored beat order and provide transcript-aligned
// startSec values.  A final ranked item may be followed by a non-item section (recap/outro), so it
// must seed its end from that following section boundary; duration is only the true final-section
// boundary.  resolveItemTimestamps() then remains the sole owner of item announce resolution and
// replaces every nonfinal item end with the next resolved announce.
function finalItemEndSeed({ structure, scriptBeats, entitiesByBeat, duration }) {
  const finalItem = structure.items.at(-1);
  const finalBeatId = finalItem?.beatIds?.at(-1);
  const finalBeatIndex = scriptBeats.findIndex((beat) => beat?.id === finalBeatId);
  if (finalBeatIndex < 0)
    fail(`ITEMS[${finalItem?.n ?? "?"}].end: final structural item has no canonical script beat boundary`);
  for (const beat of scriptBeats.slice(finalBeatIndex + 1)) {
    const boundary = entitiesByBeat.get(beat?.id);
    if (!boundary)
      fail(`FIELD OWNERSHIP BLOCKER: final item following-section boundary (script beat "${beat?.id ?? "?"}" has no canonical entity owner)`);
    if (!Number.isFinite(boundary.startSec))
      fail(`FIELD OWNERSHIP BLOCKER: final item following-section boundary (entity "${beat.id}" has no finite transcript-aligned startSec)`);
    return boundary.startSec;
  }
  return duration;
}

function specialFrom({ slots, globals }) {
  const out = {};
  for (const [slot, spec] of Object.entries(slots)) {
    const scene = globals.get(slot);
    if (!scene) {
      if (spec.required) fail(`SPECIAL.${slot}: missing locked storyboard editorialScenes[] global slot — contract marks it required and the producer may not write its copy or placement`);
      continue;
    }
    if (spec.list) out[slot] = scene.entries;
    else out[slot] = { copy: scene.copy, placement: scene.placement };
  }
  return out;
}

/**
 * Produce one typed render input from resolved, authoritative source objects. `sources` is the
 * already-digested REQUIRED_SOURCE_KINDS map supplied by the thin CLI; no runtime metadata enters.
 */
export function produceRenderInput({ episode, contract, policy, sources, storyboardFinal, storyboardCompiled, scriptBeats, entities, mediaSelections, transcriptWords, corpus = "", root = process.cwd(), precompute = {}, pChapterInput = null }) {
  if(pChapterInput)return buildPModeRenderInput(pChapterInput,{schemaPath:path.join(root,"build/schemas/PChapterInputV1.schema.json")});
  if (!storyboardFinal || !Number.isFinite(storyboardFinal.durationSec)) fail("DURATION: storyboardFinal.durationSec is missing or non-finite");
  if (!Array.isArray(storyboardCompiled?.mediaRows)) fail("LOCKED_MEDIA_PATHS: storyboardCompiled.mediaRows[] is missing — compiled locked order is authoritative");
  const compiledRows = storyboardCompiled.mediaRows;
  const lockedMediaPaths = compiledRows.map((row, i) => {
    if (!row?.file) fail(`LOCKED_MEDIA_PATHS[${i}]: storyboardCompiled.mediaRows[${i}].file is missing`);
    return String(row.file).replaceAll("\\", "/");
  });
  const boundRows = compiledRows.filter(row => row?.treatmentId).map(row => {
    const result = bindTreatmentPrecompute(row, { root, episode, ...precompute });
    return result.row;
  });
  const nativeTreatmentRows = (storyboardCompiled.nativeRows || []).filter(row => row?.treatmentId);
  const treatments = [...boundRows, ...nativeTreatmentRows].map(row => ({
    allocationId: row.allocationId ?? null,
    treatmentId: row.treatmentId,
    treatmentParams: row.treatmentParams && typeof row.treatmentParams === "object" && !Array.isArray(row.treatmentParams) ? structuredClone(row.treatmentParams) : {},
    treatmentParamsHash: row.treatmentParamsHash ?? null,
    assetClass: row.assetClass ?? row.mediaType ?? null,
    rightsPolicyId: row.rightsPolicyId ?? null,
    qaProfileId: row.qaProfileId ?? null,
    treatmentRationale: row.treatmentRationale ?? null,
    ...(row.treatmentLadder !== undefined ? { treatmentLadder: structuredClone(row.treatmentLadder) } : {}),
    ...(row.motionTreatment !== undefined ? { motionTreatment: row.motionTreatment } : {}),
    ...(row.topicPoolMatch !== undefined ? { topicPoolMatch: structuredClone(row.topicPoolMatch) } : {}),
    ...(row.generatedResidual !== undefined ? { generatedResidual: structuredClone(row.generatedResidual) } : {}),
    ...(row.catalogItem !== undefined ? { catalogItem: structuredClone(row.catalogItem) } : {}),
    ...(row.catalogBindings !== undefined ? { catalogBindings: structuredClone(row.catalogBindings) } : {}),
    ...(row.sourceType !== undefined ? { sourceType: row.sourceType } : {}),
    ...(row.sourceCandidateId !== undefined ? { sourceCandidateId: row.sourceCandidateId } : {}),
    ...(row.precompute !== undefined ? { precompute: structuredClone(row.precompute) } : {}),
  }));
  const structure = readEpisodeItemStructure({ root, beats: scriptBeats, source: `scripts/${episode}/beats.json` });
  const editorial = editorialIndex(storyboardFinal.editorialScenes);
  const entitiesByBeat = new Map((entities || []).map((entity) => [entity.section, entity]));
  const itemRows = [];

  for (const item of structure.items) {
    const n = item.n, scene = editorial.items.get(n), entity = itemUpstream({ entitiesByBeat, item, n });
    const base = { n, cue: entity.cue, announce: entity.startSec, name: entity.subject, img: assetFor(mediaSelections, item.anchorBeatId, n) };
    if (contract.groups.items.itemGroup) base.itemGroup = item.itemGroup;
    if (contract.groups.items.displayRank) base.displayRank = item.displayRank;
    for (const [key, row] of Object.entries(contract.groups.items)) {
      if (own(base, key)) continue;
      if (row.category === "CREATIVE_AUTHORED") base[key] = creativeField({ row, scene, n, key });
      else if (key === "end" && row.category === "DETERMINISTIC_DERIVATION") continue;
      else if (row.category === "LEGACY_COMPATIBILITY_ONLY" && row.emitFixed !== undefined) base[key] = row.emitFixed;
      else if (row.renderRequired) fail(`ITEMS[${n}].${key}: no deterministic resolver is declared for required ${row.category} field (${row.source || "no source"})`);
    }
    itemRows.push(base);
  }
  const finalEnd = itemRows.length ? finalItemEndSeed({ structure, scriptBeats, entitiesByBeat, duration: storyboardFinal.durationSec }) : null;
  const timedItems = itemRows.length
    ? resolveItemTimestamps({ items: itemRows.map((item, index) => ({ ...item, end: index + 1 === itemRows.length ? finalEnd : null })), words: transcriptWords })
    : [];
  for (const item of timedItems) delete item.matchedWords;

  const chapters = editorial.chapters.map((chapter, i) => {
    const membership = chapter.memberItemNumbers;
    if (!Array.isArray(membership)) fail(`CHAPTERS[${i}].membership: chapter "${chapter.id ?? "?"}" lacks authored memberItemNumbers[]`);
    const first = membership.length ? timedItems.find((item) => item.n === membership[0]) : null;
    if (membership.length && !first) fail(`CHAPTERS[${i}].start: chapter "${chapter.id}" first member ${membership[0]} is not a structural item`);
    return { id: chapter.id, membership, start: first ? first.announce : 0, end: 0 };
  });
  if (!chapters.length) fail("CHAPTERS: locked storyboard editorialScenes[] declares no chapter decisions");
  for (let i = 0; i < chapters.length; i++) chapters[i].end = i + 1 < chapters.length ? chapters[i + 1].start : storyboardFinal.durationSec;

  const special = specialFrom({ slots: contract.slots, globals: editorial.globals });
  const recapWindow = special.recapWindow?.placement;
  if (!recapWindow || !Number.isFinite(recapWindow.start) || !Number.isFinite(recapWindow.end)) fail("RECAP.t: locked storyboard recapWindow placement is missing — the stagger has no authored window");
  const span = recapWindow.end - recapWindow.start;
  const recap = timedItems.map((item, index) => ({ img: item.img, name: item.name, t: recapWindow.start + (span * index / timedItems.length) }));
  const doc = buildRenderInput({ episode, contract, sources, duration: storyboardFinal.durationSec, lockedMediaPaths, chapters, items: timedItems, recap, special, treatments });
  const errors = [...validateRenderInput({ doc, contract, policy, itemStructureMode: structure.itemStructureMode }), ...checkRenderStatTraceability({ doc, contract, corpus })];
  if (errors.length) fail(`render_input production refused ${errors.length} violation(s):\n${errors.map((error) => `  - ${error}`).join("\n")}`);
  return doc;
}
