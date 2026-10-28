import crypto from "node:crypto";
import {reuseValueHash} from "./lib/reuse_identity.mjs";
import {validateIntentPair} from "./lib/treatment_editorial_intents.mjs";

/** Scope the editorial request; the merged output is rebound and validated globally. */
export function projectOverlayInputs({baseAllocation,options,wordAlignment,pendingShots=[]}) {
  const ids=new Set(options.map(row=>row.beatId));
  const beats=baseAllocation.beats.filter(row=>ids.has(row.beatId)),pending=pendingShots.filter(row=>ids.has(row.beatId));
  const chapters=(wordAlignment.chapters||[]).filter(ch=>[...beats,...pending].some(beat=>beat.wordStartMs<ch.endMs&&beat.wordEndMs>ch.startMs));
  if(!chapters.length&&wordAlignment.chapters?.length)chapters.push(wordAlignment.chapters[0]);
  const words=wordAlignment.words.filter(word=>chapters.some(ch=>word.startMs<ch.endMs&&word.endMs>ch.startMs));
  const alignment={...wordAlignment,words:words.length?words:wordAlignment.words.slice(0,1),chapters,provenance:{...wordAlignment.provenance,inputFingerprint:reuseValueHash({words,chapters})}};
  const mediaHashes=options.filter(row=>row.requiresTracking).map(row=>({optionId:row.optionId,sha256:mediaHash(mediaFile(row.media))}));
  return {baseAllocation:{...baseAllocation,allocationId:`alloc-v1-${reuseValueHash(beats).slice(0,24)}`,beats,opusDecisionReceipt:beats[0]?.opusDecisionReceipt||baseAllocation.opusDecisionReceipt},options,wordAlignment:alignment,mediaHashes,...(pending.length?{pendingShots:pending}:{})};
}

export function bindMergedOverlayInputs(value,{baseAllocation,wordAlignment}) {
  return {...value,baseAllocationHash:hashValue(baseAllocation),wordAlignmentHash:hashValue(wordAlignment)};
}

export function validateBaseOverlayIntentPairs({baseAllocation,overlays,options=[],requirements=[],map}={}) {
  const errors=[];
  if(!Array.isArray(baseAllocation?.beats)||!Array.isArray(overlays?.overlays)||!Array.isArray(options)||!Array.isArray(requirements))return {ok:false,errors:["base+overlay intent pairing inputs are malformed"]};
  for(const base of baseAllocation.beats){
    const requirement=requirements.find(row=>row.beatId===base.beatId&&(base.opportunityIds||[]).includes(row.opportunityId)&&row.visualPlan?.schemaVersion==="VisualPlanV2");
    const plan=requirement?.visualPlan;if(!plan)continue;
    const served=/editorial intent option (\d+)/i.exec(base.rationale||""),rank=served?Number(served[1]):null;
    if(!rank){errors.push(`base+overlay editorial pairing lacks an intentServed rank for ${base.beatId}`);continue;}
    const paired=overlays.overlays.filter(row=>row.beatId===base.beatId&&row.wordStartMs<base.wordEndMs&&base.wordStartMs<row.wordEndMs).map(row=>{
      const source=options.find(option=>option.optionId===row.optionId);
      return source?{candidateId:source.selectedCandidateId,candidateSummary:{mediaType:source.mediaType||source.kind,kind:source.kind,caption:source.caption},treatmentId:source.treatmentId,family:source.family,catalogItemId:source.catalogItemId}:null;
    }).filter(Boolean);
    const result=validateIntentPair({shotPlan:plan,intentServed:rank,base:{candidateId:base.candidateId,treatmentId:base.treatmentId},overlay:paired[0]||null,map});
    if(!result.ok)errors.push(...result.errors.map(error=>`${base.beatId}: ${error}`));
  }
  return {ok:errors.length===0,errors};
}

/**
 * Shots whose base media is still ladder-pending after P06 (P08 fills them). An overlay on such a shot is decided in P07 with
 * the others and placed on the pending shot's word span; P08 rebinds it to the filled row (rebindOverlayResolution).
 */
export function pendingShotRows({requirements,ladderPending=[],wordAlignment,isOverlayRequirement}) {
  if(typeof isOverlayRequirement!=="function")throw new TypeError("pendingShotRows requires the overlay-requirement predicate");
  const pendingIds=new Set(ladderPending.map(row=>row.opportunityId)),words=new Map((wordAlignment?.words||[]).map(word=>[word.wordId,word])),rows=[];
  for(const row of requirements||[]){
    if(!pendingIds.has(row.opportunityId)||!row.beatId||isOverlayRequirement(row))continue;
    const span=(row.sourceSpan?.wordIds||row.wordIds||[]).map(id=>words.get(id));
    if(!span.length||span.some(word=>!word))throw new TypeError(`pending shot ${row.opportunityId} lacks current word timing`);
    rows.push({beatId:row.beatId,opportunityId:row.opportunityId,wordStartMs:Math.min(...span.map(word=>word.startMs)),wordEndMs:Math.max(...span.map(word=>word.endMs)),pending:true});
  }
  return rows.sort((a,b)=>a.wordStartMs-b.wordStartMs||a.opportunityId.localeCompare(b.opportunityId));
}

/** P08/P10: move a P07 resolution onto the allocation that replaced its base (filled pending shots, bound data values); every overlay must land on a real row. */
export function rebindOverlayResolution(value,{fromAllocation,toAllocation}) {
  if(!isObject(value)||value.schemaVersion!=="OverlayResolutionV1"||!Array.isArray(value.overlays))throw new TypeError("rebind requires an OverlayResolutionV1");
  if(value.baseAllocationHash!==hashValue(fromAllocation))throw new TypeError("overlay resolution is not bound to the allocation it is rebound from");
  if(toAllocation?.episodeId!==value.episodeId||!Array.isArray(toAllocation.beats))throw new TypeError("rebind target allocation does not match the overlay episode");
  for(const row of value.overlays){
    const beat=allocationRowForSpan(toAllocation.beats,row.beatId,row.wordStartMs,row.wordEndMs);
    if(!beat||row.wordStartMs<beat.wordStartMs||row.wordEndMs>beat.wordEndMs)throw new TypeError(`overlay ${row.optionId} has no base row in the rebound allocation (beat ${row.beatId})`);
  }
  return {...value,baseAllocationHash:hashValue(toAllocation)};
}
import fs from "node:fs";
import {validate as validateJsonSchema} from "./lib/schema_check.mjs";
import {validateOverlayDensityReadability} from "./lib/overlay_policy.mjs";
import {validateAllocationFitsRhythm} from "./lib/edit_rhythm.mjs";
import {TRACKING_THRESHOLDS, trackingCacheKey, validateTrackingResult, trackOverlay} from "./tracking_worker.mjs";
import {parsePModelJson} from "./lib/p_model_json.mjs";
import {allocationRowForSpan,allocationRowKey} from "./lib/shot_units.mjs";
import {editorialCallError,modelOutputFault,partRepairBlock,VALIDATION_REPAIR_TEXT} from "./p07_base_allocation.mjs";

// UPSTREAM-DOCS: C:/Users/munya/.agents/skills/hyperframes/references/overlays.md — preserve source geometry and keep cards clear of protected picture regions.

const PROVIDER = "claude-local";
const MODEL = "claude-opus-5-5";
const TASK = "p07-overlay-resolution";
const OVERLAY_SCHEMA = JSON.parse(fs.readFileSync(new URL("../schemas/OverlayResolutionV1.schema.json", import.meta.url), "utf8"));
const ALIGNMENT_SCHEMA = JSON.parse(fs.readFileSync(new URL("../schemas/NarrationAlignmentV1.schema.json", import.meta.url), "utf8"));
const OPTION_KEYS = ["optionId", "requirementId", "sourceRef", "sourceContentSha256", "pairViewSha256", "rightsRef", "materializationRef", "checkRef", "textSourceRef", "dataSourceRef", "claimRef", "claimRefs", "evidenceRefs", "dataValueBinding", "beatId", "selectedCandidateId", "treatmentId", "kind", "requiresTracking", "startWordId", "endWordId", "cooldownGroup", "entityId", "media", "transform", "anchor", "trackingResult"];

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const text = value => typeof value === "string" && value.trim().length > 0;
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");

function canonical(value, at = "$", ancestors = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError(`non-finite number at ${at}`);
    return value;
  }
  if (Array.isArray(value)) {
    if (ancestors.has(value)) throw new TypeError(`cyclic value at ${at}`);
    ancestors.add(value);
    const result = value.map((row, index) => canonical(row, `${at}[${index}]`, ancestors));
    ancestors.delete(value);
    return result;
  }
  if (!isObject(value) || Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) throw new TypeError(`unsupported value at ${at}`);
  if (ancestors.has(value)) throw new TypeError(`cyclic value at ${at}`);
  ancestors.add(value);
  const result = {};
  for (const key of Object.keys(value).sort()) {
    if (value[key] === undefined) throw new TypeError(`undefined value at ${at}.${key}`);
    result[key] = canonical(value[key], `${at}.${key}`, ancestors);
  }
  ancestors.delete(value);
  return result;
}

function canonicalJson(value) { return JSON.stringify(canonical(value)); }
function hashValue(value) { return sha256(canonicalJson(value)); }
function sameValue(left, right) { return canonicalJson(left) === canonicalJson(right); }
function exactKeys(value, allowed) { return isObject(value) && Object.keys(value).every(key => allowed.includes(key)); }

function wordMap(wordAlignment) {
  if (!isObject(wordAlignment) || !Array.isArray(wordAlignment.words)) throw new TypeError("wordAlignment.words is required");
  const schemaErrors = validateJsonSchema(wordAlignment, ALIGNMENT_SCHEMA);
  if (schemaErrors.length) throw new TypeError(`wordAlignment does not match NarrationAlignmentV1: ${schemaErrors.join("; ")}`);
  const words = new Map();
  wordAlignment.words.forEach((word, index) => {
    if (!isObject(word) || !text(word.wordId) || !Number.isInteger(word.startMs) || !Number.isInteger(word.endMs) || word.startMs < 0 || word.endMs <= word.startMs || words.has(word.wordId)) {
      throw new TypeError(`wordAlignment.words[${index}] is missing, invalid, or duplicated`);
    }
    words.set(word.wordId, {...word, alignmentIndex: index});
  });
  return words;
}

function allocationBeatMap(baseAllocation) {
  if (!isObject(baseAllocation) || !Array.isArray(baseAllocation.beats) || !text(baseAllocation.episodeId)) throw new TypeError("baseAllocation with episodeId and beats is required");
  if (!exactKeys(baseAllocation, ["schemaVersion", "episodeId", "allocationId", "beats", "opusDecisionReceipt", "foldedRuleOutcomes"]) || baseAllocation.schemaVersion !== "StoryboardAllocationV1" || !/^EP\d{3}$/.test(baseAllocation.episodeId) || !text(baseAllocation.allocationId)) throw new TypeError("baseAllocation does not match StoryboardAllocationV1");
  const validReceipt = receipt => {const e=receipt?.routeEvidence;if(e)return exactKeys(receipt,["provider","model","requestId","budgetReservationId","routeEvidence","decisionHash"])&&receipt.provider===e.provider&&receipt.model===e.selectedModel&&receipt.requestId===e.requestId&&receipt.budgetReservationId===e.budgetReservationId&&e.taskName==="p07-base-allocation"&&e.stageId==="P07"&&text(e.sessionId)&&e.sessionId!==e.requestId&&/^sha256:[a-f0-9]{64}$/.test(e.executionHash||"");return exactKeys(receipt, ["provider", "model", "requestId", "budgetReservationId", "decisionHash"]) && receipt.provider === "claude-local" && receipt.model === "claude-opus-5-5" && text(receipt.requestId) && text(receipt.budgetReservationId) && /^[a-f0-9]{64}$/.test(receipt.decisionHash || "");};
  if (!validReceipt(baseAllocation.opusDecisionReceipt)) throw new TypeError("baseAllocation requires its current Opus decision receipt");
  const beats = new Map();
  for (const beat of baseAllocation.beats) {
    if (!exactKeys(beat, ["beatId", "wordStartMs", "wordEndMs", "candidateId", "treatmentId", "opportunityIds", "rationale", "fallbackChain", "parameterOptions", "opusDecisionReceipt"]) || !text(beat.beatId) || !text(beat.candidateId) || !text(beat.treatmentId) || !Number.isInteger(beat.wordStartMs) || !Number.isInteger(beat.wordEndMs) || beat.wordStartMs < 0 || beat.wordEndMs <= beat.wordStartMs || !Array.isArray(beat.opportunityIds) || !beat.opportunityIds.length || beat.opportunityIds.some(id => !text(id)) || !text(beat.rationale) || !Array.isArray(beat.fallbackChain) || !Array.isArray(beat.parameterOptions) || !validReceipt(beat.opusDecisionReceipt) || beats.has(allocationRowKey(beat))) throw new TypeError("baseAllocation has a malformed or duplicate beat/candidate identity");
    beats.set(allocationRowKey(beat), beat);
  }
  return beats;
}

function mediaFile(media) {
  const value = typeof media === "string" ? media : media?.file || media?.path || media?.src;
  if (!text(value) || !fs.existsSync(value) || !fs.statSync(value).isFile()) throw new TypeError("tracked overlay option requires an existing reviewed media file");
  return value;
}

function mediaHash(file) { return sha256(fs.readFileSync(file)); }

function pendingShotList(pendingShots, beats) {
  if (!Array.isArray(pendingShots)) throw new TypeError("pendingShots must be an array");
  for (const [index, row] of pendingShots.entries()) {
    if (!exactKeys(row, ["beatId", "opportunityId", "wordStartMs", "wordEndMs", "pending"]) || row.pending !== true || !text(row.beatId) || !text(row.opportunityId) || !Number.isInteger(row.wordStartMs) || !Number.isInteger(row.wordEndMs) || row.wordEndMs <= row.wordStartMs) throw new TypeError(`pendingShots[${index}] is malformed`);
    if ([...beats.values()].some(beat => beat.beatId === row.beatId && beat.wordStartMs < row.wordEndMs && row.wordStartMs < beat.wordEndMs)) throw new TypeError(`pendingShots[${index}] overlaps an allocated base row`);
  }
  return pendingShots;
}

function prepareOptionContext({baseAllocation, options, wordAlignment, pendingShots = []}) {
  const beats = allocationBeatMap(baseAllocation);
  const words = wordMap(wordAlignment);
  const pending = pendingShotList(pendingShots, beats);
  if (!Array.isArray(options)) throw new TypeError("options must be an array");
  const seen = new Set();
  const rows = options.map((option, index) => {
    const label = `options[${index}]`;
    if (!isObject(option) || !exactKeys(option, OPTION_KEYS)) throw new TypeError(`${label} contains an unexpected field or is not an object`);
    for (const key of ["optionId", "beatId", "selectedCandidateId", "treatmentId", "kind", "startWordId", "endWordId", "cooldownGroup"]) {
      if (!text(option[key])) throw new TypeError(`${label}.${key} is required`);
    }
    const lineageKeys=["requirementId","sourceRef","sourceContentSha256","pairViewSha256","rightsRef","materializationRef","checkRef"];
    if(lineageKeys.some(key=>option[key]!==undefined)){
      for (const key of ["requirementId","sourceRef","rightsRef","materializationRef","checkRef"]) if(!text(option[key]))throw new TypeError(`${label}.${key} is required checked-source lineage`);
      for (const key of ["sourceContentSha256","pairViewSha256"]) if(!/^[a-f0-9]{64}$/.test(option[key]||""))throw new TypeError(`${label}.${key} must be a content hash`);
    }
    for (const key of ["textSourceRef", "dataSourceRef", "claimRef"]) if (option[key] !== undefined && !text(option[key])) throw new TypeError(`${label}.${key} must be a non-empty source reference`);
    for (const key of ["claimRefs", "evidenceRefs"]) if (option[key] !== undefined && (!Array.isArray(option[key]) || !option[key].length || option[key].some(value => !text(value)))) throw new TypeError(`${label}.${key} must contain non-empty source references`);
    if (option.dataValueBinding !== undefined && (!isObject(option.dataValueBinding) || !/^[a-f0-9]{64}$/i.test(option.dataValueBinding.dataValueSetHash || "") ||
        !Array.isArray(option.dataValueBinding.valueIds) || !option.dataValueBinding.valueIds.length || option.dataValueBinding.valueIds.some(value => !text(value))))
      throw new TypeError(`${label}.dataValueBinding must bind current data-value IDs to a data set hash`);
    if (seen.has(option.optionId)) throw new TypeError(`${label}.optionId is duplicated`);
    seen.add(option.optionId);
    if (!text(option.kind)) throw new TypeError(`${label}.kind is required`);
    if (typeof option.requiresTracking !== "boolean") throw new TypeError(`${label}.requiresTracking must be boolean`);
    const normalizedKind = option.kind.toLowerCase();
    if ((normalizedKind === "tracked-annotation" || /(^|[-_])tags?($|[-_])/.test(normalizedKind)) && !option.requiresTracking) throw new TypeError(`${label} tags require render-space tracking`);
    if (option.entityId !== undefined && !text(option.entityId)) throw new TypeError(`${label}.entityId must be a non-empty string when present`);
    const optionStart = words.get(option.startWordId), optionEnd = words.get(option.endWordId);
    const beat = allocationRowForSpan([...beats.values(), ...pending], option.beatId, optionStart?.startMs, optionEnd?.endMs);
    if (!beat) throw new TypeError(`${label} refers to a beat outside the fixed base allocation`);
    // A pending shot has no base candidate yet: only an overlay with its own checked source and no tracking of the base can sit on it.
    if (beat.pending && (option.sourceRef === undefined || option.requiresTracking)) throw new TypeError(`${label} on ladder-pending shot ${beat.opportunityId} needs its own checked source and no base tracking`);
    if (option.selectedCandidateId !== beat.candidateId && option.sourceRef === undefined) throw new TypeError(`${label} candidate does not match the fixed base allocation`);
    const startWord = words.get(option.startWordId), endWord = words.get(option.endWordId);
    if (!startWord || !endWord || endWord.alignmentIndex < startWord.alignmentIndex) throw new TypeError(`${label} has stale or reversed word alignment IDs`);
    if (startWord.startMs < beat.wordStartMs || endWord.endMs > beat.wordEndMs) throw new TypeError(`${label} timing extends beyond its fixed base-allocation beat`);
    if (option.requiresTracking) {
      if (!option.transform) throw new TypeError(`${label} tracked option requires an explicit render transform`);
      if (option.trackingResult !== undefined && !isObject(option.trackingResult)) throw new TypeError(`${label}.trackingResult must be an object when present`);
      if (!isObject(option.anchor)) throw new TypeError(`${label}.anchor is required to bind the tracking interval`);
      const file = mediaFile(option.media);
      return {...option, file, sourceMediaHash: mediaHash(file), wordStartMs: startWord.startMs, wordEndMs: endWord.endMs};
    }
    for (const key of ["media", "transform", "anchor", "trackingResult"]) if (option[key] !== undefined) throw new TypeError(`${label}.${key} is only allowed for tracked overlays`);
    return {...option, file: null, sourceMediaHash: null, wordStartMs: startWord.startMs, wordEndMs: endWord.endMs};
  });
  return {beats, words, rows};
}

function prepareTracking(option) {
  let result;
  if (option.trackingResult !== undefined) result = structuredClone(option.trackingResult);
  else result = trackOverlay({media: option.file, transform: option.transform, anchor: option.anchor});
  const checked = validateTrackingResult(result, {sourceMediaHash: option.sourceMediaHash, ...TRACKING_THRESHOLDS});
  if (!checked.valid) throw new TypeError(`tracking result rejected option ${option.optionId}: ${checked.errors.join("; ")}`);
  const expectedCacheKey = trackingCacheKey({sourceMediaHash: option.sourceMediaHash, transform: option.transform, anchor: option.anchor, algorithm: result.algorithm, trackerVersion: result.trackerVersion});
  if (result.cacheKey !== expectedCacheKey) throw new TypeError(`tracking cache key does not bind the current media, anchor and transform for option ${option.optionId}`);
  if (!sameValue(result.transformMapping, option.transform)) throw new TypeError(`tracking transform mismatch for option ${option.optionId}`);
  return result;
}

function compactOption(option, trackingResult) {
  return {
    optionId: option.optionId,
    beatId: option.beatId,
    selectedCandidateId: option.selectedCandidateId,
    treatmentId: option.treatmentId,
    kind: option.kind,
    startWordId: option.startWordId,
    endWordId: option.endWordId,
    wordStartMs: option.wordStartMs,
    wordEndMs: option.wordEndMs,
    cooldownGroup: option.cooldownGroup,
    ...(option.entityId ? {entityId: option.entityId} : {}),
    ...(trackingResult ? {sourceMediaHash: trackingResult.sourceMediaHash, trackerVersion: trackingResult.trackerVersion, confidence: trackingResult.confidence, coverage: trackingResult.coverage, transformMapping: trackingResult.transformMapping} : {}),
  };
}

function parseResponse(response) {
  if (typeof response?.text === "string"||typeof response === "string") return parsePModelJson(response,{taskName:TASK}).value;
  return response;
}

function validateDecision(value, options) {
  if (!exactKeys(value, ["selectedOptionIds"]) || !Array.isArray(value.selectedOptionIds) || value.selectedOptionIds.some(id => !text(id))) throw modelOutputFault("Opus overlay decision must contain only selectedOptionIds");
  const allowed = new Set(options.map(option => option.optionId));
  if (new Set(value.selectedOptionIds).size !== value.selectedOptionIds.length) throw modelOutputFault("Opus overlay decision contains duplicate option IDs");
  for (const id of value.selectedOptionIds) if (!allowed.has(id)) throw modelOutputFault(`Opus overlay decision fabricated unknown option ID ${id}`);
  return [...value.selectedOptionIds].sort();
}

function maxDensityFor(row, selected) {
  const points = [...new Set(selected.flatMap(item => [item.wordStartMs, item.wordEndMs]).filter(time => time >= row.wordStartMs && time < row.wordEndMs))].sort((a, b) => a - b);
  let max = 1;
  for (const point of points) {
    const active = selected.filter(item => item.wordStartMs <= point && point < item.wordEndMs).length;
    max = Math.max(max, active);
  }
  return max;
}

function protectedRegionRefs(option, trackingResult) {
  return [...new Set([
    ...(option.evidenceRefs || []),
    "protected-region:caption-safe-area",
    ...(trackingResult?.sourceMediaHash ? [`protected-region:subject:${trackingResult.sourceMediaHash}`] : []),
    ...(option.textSourceRef ? [`protected-region:source-text:${option.textSourceRef}`] : []),
  ])].sort();
}

function buildOverlay(option, trackingResult, selectedRows) {
  const regionRefs = protectedRegionRefs(option, trackingResult);
  return {
    optionId: option.optionId,
    beatId: option.beatId,
    selectedCandidateId: option.selectedCandidateId,
    treatmentId: option.treatmentId,
    kind: option.kind,
    requiresTracking: option.requiresTracking,
    startWordId: option.startWordId,
    endWordId: option.endWordId,
    ...(option.entityId ? {entityId: option.entityId} : {}),
    ...Object.fromEntries(["sourceRef", "sourceContentSha256", "pairViewSha256", "rightsRef", "materializationRef", "checkRef", "textSourceRef", "dataSourceRef", "claimRef", "claimRefs", "dataValueBinding"]
      .filter(key => option[key] !== undefined).map(key => [key, structuredClone(option[key])])),
    evidenceRefs: regionRefs,
    sourceMediaHash: trackingResult?.sourceMediaHash ?? null,
    trackerVersion: trackingResult?.trackerVersion ?? null,
    trackingResult: trackingResult ?? null,
    confidence: trackingResult?.confidence ?? null,
    coverage: trackingResult?.coverage ?? null,
    transformMapping: trackingResult?.transformMapping ?? null,
    wordStartMs: option.wordStartMs,
    wordEndMs: option.wordEndMs,
    density: maxDensityFor(option, selectedRows),
    cooldownGroup: option.cooldownGroup,
  };
}

/** Resolve only enumerated overlay options against a fixed base allocation and current word timing. */
export async function resolveOverlays({baseAllocation, options, wordAlignment, opusClient, pendingShots = [], capabilityFloors = null, rhythmPlan = null, rhythmPolicy = null, rhythmRequirements = [], treatmentCategories = {}, treatmentEditorialIntents = null, partId = null, repair: initialRepair = null, repairBudget = null} = {}) {
  const context = prepareOptionContext({baseAllocation, options, wordAlignment, pendingShots});
  if (typeof opusClient !== "function" && typeof opusClient?.complete !== "function") throw new TypeError("opusClient must be callable or provide complete(request)");
  if(!rhythmPlan||rhythmPlan.schemaVersion!=="EditRhythmPlanV1")throw Object.assign(new Error("P07 overlay resolution requires an EditRhythmPlanV1"),{code:"SCHEMA_MISMATCH"});
  const prepared = context.rows.map(option => ({option, trackingResult: option.requiresTracking ? prepareTracking(option) : null}));
  const compactOptions = prepared.map(({option, trackingResult}) => compactOption(option, trackingResult));
  const basePairings = baseAllocation.beats.map(base => {
    const requirement = rhythmRequirements.find(row => row.beatId === base.beatId && (base.opportunityIds || []).includes(row.opportunityId)), plan = requirement?.visualPlan;
    const served = /editorial intent option (\d+)/i.exec(base.rationale || "");
    return {beatId: base.beatId, base: {candidateId: base.candidateId, treatmentId: base.treatmentId, rationale: base.rationale},
      ...(served ? {intentServed: Number(served[1])} : {}), ...(plan?.schemaVersion === "VisualPlanV2" ? {visualPlan: {intent: plan.intent, options: plan.options}} : {})};
  });
  const optionSetHash = hashValue(options);
  const inputIdentity = {baseAllocationHash: hashValue(baseAllocation), wordAlignmentHash: hashValue(wordAlignment), optionSetHash, rhythmPlanHash: hashValue(rhythmPlan), ...(pendingShots.length ? {pendingShotsHash: hashValue(pendingShots)} : {})};
  const requestId = `p07b-${hashValue(inputIdentity).slice(0, 24)}`;
  const systemText = [
    "Choose only useful overlay option IDs from the supplied list. The base media is fixed and must not be changed.",
    "Choose overlays together with the supplied basePairings: judge the combined base+overlay as one editorial choice against the beat's ranked VisualPlanV2 options. An inset document can make footage-plus-document one strong paired option; do not judge the base in isolation or add an overlay that does not improve the declared intent.",
    "Never invent IDs, content, timing, tracking, or data. Prefer fewer overlays when choices are unclear.",
    "Respect the supplied EditRhythmPlanV1: keep section graphics budgets, use heavy/signature treatments only at declared hero beats, and leave every rest window free of graphics and animated overlays.",
    "Return strict JSON only in this exact shape: {\"selectedOptionIds\":[\"option-id\"]}.",
    ...(pendingShots.length ? ["pendingShots are shots whose base footage is still being found and will fill the same word span; judge their overlays on the narration and the overlay's own content."] : []),
    ...(capabilityFloors ? ["capabilityFloors are the channel's locked minimum shares of shots per capability across the episode (e.g. annotation over real media); where an option of an under-served capability fits the narration, select it - a tracked annotation option was grounded on its subject by two independent models."] : []),
  ].join("\n");
  const payload={episodeId:baseAllocation.episodeId,baseAllocation,basePairings,wordAlignmentHash:inputIdentity.wordAlignmentHash,optionSetHash,options:compactOptions,rhythmPlan:{heroBeatIds:rhythmPlan.heroBeatIds,sections:rhythmPlan.sections.map(section=>({sectionId:section.sectionId,startMs:section.startMs,endMs:section.endMs,heroBeatIds:section.heroBeatIds,restWindows:section.restWindows,graphicsBudget:section.graphicsBudget}))},...(pendingShots.length?{pendingShots}:{}),...(capabilityFloors?{capabilityFloors}:{})};
  const decide=async({attempt=0,repair:repairPayload=null}={})=>{
  const userText=JSON.stringify(repairPayload?{...payload,repair:repairPayload}:payload);
  let response;
  try {
    const call = typeof opusClient === "function" ? opusClient : opusClient.complete.bind(opusClient);
    const request={task:TASK,...(!opusClient?.managedEditorialBudget?{provider:PROVIDER,model:MODEL}:{}),systemText,userText,jsonMode:true,requestedOutputTokens:1200,reasoningEffort:"high"};
    if(typeof opusClient==="function")request.requestId=attempt?`${requestId}-r${attempt}`:requestId;
    response = await call(request);
  } catch(error) {
    throw editorialCallError("P07b editorial overlay selection is unavailable",error);
  }
  if (response?.errorClass || response?.error) throw editorialCallError("Opus overlay selection is unavailable; P07b must pause",{code:response.code,errorClass:response.errorClass||"AUTH_UNAVAILABLE",nextEligibleAt:response.nextEligibleAt});
  if(response?.routeEvidence){if(response.routeEvidence.taskName!==TASK||![["claude-local","claude-opus-5-5"],["codex-subscription","gpt-6-astra"],["codex-subscription","gpt-6-sol"]].some(([p,m])=>p===response.provider&&m===response.model))throw new TypeError("overlay decision has invalid configured editorial route evidence");}else if ((response?.provider||response?.authoredBy?.provider) !== PROVIDER || (response?.model||response?.authoredBy?.model) !== MODEL) throw new TypeError("overlay decision did not come from the configured production Opus route");
  let decision;
  try { decision = parseResponse(response); } catch { throw modelOutputFault("Opus overlay decision is not valid JSON"); }
  const selectedIds = validateDecision(decision, context.rows);
  const byId = new Map(prepared.map(row => [row.option.optionId, row]));
  const selected = selectedIds.map(id => byId.get(id));
  const selectedRows = selected.map(({option}) => ({wordStartMs: option.wordStartMs, wordEndMs: option.wordEndMs}));
  const authoredRequestId = response.requestId || response.authoredBy?.requestId;
  if (!text(authoredRequestId)) throw new TypeError("Opus overlay decision is missing its request receipt");
  const overlays = selected.map(({option, trackingResult}) => buildOverlay(option, trackingResult, selectedRows));
  const value = {
    schemaVersion: "OverlayResolutionV1",
    episodeId: baseAllocation.episodeId,
    resolutionId: `overlay-v1-${authoredRequestId.replace(/[^a-zA-Z0-9-]/g, "-")}`,
    baseAllocationHash: inputIdentity.baseAllocationHash,
    wordAlignmentHash: inputIdentity.wordAlignmentHash,
    overlays,
    opusDecisionReceipt: {provider: response.provider||PROVIDER, model: response.model||MODEL, requestId: authoredRequestId, ...(response?.routeEvidence?{budgetReservationId:response.budgetReservationId,routeEvidence:response.routeEvidence}:{}), decisionHash: hashValue({selectedOptionIds: selectedIds})},
  };
  const checked = validateOverlayResolution(value, {baseAllocation, options, wordAlignment, pendingShots});
  if (!checked.valid) throw modelOutputFault(`overlay resolution rejected: ${checked.errors.join("; ")}`,checked.errors);
  if(treatmentEditorialIntents){const pairing=validateBaseOverlayIntentPairs({baseAllocation,overlays:value,options,requirements:rhythmRequirements,map:treatmentEditorialIntents});if(!pairing.ok)throw modelOutputFault(`base+overlay editorial pairing rejected: ${pairing.errors.join("; ")}`,pairing.errors);}
  const rhythmErrors=validateAllocationFitsRhythm({allocation:baseAllocation,overlays:value,rhythmPlan,requirements:rhythmRequirements,treatmentCategories,policy:rhythmPolicy});
  if(rhythmErrors.length)throw modelOutputFault(`Opus overlay selection violates the edit rhythm plan: ${rhythmErrors.join("; ")}`,rhythmErrors);
  return value;
  };
  // W583: one repair re-ask per part in total (validation and the caller's reviewer repair share repairBudget), then QA_BLOCK.
  const repairs=repairBudget||{left:1};
  const decideOrBlock=async request=>{try{return await decide(request);}catch(error){if(error?.modelOutputFault)throw partRepairBlock("overlay resolution",partId,error.errors);throw error;}};
  if(initialRepair)return decideOrBlock({attempt:1,repair:initialRepair});
  try{return await decide();}catch(error){
    if(!error?.modelOutputFault)throw error;
    if(repairs.left<1)throw partRepairBlock("overlay resolution",partId,error.errors);
    repairs.left--;return decideOrBlock({attempt:1,repair:{instruction:VALIDATION_REPAIR_TEXT,errors:error.errors.slice(0,20).map(row=>String(row).slice(0,500))}});
  }
}

/** Validate schema, exact option lineage, current hashes, tracking, density, cooldown and readability. */
/** Deterministic identity of a resolution merged from per-chapter Opus parts. */
export function mergedOverlayResolutionId(partResolutionIds) {
  return `overlay-v1-merged-${sha256(JSON.stringify(partResolutionIds)).slice(0, 24)}`;
}
const receiptResolutionId = receipt => `overlay-v1-${receipt.requestId.replace(/[^a-zA-Z0-9-]/g, "-")}`;
export function validateOverlayResolution(value, context = {}) {
  const errors = validateJsonSchema(value, OVERLAY_SCHEMA).map(error => `schema: ${error}`);
  let prepared;
  try { prepared = prepareOptionContext(context); }
  catch (error) { return {valid: false, errors: [...errors, error.message]}; }
  let baseHash, alignmentHash;
  try {
    baseHash = hashValue(context.baseAllocation);
    alignmentHash = hashValue(context.wordAlignment);
  } catch (error) {
    return {valid: false, errors: [...errors, `input identity is invalid: ${error.message}`]};
  }
  if (!isObject(value)) return {valid: false, errors: [...errors, "resolution must be an object"]};
  if (value.episodeId !== context.baseAllocation.episodeId || context.wordAlignment.episodeId && value.episodeId !== context.wordAlignment.episodeId) errors.push("episodeId does not match the current base allocation and word alignment");
  if (value.baseAllocationHash !== baseHash) errors.push("base allocation hash is stale");
  if (value.wordAlignmentHash !== alignmentHash) errors.push("word alignment hash is stale");
  const receipt = value.opusDecisionReceipt;
  const routeReceipt=receipt?.routeEvidence,validEditorial=routeReceipt&&routeReceipt.taskName===TASK&&routeReceipt.stageId==="P07"&&receipt.provider===routeReceipt.provider&&receipt.model===routeReceipt.selectedModel&&receipt.requestId===routeReceipt.requestId&&receipt.budgetReservationId===routeReceipt.budgetReservationId&&text(routeReceipt.sessionId)&&routeReceipt.sessionId!==routeReceipt.requestId&&/^sha256:[a-f0-9]{64}$/.test(routeReceipt.policyHash||"")&&/^sha256:[a-f0-9]{64}$/.test(routeReceipt.executionHash||"")&&[["claude-local","claude-opus-5-5"],["codex-subscription","gpt-6-astra"],["codex-subscription","gpt-6-sol"]].some(([p,m])=>routeReceipt.provider===p&&routeReceipt.selectedModel===m);if(!(validEditorial||receipt?.provider===PROVIDER&&receipt?.model===MODEL&&text(receipt?.requestId)))errors.push("a current editorial request receipt is required");
  const rows = Array.isArray(value.overlays) ? value.overlays : [];
  const optionMap = new Map(prepared.rows.map(option => [option.optionId, option]));
  const ids = rows.map(row => row?.optionId);
  if (ids.some(id => !text(id)) || new Set(ids).size !== ids.length) errors.push("overlay option IDs are missing or duplicated");
  if (rows.some((row, index) => index > 0 && String(rows[index - 1]?.optionId || "") > String(row?.optionId || ""))) errors.push("overlays must be in deterministic optionId order");
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index], option = optionMap.get(row?.optionId), label = `overlays[${index}]`;
    if (!option) { errors.push(`${label} refers to an unknown or fabricated option ID`); continue; }
    for (const key of ["beatId", "selectedCandidateId", "treatmentId", "kind", "requiresTracking", "startWordId", "endWordId", "wordStartMs", "wordEndMs", "cooldownGroup"]) {
      if (row[key] !== option[key]) errors.push(`${label}.${key} does not match its enumerated option and current alignment`);
    }
    if ((row.entityId ?? null) !== (option.entityId ?? null)) errors.push(`${label}.entityId does not match its enumerated option`);
    for (const key of ["sourceRef", "sourceContentSha256", "pairViewSha256", "rightsRef", "materializationRef", "checkRef", "textSourceRef", "dataSourceRef", "claimRef", "claimRefs", "dataValueBinding"])
      if (!sameValue(row[key] ?? null, option[key] ?? null)) errors.push(`${label}.${key} does not match its checked option lineage`);
    if (!sameValue(row.evidenceRefs, protectedRegionRefs(option, row.trackingResult))) errors.push(`${label}.evidenceRefs do not bind its checked sources and required protected regions`);
    if (option.requiresTracking) {
      const checked = validateTrackingResult(row.trackingResult, {sourceMediaHash: option.sourceMediaHash, ...TRACKING_THRESHOLDS});
      errors.push(...checked.errors.map(error => `${label}: ${error}`));
      try {
        const expectedCacheKey = trackingCacheKey({sourceMediaHash: option.sourceMediaHash, transform: option.transform, anchor: option.anchor, algorithm: row.trackingResult?.algorithm, trackerVersion: row.trackingResult?.trackerVersion});
        if (row.trackingResult?.cacheKey !== expectedCacheKey) errors.push(`${label} tracking cache key does not bind the current media, anchor and transform`);
      } catch (error) { errors.push(`${label} tracking cache identity is invalid: ${error.message}`); }
      if (row.sourceMediaHash !== option.sourceMediaHash || row.trackerVersion !== row.trackingResult?.trackerVersion || row.confidence !== row.trackingResult?.confidence || row.coverage !== row.trackingResult?.coverage) errors.push(`${label} tracking summary does not match current source and TrackingResultV1`);
      if (!sameValue(row.transformMapping, option.transform) || !sameValue(row.transformMapping, row.trackingResult?.transformMapping)) errors.push(`${label} transform mapping is stale or mismatched`);
      if (option.trackingResult !== undefined && !sameValue(row.trackingResult, option.trackingResult)) errors.push(`${label} tracking result differs from the supplied current tracking evidence`);
    } else if (row.sourceMediaHash !== null || row.trackerVersion !== null || row.trackingResult !== null || row.confidence !== null || row.coverage !== null || row.transformMapping !== null) {
      errors.push(`${label} includes tracking evidence for an untracked overlay`);
    }
  }
  const parts = value.partResolutions;
  if (parts !== undefined) {
    // A merged resolution binds every chapter part to its own Opus request; the top-level receipt is the first part's.
    // Each part's decision hash covers only that part's selection, so the parts' selections must partition the merged overlays.
    if (!Array.isArray(parts) || parts.length < 2 || parts.some(part => !text(part?.opusDecisionReceipt?.requestId) || part.resolutionId !== receiptResolutionId(part.opusDecisionReceipt)) || new Set(parts.map(part => part?.chapterId)).size !== parts.length) errors.push("merged resolution parts do not bind their Opus request receipts");
    else if (value.resolutionId !== mergedOverlayResolutionId(parts.map(part => part.resolutionId)) || !sameValue(receipt, parts[0].opusDecisionReceipt)) errors.push("merged resolutionId does not bind its part receipts");
    else {
      if (parts.some(part => !Array.isArray(part.selectedOptionIds) || part.opusDecisionReceipt.decisionHash !== hashValue({selectedOptionIds: part.selectedOptionIds}))) errors.push("a merged part's Opus decision hash does not match its selected option IDs");
      const partIds = parts.flatMap(part => Array.isArray(part.selectedOptionIds) ? part.selectedOptionIds : []);
      if (new Set(partIds).size !== partIds.length || !sameValue([...partIds].sort(), [...ids].sort())) errors.push("merged part selections do not partition the resolved option IDs");
    }
  } else {
    if (receipt?.decisionHash !== hashValue({selectedOptionIds: ids})) errors.push("Opus decision hash does not match the resolved option IDs");
    if (text(receipt?.requestId) && value.resolutionId !== receiptResolutionId(receipt)) errors.push("resolutionId does not match its Opus request receipt");
  }
  for (const row of rows) if (Number.isInteger(row?.density) && row.density !== maxDensityFor(row, rows)) errors.push(`overlay ${row.optionId} density is not the deterministic overlap count`);
  const policy = validateOverlayDensityReadability(rows, {wordAlignment: context.wordAlignment});
  errors.push(...policy.errors);
  return {valid: errors.length === 0, errors};
}
