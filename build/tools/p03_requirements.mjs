import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {validate as validateJsonSchema} from "./lib/schema_check.mjs";
import {validateScriptPackage} from "./lib/script_package.mjs";
import {validateNarrationAlignment} from "./lib/narration_alignment.mjs";
import {hashTreatmentRegistrySnapshot} from "./lib/channel_profile_builder.mjs";
import {approvalContentHash, profileHash, validateChannelProfile} from "./lib/channel_profile_validator.mjs";
import {runPStage,readPArtifact} from "./lib/p_stage_runtime.mjs";
import {adaptS09RequirementCoverage} from "./lib/p_planning_adapters.mjs";
import {assertCatalogMatchesSnapshot,deriveCandidateTreatmentIds,fitTreatment,opportunityKindForRule,treatmentFitCatalogFor} from "./lib/treatment_ranking.mjs";
import {loadFrozenShotPacing,planBeatShots,shotBandFor,validateShotPacing} from "./lib/shot_pacing.mjs";
import {opportunityUnitKey,requiresOverlay,shotRuleId} from "./lib/shot_units.mjs";
import {attachVisualPlans, assertVisualPlanCapacity, claimLevelForPlan} from "./lib/p03_visual_plan.mjs";
import {createPRouteClients} from "./lib/p_route_clients.mjs";
import {loadChannelTargetLock} from "./lib/p00_context.mjs";
import {loadTreatmentCategories} from "./lib/media_role_policy.mjs";
import {loadTreatmentRegistry} from "./lib/treatment_registry.mjs";
import {loadPlatformCompliance} from "./lib/platform_compliance.mjs";
import {tagSpatialRequirements} from "./lib/p_spatial_routing.mjs";

const SCHEMA_DIR = fileURLToPath(new URL("../schemas/", import.meta.url));
const SCRIPT_SCHEMA = JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, "ScriptPackageV2.schema.json"), "utf8"));
const ALIGNMENT_SCHEMA = JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, "NarrationAlignmentV1.schema.json"), "utf8"));
const PROFILE_SCHEMA = JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, "ChannelProfileV2.schema.json"), "utf8"));
const PROFILE_V3_SCHEMA = JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, "ChannelProfileV3.schema.json"), "utf8"));
const RECEIPT_SCHEMA = JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, "RequirementDerivationReceiptV1.schema.json"), "utf8"));
const REQUIREMENT_SCHEMA = JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, "VisualRequirementV1.schema.json"), "utf8"));
const REQUIREMENT_SET_SCHEMA = JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, "VisualRequirementSetV1.schema.json"), "utf8"));
const OPPORTUNITY_SCHEMA = JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, "TreatmentOpportunityV2.schema.json"), "utf8"));

const DATA_KINDS = new Set(["coordinates", "entity", "numeric-series", "paired-states", "media-candidate", "model3d", "source-claim", "chapter-boundary"]);
const TRIGGER_FIELDS = new Set(["entity", "era", "date", "place", "action", "claim", "source", "negativeContext", "chapter", "chapterBoundary",
  "structure_mechanism_or_scale_opportunity", "matching_angle", "unit", "value", "single_headline", "distance", "endpoints", "route", "coordinates", "trackable", "subject"]);
const EPISODE = /^EP\d{3}$/;
const WORD_ID = /^w-\d{6}$/;
const HASH = /^[a-f0-9]{64}$/;
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const text = value => typeof value === "string" && value.trim().length > 0;
const lexical = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const unique = values => [...new Set(values)];
const fail = (code, message, details) => Object.assign(new Error(message), {code, ...(details ? {details} : {})});

function stable(value, seen = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw fail("SCHEMA_MISMATCH", "P03 inputs must contain only finite JSON numbers");
    return JSON.stringify(value);
  }
  if (typeof value !== "object") throw fail("SCHEMA_MISMATCH", "P03 inputs must be JSON serializable");
  if (seen.has(value)) throw fail("SCHEMA_MISMATCH", "P03 inputs must not contain cycles");
  seen.add(value);
  let output;
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) if (!Object.hasOwn(value, index)) throw fail("SCHEMA_MISMATCH", "P03 inputs must not contain sparse arrays");
    output = `[${value.map(row => stable(row, seen)).join(",")}]`;
  } else {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw fail("SCHEMA_MISMATCH", "P03 inputs must contain only plain objects");
    output = `{${Object.keys(value).sort(lexical).map(key => `${JSON.stringify(key)}:${stable(value[key], seen)}`).join(",")}}`;
  }
  seen.delete(value);
  return output;
}

function hashValue(value) {
  return crypto.createHash("sha256").update(stable(value), "utf8").digest("hex");
}

function requireSchema(value, schema, label) {
  const errors = validateJsonSchema(value, schema);
  if (errors.length) throw fail("SCHEMA_MISMATCH", `${label} failed schema validation${value?.opportunityId ? ` (${value.opportunityId})` : ""}: ${errors.slice(0, 3).join("; ")}`, errors);
}

function requireAlignmentSchema(value) {
  const schemaValue = {...value, words:value.words.map(({confidenceSource:_source,...word})=>word)};
  requireSchema(schemaValue, ALIGNMENT_SCHEMA, "NarrationAlignmentV1");
}

function withoutFormatKeyword(value) {
  if (Array.isArray(value)) return value.map(withoutFormatKeyword);
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => key !== "format")
    .map(([key, row]) => [key, withoutFormatKeyword(row)]));
}

function validateCapabilitySnapshotShape(snapshot) {
  const keys = ["schemaVersion", "registryHash", "engineCommit", "profileId", "treatments"];
  if (!isObject(snapshot) || Object.keys(snapshot).some(key => !keys.includes(key)) || keys.some(key => !Object.hasOwn(snapshot, key)) ||
      snapshot.schemaVersion !== "CapabilitySnapshotV1" || !HASH.test(snapshot.registryHash || "") ||
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(snapshot.engineCommit || "") || !text(snapshot.profileId) ||
      !Array.isArray(snapshot.treatments) || !snapshot.treatments.length) {
    throw fail("SCHEMA_MISMATCH", "CapabilitySnapshotV1 has an invalid top-level shape");
  }
  const ids = new Set();
  let previousId = null;
  for (const row of snapshot.treatments) {
    const rowKeys = ["id", "status", "qualificationRefs", "requiredDataKinds", "rendererDependencies", "fallbackTreatmentIds"];
    if (!isObject(row) || Object.keys(row).some(key => !rowKeys.includes(key)) || rowKeys.some(key => !Object.hasOwn(row, key)) ||
        !text(row.id) || ids.has(row.id) || previousId !== null && lexical(previousId, row.id) >= 0 || !["enabled", "qualified", "blocked", "deprecated"].includes(row.status) ||
        !Array.isArray(row.qualificationRefs) || row.qualificationRefs.some(ref => !HASH.test(ref)) || new Set(row.qualificationRefs).size !== row.qualificationRefs.length ||
        !(row.requiredDataKinds === null || Array.isArray(row.requiredDataKinds) && row.requiredDataKinds.every(kind => text(kind) && DATA_KINDS.has(kind)) && new Set(row.requiredDataKinds).size === row.requiredDataKinds.length) ||
        !(row.rendererDependencies === null || Array.isArray(row.rendererDependencies) && row.rendererDependencies.every(dep =>
          isObject(dep) && Object.keys(dep).length === 2 && text(dep.rendererId) && HASH.test(dep.manifestHash || ""))) ||
        !Array.isArray(row.fallbackTreatmentIds) || row.fallbackTreatmentIds.some(id => !text(id)) || new Set(row.fallbackTreatmentIds).size !== row.fallbackTreatmentIds.length) {
      throw fail("SCHEMA_MISMATCH", "CapabilitySnapshotV1 contains an invalid or duplicate treatment row");
    }
    if (row.status === "qualified" && (!row.qualificationRefs.length || row.requiredDataKinds === null || row.rendererDependencies === null)) {
      throw fail("SCHEMA_MISMATCH", `Qualified treatment ${row.id} is missing qualification, data-kind, or renderer declarations`);
    }
    ids.add(row.id);
    previousId = row.id;
  }
  for (const row of snapshot.treatments) {
    if (row.fallbackTreatmentIds.some(id => !ids.has(id) || id === row.id)) {
      throw fail("SCHEMA_MISMATCH", `Capability snapshot treatment ${row.id} has an unknown or self fallback`);
    }
  }
}

function requireInputShape(scriptPackage, narrationAlignment, channelProfile, capabilitySnapshot, root = process.cwd()) {
  const scriptValidation = validateScriptPackage(scriptPackage);
  if (!scriptValidation.valid) throw fail("SCHEMA_MISMATCH", "ScriptPackageV2 is invalid", scriptValidation.errors);
  requireSchema(scriptPackage, withoutFormatKeyword(SCRIPT_SCHEMA), "ScriptPackageV2");
  for (const source of scriptPackage.sourceRefs) {
    try {
      const parsed = new URL(source.url);
      if (!parsed.protocol) throw new Error("missing URI scheme");
    } catch {
      throw fail("SCHEMA_MISMATCH", `ScriptPackageV2 source ${source.sourceRefId} has an invalid URI`);
    }
  }

  const alignmentValidation = validateNarrationAlignment(narrationAlignment);
  if (!alignmentValidation.valid) throw fail("SCHEMA_MISMATCH", "NarrationAlignmentV1 is invalid", alignmentValidation.errors);
  // confidenceSource is a P02 extension validated by validateNarrationAlignment;
  // the retained S05 base schema predates that field.
  requireAlignmentSchema(narrationAlignment);

  validateCapabilitySnapshotShape(capabilitySnapshot);
  if (capabilitySnapshot.profileId !== channelProfile?.profileId) {
    throw fail("STALE_CHECKPOINT", "Capability snapshot profileId does not match the approved channel profile");
  }
  const profileSchema = channelProfile?.schemaVersion === "ChannelProfileV3" ? PROFILE_V3_SCHEMA : PROFILE_SCHEMA;
  requireSchema(channelProfile, profileSchema, channelProfile?.schemaVersion === "ChannelProfileV3" ? "ChannelProfileV3" : "ChannelProfileV2");
  if (channelProfile.status !== "APPROVED") throw fail("CAPABILITY_UNAVAILABLE", "P03 requires an approved channel profile");
  if (channelProfile.registrySnapshotHash !== hashTreatmentRegistrySnapshot(capabilitySnapshot)) {
    throw fail("STALE_CHECKPOINT", "ChannelProfileV2 is bound to a different capability snapshot");
  }
  if (channelProfile.profileHash !== profileHash(channelProfile)) throw fail("STALE_CHECKPOINT", "ChannelProfileV2 profileHash does not match its contents");
  const approval = channelProfile.userApproval;
  const approvalHash = approvalContentHash(approval.statement, approval.approvedAt);
  if (approvalHash !== approval.contentHash) throw fail("SCHEMA_MISMATCH", "ChannelProfileV2 user approval hash is invalid");
  if (channelProfile.schemaVersion === "ChannelProfileV3") {
    const checked = validateChannelProfile(channelProfile, {root, registrySnapshot: capabilitySnapshot});
    if (!checked.ok) throw fail("SCHEMA_MISMATCH", `ChannelProfileV3 failed current validation: ${checked.errors.map(row => `${row.path} ${row.code}: ${row.message}`).join("; ")}`);
  } else if (channelProfile.schemaVersion !== "ChannelProfileV2") {
    throw fail("SCHEMA_MISMATCH", "P03 requires an approved ChannelProfileV2 or ChannelProfileV3");
  }

  const treatmentById = new Map();
  for (const row of capabilitySnapshot.treatments) {
    if (treatmentById.has(row.id)) throw fail("SCHEMA_MISMATCH", `Capability snapshot repeats treatment ID ${row.id}`);
    treatmentById.set(row.id, row);
  }
  return {treatmentById};
}

function tokenize(value) {
  return String(value).toLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) || [];
}

function wordIndex(alignment) {
  const byId = new Map();
  alignment.words.forEach((word, index) => byId.set(word.wordId, index));
  return byId;
}

function locateBeatWords(beat, chapter, alignment, byWordId, cursor) {
  const boundSpans = alignment.__retainedBeatWordSpans;
  if (boundSpans) {
    const span = boundSpans.get(beat.beatId);
    if (!span) throw fail("MISSING_FIELD", `P02 has no bound word span for meaningful beat ${beat.beatId}`);
    const startIndex=byWordId.get(span.startWordId),endIndex=byWordId.get(span.endWordId);
    const chapterStart=byWordId.get(chapter.startWordId),chapterEnd=byWordId.get(chapter.endWordId);
    if(!Number.isInteger(startIndex)||!Number.isInteger(endIndex)||startIndex>endIndex||startIndex<chapterStart||endIndex>chapterEnd||startIndex<cursor||
       alignment.words[startIndex]?.startMs!==span.startMs||alignment.words[endIndex]?.endMs!==span.endMs) throw fail("STALE_CHECKPOINT",`P02 beat word span for ${beat.beatId} is stale or outside its chapter`);
    return {startIndex,endIndex};
  }
  const expected = tokenize(beat.narration);
  if (!expected.length) throw fail("MISSING_FIELD", `Beat ${beat.beatId} narration has no matchable words`);
  const chapterStart = byWordId.get(chapter.startWordId);
  const chapterEnd = byWordId.get(chapter.endWordId);
  if (!Number.isInteger(chapterStart) || !Number.isInteger(chapterEnd) || chapterStart > chapterEnd) {
    throw fail("SCHEMA_MISMATCH", `Alignment chapter ${chapter.chapterId} has an invalid word frontier`);
  }
  const from = Math.max(chapterStart, cursor);
  for (let start = from; start + expected.length - 1 <= chapterEnd; start++) {
    let matches = true;
    for (let offset = 0; offset < expected.length; offset++) {
      if (tokenize(alignment.words[start + offset].text).join(" ") !== expected[offset]) { matches = false; break; }
    }
    if (matches) return {startIndex: start, endIndex: start + expected.length - 1};
  }
  throw fail("MISSING_FIELD", `Beat ${beat.beatId} narration does not map to an ordered word span in ${chapter.chapterId}`);
}

function contextForBeat(beat, scriptPackage, indices) {
  const pick = (map, ids, label) => ids.map(id => {
    const row = map.get(id);
    if (!row) throw fail("MISSING_FIELD", `Beat ${beat.beatId} references unknown ${label} ID ${id}`);
    return row;
  });
  const entities = pick(indices.entities, beat.entityIds, "entity").map(entity => {
    const aliases = indices.aliasesByEntity.get(entity.entityId) || [];
    const conflictsWith = (entity.conflictsWith || []).map(id => indices.entities.get(id)?.name).filter(Boolean);
    return {entityId: entity.entityId, name: entity.name, type: entity.type, aliases, conflictsWith};
  });
  const eras = pick(indices.dates, beat.dateIds, "date").map(date => ({dateId: date.dateId, label: date.label, fromYear: date.startYear, toYear: date.endYear}));
  const places = pick(indices.places, beat.placeIds, "place").map(place => ({placeId: place.placeId, label: place.label}));
  const actions = pick(indices.actions, beat.actionIds, "action").map(action => ({actionId: action.actionId, label: action.label}));
  const claims = pick(indices.claims, beat.claimIds, "claim").map(claim => ({
    claimId: claim.claimId,
    text: claim.text,
    sourceRefIds: [...claim.sourceRefIds],
  }));
  const sourceRefIds = unique([...beat.sourceRefIds, ...claims.flatMap(claim => claim.sourceRefIds)]);
  const sources = pick(indices.sources, sourceRefIds, "source").map(source => ({sourceRefId: source.sourceRefId, title: source.title, url: source.url}));
  const negativeContext = pick(indices.negativeContext, beat.negativeContextIds, "negative-context").map(row => ({
    negativeContextId: row.negativeContextId,
    mustAvoid: [...row.mustAvoid],
  }));
  const sourceSpan = {
    claimIds: [...beat.claimIds],
    sourceRefIds: sourceRefIds.sort(lexical),
    wordIds: [],
    startMs: 0,
    endMs: 0,
  };
  return {context: {entities, eras, places, actions, claims, sources, negativeContext}, sourceSpan};
}

function ruleFieldsPresent(requiredFields, context, sourceSpan, chapterId, beat, scriptPackage) {
  const claimText = context.claims.map(row => row.text).join(" ");
  const numericClaims = context.claims.filter(row => /(?:\d+(?:\.\d+)?|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|million|billion)\b)/iu.test(row.text));
  const placeRows = context.places.map(row => scriptPackage.places.find(place => place.placeId === row.placeId)).filter(Boolean);
  const unitInEvidence = /\b(?:metres?|meters?|kilomet(?:er|re)s?|miles?|feet|foot|tons?|tonnes?|degrees?|percent|hours?|days?|years?|kg|mph|km\/h)\b/iu.test(claimText);
  const placeCoordinates = placeRows.length > 0 && placeRows.every(row => Array.isArray(row.coordinates) && row.coordinates.length === 2 && row.coordinates.every(Number.isFinite));
  const available = {
    structure_mechanism_or_scale_opportunity: Boolean(context.actions.length && (context.claims.length || context.entities.length || context.places.length)),
    matching_angle: context.places.length > 0 && context.entities.length > 0,
    unit: numericClaims.length > 0 && unitInEvidence,
    value: numericClaims.length > 0,
    single_headline: numericClaims.length === 1,
    distance: numericClaims.some(row => /\b(?:distance|kilomet(?:er|re)|mile|metre|meter|feet|foot)\b/iu.test(row.text)),
    endpoints: context.places.length >= 2,
    route: context.places.length >= 2 && context.actions.length > 0,
    // F21: P01 places never carry coordinates; P04 resolves each place's coordinates as the rule's required "coordinates" data kind
    // (Wikidata first) and an unresolved place fails there. Requiring them here made every place map rule dead.
    coordinates: placeCoordinates || placeRows.length > 0 && placeRows.every(row => text(row.label)),
    // F21 part B: a named entity on the beat can be tracked; P06 decides per candidate (two-model subject grounding, IoU >= 0.5)
    // and only grounded candidates become tracked options. The rule's untracked form (callout) keeps the requirement coverable.
    // (Hard-coded false made the tracked-annotation rule dead: no later stage ever supplied the evidence.)
    trackable: context.entities.length > 0,
    subject: context.entities.length + context.places.length + context.actions.length > 0,
    entity: context.entities.length > 0,
    era: context.eras.length > 0,
    date: context.eras.length > 0,
    place: context.places.length > 0,
    action: context.actions.length > 0,
    claim: context.claims.length > 0,
    source: context.sources.length > 0,
    negativeContext: context.negativeContext.length > 0,
    chapter: text(chapterId),
    chapterBoundary: text(chapterId) && sourceSpan.wordIds.length > 0,
  };
  void beat;
  return requiredFields.every(field => available[field] === true);
}

function validateRule(rule, requiredness, treatmentById) {
  if (!isObject(rule) || !text(rule.ruleId) || !isObject(rule.trigger) || !text(rule.trigger.event) || !Array.isArray(rule.trigger.requiredFields)) {
    throw fail("SCHEMA_MISMATCH", `${requiredness} profile rule is missing a typed ID or trigger`);
  }
  if (!rule.trigger.requiredFields.every(field => typeof field === "string" && TRIGGER_FIELDS.has(field)) || new Set(rule.trigger.requiredFields).size !== rule.trigger.requiredFields.length) {
    throw fail("SCHEMA_MISMATCH", `Profile rule ${rule.ruleId} has an unknown or duplicate trigger field`);
  }
  if (!Array.isArray(rule.requiredDataKinds) || rule.requiredDataKinds.some(kind => !DATA_KINDS.has(kind)) || new Set(rule.requiredDataKinds).size !== rule.requiredDataKinds.length) {
    throw fail("SCHEMA_MISMATCH", `Profile rule ${rule.ruleId} has an unknown or duplicate data kind`);
  }
  const preferred = rule.preferredTreatmentIds;
  if (!Array.isArray(preferred) || preferred.some(id => !text(id)) || new Set(preferred).size !== preferred.length) {
    throw fail("SCHEMA_MISMATCH", `Profile rule ${rule.ruleId} has invalid preferredTreatmentIds`);
  }
  for (const id of preferred) {
    const treatment = treatmentById.get(id);
    if (!treatment) throw fail("SCHEMA_MISMATCH", `Profile rule ${rule.ruleId} references unknown treatment ID ${id}`);
    if (treatment.status !== "qualified") continue;
    for (const requiredKind of treatment.requiredDataKinds) {
      if (!rule.requiredDataKinds.includes(requiredKind)) throw fail("SCHEMA_MISMATCH", `Profile rule ${rule.ruleId} omits required data kind ${requiredKind} for treatment ${id}`);
    }
  }
  // Preferences are non-exclusive (W439): candidates are derived from capability fit at derivation time.
  return {requiredness, ruleId: rule.ruleId, rule};
}

/**
 * Enforce the profile's own scheduling fields on rule-derived requirements (F20, 2026-10-16). Before this, every beat whose trigger
 * fields were present got every rule: EP001 had 50 chapter_open and 50 phase_change essentials on the SAME 50 shots, so P07 faced
 * shots needing a 3D cutaway and a before/after wipe at once. Deterministic (priority below):
 * a row is kept only when its duration meets minDurationMs; a `scope: "chapter"` rule fires once per chapter (its earliest
 * eligible beat: the chapter opener); rows of one cooldownGroup are at least minSpacingMs apart; a rule has at most maxCount rows in
 * any 60 s window (the validator's pacing window); and one shot carries at most globalLimits.maxSimultaneousTreatments rule rows.
 */
export function scheduleRuleRequirements(requirements, validatedRules, globalLimits = {}, {floorByRuleId = new Map(), shotsPerBeat = new Map()} = {}) {
  // Rule rows are beat-wide here (shots are split afterwards), so a beat that splits into N shots holds up to N x maxSimultaneousTreatments
  // rule rows; splitBaseShots then anchors each row on its own shot (F21: one rule per BEAT starved charts once place maps fired).
  // Priority: chapter-scope rules (positional openers), then the channel's locked capability floor the rule serves (F21: a rule whose
  // treatments carry a floored category - maps, annotation over real media - claims a contested shot before an unfloored one, so the
  // locked visual identity is reachable), then trigger specificity (more required evidence fields: a sourced number with
  // value+unit+source outranks a place+entity heuristic), then requiredness and profile order.
  const rank = ({rule, requiredness}, index) => [rule.scope === "chapter" ? 0 : 1, -(floorByRuleId.get(rule.ruleId) || 0), -rule.trigger.requiredFields.length, requiredness === "essential" ? 0 : 1, index];
  const ranked = validatedRules.map((row, index) => ({ruleId: row.rule.ruleId, key: rank(row, index)})).sort((x, y) => x.key.reduce((d, v, i) => d || v - y.key[i], 0));
  const priority = new Map(ranked.map((row, index) => [row.ruleId, index]));
  const ruleById = new Map(validatedRules.map(({rule}) => [rule.ruleId, rule]));
  const maxPerShot = Number.isInteger(globalLimits.maxSimultaneousTreatments) && globalLimits.maxSimultaneousTreatments > 0 ? globalLimits.maxSimultaneousTreatments : 1;
  const defaultSpacing = Number.isFinite(globalLimits.defaultMinSpacingMs) ? globalLimits.defaultMinSpacingMs : 0;
  const ruleRows = requirements.filter(row => row.kind !== "base");
  for (const row of ruleRows) if (!ruleById.has(row.ruleId)) throw fail("SCHEMA_MISMATCH", `Requirement ${row.opportunityId} has no validated profile rule`);
  const ordered = [...ruleRows].sort((a, b) => priority.get(a.ruleId) - priority.get(b.ruleId) || a.timing.startMs - b.timing.startMs || lexical(a.opportunityId, b.opportunityId));
  const kept = new Set(), perShot = new Map(), byGroup = new Map(), byRule = new Map(), chapterRule = new Set();
  for (const row of ordered) {
    const rule = ruleById.get(row.ruleId), start = row.timing.startMs;
    const shotKey = `${row.beatId}|${row.timing.startWordId}|${row.timing.endWordId}`;
    const group = text(rule.cooldownGroup) ? rule.cooldownGroup.trim() : rule.ruleId;
    const spacing = Number.isFinite(rule.minSpacingMs) ? rule.minSpacingMs : defaultSpacing;
    if (Number.isFinite(rule.minDurationMs) && row.timing.durationMs < rule.minDurationMs) continue;
    if (rule.scope === "chapter" && chapterRule.has(`${rule.ruleId}|${row.chapterId}`)) continue;
    if ((byGroup.get(group) || []).some(time => Math.abs(time - start) < spacing)) continue;
    if (Number.isInteger(rule.maxCount) && (byRule.get(rule.ruleId) || []).filter(time => time > start - 60000 && time <= start).length >= rule.maxCount) continue;
    if ((perShot.get(shotKey) || 0) >= maxPerShot * (shotsPerBeat.get(row.beatId) || 1)) continue;
    kept.add(row.opportunityId);
    perShot.set(shotKey, (perShot.get(shotKey) || 0) + 1);
    byGroup.set(group, [...(byGroup.get(group) || []), start]);
    byRule.set(rule.ruleId, [...(byRule.get(rule.ruleId) || []), start]);
    if (rule.scope === "chapter") chapterRule.add(`${rule.ruleId}|${row.chapterId}`);
  }
  return requirements.filter(row => row.kind === "base" || kept.has(row.opportunityId));
}

function dataRefIds(kind, beat, chapterId, context) {
  const claimSources = context.claims.flatMap(claim => claim.sourceRefIds);
  const refs = {
    coordinates: beat.placeIds,
    entity: beat.entityIds,
    "numeric-series": [...beat.claimIds, ...claimSources],
    "paired-states": [...beat.claimIds, ...beat.actionIds],
    "media-candidate": [...beat.sourceRefIds, ...claimSources],
    model3d: beat.entityIds,
    "source-claim": [...beat.claimIds, ...claimSources],
    "chapter-boundary": [chapterId],
  }[kind];
  return unique(refs || []).sort(lexical);
}

function protectedQueryContext(context) {
  const entities = context.entities.flatMap(entity => [entity.name, ...entity.aliases]);
  const places = context.places.map(place => place.label);
  const eras = context.eras.map(era => era.label);
  const negatives = context.negativeContext.flatMap(row => row.mustAvoid);
  const conflicts = context.entities.flatMap(entity => entity.conflictsWith);
  const exclusions = unique([...negatives, ...conflicts]).sort(lexical);
  return {
    mode: "structured",
    exactQuery: null,
    entities: unique(entities).sort(lexical),
    places: unique(places).sort(lexical),
    eras: unique(eras).sort(lexical),
    exclusions,
  };
}

function receiptFor(scriptPackage, narrationAlignment, channelProfile, capabilitySnapshot, shotPacing) {
  const alignmentHash = hashValue(narrationAlignment);
  const inputFingerprint = hashValue({scriptPackage, narrationAlignment, channelProfile, capabilitySnapshot, shotPacing});
  const words = narrationAlignment.words;
  const receipt = {
    schemaVersion: 1,
    episodeId: scriptPackage.episodeId,
    alignmentHash,
    inputFingerprint,
    wordFrontier: {firstWordId: words[0].wordId, lastWordId: words.at(-1).wordId, wordCount: words.length},
  };
  requireSchema(receipt, RECEIPT_SCHEMA, "RequirementDerivationReceiptV1");
  return receipt;
}

function buildIndices(scriptPackage) {
  const toMap = (rows, key) => new Map(rows.map(row => [row[key], row]));
  const aliasesByEntity = new Map();
  for (const alias of scriptPackage.aliases) {
    if (!aliasesByEntity.has(alias.entityId)) aliasesByEntity.set(alias.entityId, []);
    aliasesByEntity.get(alias.entityId).push(alias.value);
  }
  for (const values of aliasesByEntity.values()) values.sort(lexical);
  return {
    claims: toMap(scriptPackage.claims, "claimId"),
    entities: toMap(scriptPackage.entities, "entityId"),
    aliasesByEntity,
    dates: toMap(scriptPackage.dates, "dateId"),
    places: toMap(scriptPackage.places, "placeId"),
    actions: toMap(scriptPackage.actions, "actionId"),
    sources: toMap(scriptPackage.sourceRefs, "sourceRefId"),
    negativeContext: toMap(scriptPackage.negativeContext, "negativeContextId"),
  };
}

// W442: deterministic word-snapped shot plan per beat from the P00-frozen measured channel pacing.
function plannedBeatShots({episodeId, spans, narrationAlignment, byWordId, shotPacing, maxShotMs = shotPacing?.__maxShotMs ?? null}) {
  const durationMs = narrationAlignment.audio.durationMs;
  return spans.map((span, index) => {
    const words = span.wordIds.map(id => narrationAlignment.words[byWordId.get(id)]);
    const presentationStartMs = index === 0 ? 0 : words[0].startMs;
    const presentationEndMs = spans[index + 1] ? narrationAlignment.words[byWordId.get(spans[index + 1].wordIds[0])].startMs : durationMs;
    const band = shotBandFor({shotPacing, presentationStartMs, durationMs});
    const plan = planBeatShots({wordStartsMs: words.map(word => word.startMs), presentationStartMs, presentationEndMs, band, maxShotMs});
    if (plan.length === 1) {
      const ruleId = `base:${span.beatId}`;
      return {beatId: span.beatId, split: false, shots: [{ruleId, opportunityId: `opp-${hashValue({episodeId, beatId: span.beatId, ruleId, kind: "base"}).slice(0, 24)}`, wordIds: [...span.wordIds], ...(plan[0].ceilingUncut ? {ceilingUncut: true} : {})}]};
    }
    return {beatId: span.beatId, split: true, shots: plan.map((shot, k) => {
      const ruleId = shotRuleId(span.beatId, k + 1), wordIds = span.wordIds.slice(shot.firstWordIndex, plan[k + 1]?.firstWordIndex ?? span.wordIds.length);
      return {ruleId, opportunityId: `opp-${hashValue({episodeId, beatId: span.beatId, ruleId, kind: "base", wordIds}).slice(0, 24)}`, wordIds, ...(shot.ceilingUncut ? {ceilingUncut: true} : {})};
    })};
  });
}

function splitBaseShots({requirements, narrationAlignment, byWordId, shotPacing, episodeId, anchorTerms = null, maxPerShot = 1, maxShotMs = shotPacing?.__maxShotMs ?? null}) {
  const bases = requirements.filter(row => row.kind === "base").sort((a, b) => byWordId.get(a.sourceSpan.wordIds[0]) - byWordId.get(b.sourceSpan.wordIds[0]));
  const plans = plannedBeatShots({episodeId, spans: bases.map(row => ({beatId: row.beatId, wordIds: row.sourceSpan.wordIds})), narrationAlignment, byWordId, shotPacing, maxShotMs});
  const wordAt = id => narrationAlignment.words[byWordId.get(id)];
  const spanFor = (base, wordIds) => ({...structuredClone(base.sourceSpan), wordIds: [...wordIds], startMs: wordAt(wordIds[0]).startMs, endMs: wordAt(wordIds.at(-1)).endMs});
  const timingFor = span => ({startWordId: span.wordIds[0], endWordId: span.wordIds.at(-1), startMs: span.startMs, endMs: span.endMs, durationMs: span.endMs - span.startMs});
  const overlayForUncutShot = (base, shot) => {
    const sourceSpan=spanFor(base,shot.wordIds),ruleId=`uncut-shot-overlay:${shot.ruleId}`;
    return {...structuredClone(base),opportunityId:`opp-${hashValue({episodeId,beatId:base.beatId,ruleId,wordIds:shot.wordIds}).slice(0,24)}`,ruleId,kind:"overlay",
      sourceSpan,timing:timingFor(sourceSpan),trigger:{event:"uncut-third-party-shot",requiredFields:[]},purpose:`Original visual overlay for uncut shot: ${base.purpose}`};
  };
  const shotsByOpportunity = new Map(), shotsByBeat = new Map(), shotLoad = new Map();
  bases.forEach((base, index) => {
    if (!plans[index].split) {
      if (plans[index].shots[0].ceilingUncut) shotsByOpportunity.set(base.opportunityId, [structuredClone(base),overlayForUncutShot(base,plans[index].shots[0])]);
      return;
    }
    const rows = plans[index].shots.map(shot => { const sourceSpan = spanFor(base, shot.wordIds); return {...structuredClone(base), opportunityId: shot.opportunityId, ruleId: shot.ruleId, sourceSpan, timing: timingFor(sourceSpan)}; });
    const overlayRows=plans[index].shots.map((shot,shotIndex)=>shot.ceilingUncut?overlayForUncutShot(rows[shotIndex],shot):null).filter(Boolean);
    shotsByOpportunity.set(base.opportunityId, rows);
    shotsByBeat.set(base.beatId, rows);
    if(overlayRows.length)shotsByOpportunity.set(base.opportunityId,[...rows,...overlayRows]);
  });
  // Each rule row goes on the shot where its evidence is spoken (claim numbers, place or entity names: most matching words), else the
  // earliest shot with room; a shot holds at most maxPerShot rule rows. Without anchor terms every row keeps the first shot.
  const anchorFor = row => {
    const shots = shotsByBeat.get(row.beatId);
    if (!shots) return null;
    const terms = typeof anchorTerms === "function" ? new Set(anchorTerms(row)) : null;
    if (!terms) return shots[0].sourceSpan;
    const scored = shots.map((shot, index) => ({shot, index, load: shotLoad.get(shot.opportunityId) || 0, score: shot.sourceSpan.wordIds.filter(id => terms.has(String(wordAt(id)?.text || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""))).length}));
    const pick = scored.filter(row => row.load < maxPerShot).sort((a, b) => b.score - a.score || a.index - b.index)[0] || scored[0];
    shotLoad.set(pick.shot.opportunityId, pick.load + 1);
    return pick.shot.sourceSpan;
  };
  return requirements.flatMap(row => {
    if (shotsByOpportunity.has(row.opportunityId)) return shotsByOpportunity.get(row.opportunityId);
    const anchor = row.kind === "base" ? null : anchorFor(row);
    if (!anchor) return [row];
    const sourceSpan = structuredClone(anchor);
    const anchored = {...row, opportunityId: `opp-${hashValue({episodeId, beatId: row.beatId, ruleId: row.ruleId, wordIds: sourceSpan.wordIds}).slice(0, 24)}`, sourceSpan, timing: timingFor(sourceSpan)};
    requireSchema(anchored, REQUIREMENT_SCHEMA, "VisualRequirementV1");
    return [anchored];
  });
}

/**
 * F20b: P07 presents each shot with ONE candidate+treatment that must serve every opportunity on that shot. A scheduled rule that is
 * not an overlay (a signature such as a before/after wipe) is the shot's presentation, so it is folded into the shot's base row: the
 * base row adds the rule's treatments to its own and adds its data refs and evidence needs, and the separate rule row is dropped. Without this a
 * rule whose treatments share nothing with the base (EP001: 17 before/after shots) made the shot impossible. Overlay rules (numbers,
 * maps, tracking) stay separate rows; P07 resolves them as overlays and never groups them with the base.
 */
export function foldReplacementRules(requirements) {
  const baseByUnit = new Map(requirements.filter(row => row.kind === "base").map(row => [opportunityUnitKey(row), row]));
  const folded = new Map(), dropped = new Set();
  for (const row of requirements) {
    if (row.kind === "base" || requiresOverlay(row)) continue;
    const base = baseByUnit.get(opportunityUnitKey(row));
    if (!base) continue;
    const existingRules = folded.get(base.opportunityId)?.foldedRules || base.foldedRules || [];
    if (existingRules.some(rule => rule.ruleId !== row.ruleId)) throw fail("SCHEMA_MISMATCH", `shot ${base.opportunityId} carries more than one replacement rule (${existingRules[0].ruleId}, ${row.ruleId})`);
    const refs = new Map([...base.dataRefs, ...row.dataRefs].map(ref => [`${ref.kind} ${(ref.refIds || []).join(",")}`, ref]));
    // The shot keeps its own media treatments beside the rule's: a signature the shot's data cannot bind (no P10 paired-states binder
    // for before/after or comparison) then falls back to the same footage instead of failing every ranked option (2026-10-18
    // rehearsal: 34 literal shots carried only before-after-wipe/comparison/comparison-split and P10 blocked).
    const treatments = [...new Set([...row.candidateTreatmentIds, ...base.candidateTreatmentIds])].sort();
    const foldedRules = new Map(existingRules.map(rule => [rule.ruleId, rule]));
    const previousRule = foldedRules.get(row.ruleId);
    foldedRules.set(row.ruleId, {ruleId: row.ruleId, requiredness: row.requiredness, minCount: Math.max(previousRule?.minCount || 0, row.minCount || 0),
      treatmentIds: [...new Set([...(previousRule?.treatmentIds || []), ...(row.candidateTreatmentIds || [])])].sort()});
    folded.set(base.opportunityId, {...base, dataRefs: [...refs.values()], candidateTreatmentIds: treatments, fallbackTreatmentIds: [...treatments],
      foldedRules: [...foldedRules.values()].sort((a, b) => lexical(a.ruleId, b.ruleId)),
      evidenceRequired: base.evidenceRequired || row.evidenceRequired, actionRequired: base.actionRequired || row.actionRequired, namedEntityRequired: base.namedEntityRequired || row.namedEntityRequired, ruleId: base.ruleId});
    dropped.add(row.opportunityId);
  }
  return requirements.filter(row => !dropped.has(row.opportunityId)).map(row => {
    const next = folded.get(row.opportunityId);
    if (next) requireSchema(next, REQUIREMENT_SCHEMA, "VisualRequirementV1");
    return next || row;
  });
}

/**
 * F22: a rule row can only be served by its own treatments, and every capped treatment holds at most
 * min(variationCaps.maxPerEpisode, maximumSingleTreatmentShare x shots) shots per episode (the P07 variety and visual-mix gates).
 * Rows beyond that menu capacity can never be allocated without breaking a gate (EP001: 27 essential data rows on a
 * comparison / comparison-split / before-after-wipe menu of ~32 shots shared with base choices), so they are dropped here,
 * deterministically and evenly through the episode (bit-reversed order within each rule), in rule priority order.
 * treatmentCapacity(id) -> shots (Infinity when uncapped).
 */
export function capRulesToTreatmentCapacity(requirements, {treatmentCapacity, priorityOf = () => 0} = {}) {
  if (typeof treatmentCapacity !== "function") return requirements;
  const remaining = new Map(), left = id => { if (!remaining.has(id)) remaining.set(id, treatmentCapacity(id)); return remaining.get(id); };
  const byRule = new Map();
  for (const row of requirements) if (row.kind !== "base" && (row.candidateTreatmentIds || []).length) byRule.set(row.ruleId, [...(byRule.get(row.ruleId) || []), row]);
  const spread = n => { const bits = Math.max(1, Math.ceil(Math.log2(Math.max(2, n)))), order = []; for (let i = 0; i < 1 << bits; i++) { const r = parseInt(i.toString(2).padStart(bits, "0").split("").reverse().join(""), 2); if (r < n) order.push(r); } return order; };
  const dropped = new Set();
  for (const [, rows] of [...byRule].sort((a, b) => priorityOf(b[0]) - priorityOf(a[0]) || lexical(a[0], b[0]))) {
    const timed = [...rows].sort((a, b) => a.timing.startMs - b.timing.startMs || lexical(a.opportunityId, b.opportunityId));
    for (const index of spread(timed.length)) {
      const row = timed[index], open = row.candidateTreatmentIds.filter(id => left(id) > 0);
      if (!open.length) { dropped.add(row.opportunityId); continue; }
      const take = open.sort((a, b) => left(b) - left(a) || lexical(a, b))[0];
      if (Number.isFinite(left(take))) remaining.set(take, left(take) - 1);
    }
  }
  return requirements.filter(row => !dropped.has(row.opportunityId));
}

/** Derive word-bound, typed requirements from the approved profile and ScriptPackageV2 fields. */
/**
 * F21: the most shots that can carry each locked capability-floor category, from the treatments P03 offers (base choices plus the rule
 * rows on the same shot). It is an upper bound for P07's visual-mix gate: a category below its floor here can never pass there, so
 * P03 fails early with exact numbers instead of after sourcing.
 */
export function projectCapabilityFloors({requirements, capabilityFloors, treatmentCategory} = {}) {
  if (!isObject(capabilityFloors) || typeof treatmentCategory !== "function" || !Array.isArray(requirements)) throw fail("MISSING_FIELD", "capability floor projection needs the locked floors, the treatment categories and the requirements");
  const baseRows = requirements.filter(row => row.kind === "base"), ruleRows = requirements.filter(row => row.kind !== "base");
  const categoriesOf = row => new Set((row.candidateTreatmentIds || []).map(treatmentCategory).filter(Boolean));
  const shotOf = row => baseRows.find(base => base.beatId === row.beatId && base.sourceSpan.wordIds.includes(row.sourceSpan?.wordIds?.[0]));
  const carried = new Map(baseRows.map(row => [row, categoriesOf(row)]));
  for (const row of ruleRows) { const shot = shotOf(row); if (shot) for (const category of categoriesOf(row)) carried.get(shot).add(category); }
  return Object.entries(capabilityFloors).filter(([, floor]) => Number(floor) > 0).sort(([a], [b]) => lexical(a, b)).map(([category, floor]) => {
    const capacity = baseRows.filter(row => carried.get(row).has(category)).length, required = Math.ceil(Number(floor) * baseRows.length - 1e-9);
    return {category, floor: Number(floor), shots: baseRows.length, capacity, required, ok: capacity >= required};
  });
}

export function deriveVisualRequirementSet({scriptPackage, narrationAlignment, channelProfile, capabilitySnapshot, fitCatalog, shotPacing, root = process.cwd(), maxShotMs = shotPacing?.__maxShotMs ?? null, capabilityFloors = null, treatmentCategory = null, treatmentCapacityFor = null} = {}) {
  const {treatmentById} = requireInputShape(scriptPackage, narrationAlignment, channelProfile, capabilitySnapshot, root);
  assertCatalogMatchesSnapshot(fitCatalog, capabilitySnapshot);
  if (!isObject(shotPacing)) throw fail("MISSING_FIELD", "P03 requires the P00-frozen measured shot pacing");
  { const pacingCheck = validateShotPacing(shotPacing); if (!pacingCheck.ok) throw fail("SCHEMA_MISMATCH", `ShotPacingV1 is invalid: ${pacingCheck.errors.join("; ")}`); }
  const scriptChapters = scriptPackage.chapters;
  const alignedChapters = narrationAlignment.chapters;
  if (scriptChapters.length !== alignedChapters.length) {
    throw fail("SCHEMA_MISMATCH", "ScriptPackageV2 and NarrationAlignmentV1 chapter counts differ");
  }
  const chapterForBeat = new Map();
  scriptChapters.forEach((chapter, index) => {
    for (const beatId of chapter.beatIds) {
      if (chapterForBeat.has(beatId)) throw fail("SCHEMA_MISMATCH", `Beat ${beatId} belongs to multiple chapters`);
      chapterForBeat.set(beatId, {chapter, alignmentChapter: alignedChapters[index]});
    }
  });
  const byWordId = wordIndex(narrationAlignment);
  const indices = buildIndices(scriptPackage);
  const rules = [
    ...(channelProfile.schemaVersion === "ChannelProfileV3" ? [] : channelProfile.essentialRules || []).map(rule => ({rule, requiredness: "essential"})),
    ...(channelProfile.schemaVersion === "ChannelProfileV3" ? [] : channelProfile.optionalRules || []).map(rule => ({rule, requiredness: "optional"})),
  ];
  const seenRuleIds = new Set();
  const validatedRules = rules.map(({rule, requiredness}) => {
    const validated = validateRule(rule, requiredness, treatmentById);
    if (seenRuleIds.has(validated.ruleId)) throw fail("SCHEMA_MISMATCH", `ChannelProfileV2 repeats rule ID ${validated.ruleId}`);
    seenRuleIds.add(validated.ruleId);
    return validated;
  });

  const requirements = [];
  const cursorByChapter = new Map();
  for (const beat of scriptPackage.beats) {
    const chapterBinding = chapterForBeat.get(beat.beatId);
    if (!chapterBinding) throw fail("MISSING_FIELD", `Beat ${beat.beatId} has no script chapter`);
    const {chapter, alignmentChapter} = chapterBinding;
    const chapterCursor = cursorByChapter.get(chapter.chapterId) ?? byWordId.get(alignmentChapter.startWordId);
    const spanIndices = locateBeatWords(beat, alignmentChapter, narrationAlignment, byWordId, chapterCursor);
    cursorByChapter.set(chapter.chapterId, spanIndices.endIndex + 1);
    const firstWord = narrationAlignment.words[spanIndices.startIndex];
    const lastWord = narrationAlignment.words[spanIndices.endIndex];
    const {context, sourceSpan} = contextForBeat(beat, scriptPackage, indices);
    const wordIds = narrationAlignment.words.slice(spanIndices.startIndex, spanIndices.endIndex + 1).map(word => word.wordId);
    sourceSpan.wordIds = wordIds;
    sourceSpan.startMs = firstWord.startMs;
    sourceSpan.endMs = lastWord.endMs;
    const baseDataRefs=beat.claimIds.length>0?[{kind:"source-claim",refIds:dataRefIds("source-claim",beat,chapter.chapterId,context)}]:[];
    const baseProbe={ruleId:`base:${beat.beatId}`,kind:"base",trigger:{event:"primary-visual",requiredFields:[]},dataRefs:baseDataRefs};
    const baseChoices=deriveCandidateTreatmentIds({opportunity:baseProbe,rule:null,profile:channelProfile,catalog:fitCatalog});
    if(!baseChoices.length){const codes={};for(const row of fitCatalog.rows){const code=fitTreatment({row,opportunity:baseProbe,rule:null,profile:channelProfile,catalog:fitCatalog}).code;codes[code]=(codes[code]||0)+1;}throw fail("CAPABILITY_UNAVAILABLE",`no qualified profile treatment is available for a primary beat visual (beat ${beat.beatId}; fit codes ${JSON.stringify(codes)})`);}
    const baseOpportunityId = `opp-${hashValue({episodeId: scriptPackage.episodeId, beatId: beat.beatId, ruleId: `base:${beat.beatId}`, kind: "base"}).slice(0, 24)}`;
    const factual = beat.claimIds.length > 0;
    const baseRequirement = {
      schemaVersion:"1.0.0",opportunityId:baseOpportunityId,ruleId:`base:${beat.beatId}`,beatId:beat.beatId,chapterId:chapter.chapterId,
      sourceSpan,trigger:{event:"primary-visual",requiredFields:[]},purpose:beat.purpose||"Maintain a primary visual for this narrated beat",context,
      dataRefs:baseDataRefs,requiredness:"essential",kind:"base",
      evidenceRequired:factual,actionRequired:beat.actionIds.length>0,namedEntityRequired:beat.entityIds.length>0,
      candidateTreatmentIds:baseChoices,fallbackTreatmentIds:[...baseChoices],
      timing:{startWordId:firstWord.wordId,endWordId:lastWord.wordId,startMs:firstWord.startMs,endMs:lastWord.endMs,durationMs:lastWord.endMs-firstWord.startMs},
      inventoryQuery:{protectedContext:protectedQueryContext(context),negativeContext:unique(context.negativeContext.flatMap(row=>row.mustAvoid)).sort(lexical)},status:"DERIVED",
    };
    requireSchema(baseRequirement, REQUIREMENT_SCHEMA, "VisualRequirementV1"); requirements.push(baseRequirement);
  for (const {rule, requiredness} of validatedRules) {
      if (!ruleFieldsPresent(rule.trigger.requiredFields, context, sourceSpan, chapter.chapterId, beat, scriptPackage)) continue;
      const ruleKind = opportunityKindForRule(rule);
      const ruleDataRefs = rule.requiredDataKinds.map(kind => ({kind, refIds: dataRefIds(kind, beat, chapter.chapterId, context)}));
      // A rule whose required data has nothing on this beat (e.g. a place map whose rule needs a source claim on an unsourced beat)
      // cannot be served here, exactly like a missing trigger field.
      if (ruleDataRefs.some(ref => !ref.refIds.length)) continue;
      const ruleChoices = deriveCandidateTreatmentIds({opportunity: {ruleId: rule.ruleId, kind: ruleKind, trigger: rule.trigger, dataRefs: ruleDataRefs}, rule, profile: channelProfile, catalog: fitCatalog});
      if (!ruleChoices.length) {
        if (requiredness === "essential") throw fail("CAPABILITY_UNAVAILABLE", `no qualified treatment fits essential rule ${rule.ruleId} on beat ${beat.beatId}`);
        continue;
      }
      const inventoryQuery = {
        protectedContext: protectedQueryContext(context),
        negativeContext: unique(context.negativeContext.flatMap(row => row.mustAvoid)).sort(lexical),
      };
      const opportunityId = `opp-${hashValue({episodeId: scriptPackage.episodeId, beatId: beat.beatId, ruleId: rule.ruleId, wordIds}).slice(0, 24)}`;
      const requirement = {
        schemaVersion: "1.0.0",
        opportunityId,
        ruleId: rule.ruleId,
        beatId: beat.beatId,
        chapterId: chapter.chapterId,
        sourceSpan,
        trigger: {event: rule.trigger.event, requiredFields: [...rule.trigger.requiredFields]},
        purpose: rule.trigger.event,
        context,
        dataRefs: ruleDataRefs,
        requiredness,
        kind:ruleKind,
        evidenceRequired:beat.claimIds.length>0||rule.requiredDataKinds.includes("source-claim"),
        actionRequired:beat.actionIds.length>0||rule.trigger.requiredFields.includes("action"),
        namedEntityRequired:beat.entityIds.length>0||rule.trigger.requiredFields.includes("entity"),
        candidateTreatmentIds: ruleChoices,
        fallbackTreatmentIds: [...ruleChoices],
        timing: {
          startWordId: firstWord.wordId,
          endWordId: lastWord.wordId,
          startMs: firstWord.startMs,
          endMs: lastWord.endMs,
          durationMs: lastWord.endMs - firstWord.startMs,
        },
        inventoryQuery,
        status: "DERIVED",
      };
      Object.defineProperty(requirement, "minCount", {value: rule.minCount, enumerable: false});
      requireSchema(requirement, REQUIREMENT_SCHEMA, "VisualRequirementV1");
      requirements.push(requirement);
    }
  }

  // The base visual holds across pauses and chapter silence. Word IDs and sourceSpan remain
  // attached only to spoken words; timing records the presentation interval through the next beat.
  // F21: floored categories compete for the same shots (route maps and charts both fire on numeric claims), so one static priority
  // starves a floor (EP001: maps first left charts 0 shots). Try each priority order of the floored categories that have rules (at most
  // 4! = 24 runs of the real scheduler, shot split and fold) and keep the first order whose projection meets every floor, else the
  // order with the smallest total deficit; the earliest category in the order ranks highest. Unfloored rules rank 0.
  // Shots per beat (the same plan splitBaseShots applies) and each rule row's spoken evidence terms for anchoring it on its shot.
  const globalLimits = channelProfile.schemaVersion === "ChannelProfileV3" ? channelProfile.guardrails?.globalLimits : channelProfile.globalLimits;
  if (channelProfile.schemaVersion === "ChannelProfileV3" && (!isObject(globalLimits) || !Number.isInteger(globalLimits.maxSimultaneousTreatments) || globalLimits.maxSimultaneousTreatments < 1 || !Number.isInteger(globalLimits.maxOverlayCountPerMinute) || globalLimits.maxOverlayCountPerMinute < 1 || !Number.isInteger(globalLimits.defaultMinSpacingMs) || globalLimits.defaultMinSpacingMs < 0)) {
    throw fail("SCHEMA_MISMATCH", "ChannelProfileV3 guardrails.globalLimits are malformed");
  }
  const maxPerShot = Number.isInteger(globalLimits?.maxSimultaneousTreatments) && globalLimits.maxSimultaneousTreatments > 0 ? globalLimits.maxSimultaneousTreatments : 1;
  const baseForShots = requirements.filter(row => row.kind === "base").sort((a, b) => byWordId.get(a.sourceSpan.wordIds[0]) - byWordId.get(b.sourceSpan.wordIds[0]));
  const shotPlans = plannedBeatShots({episodeId: scriptPackage.episodeId, spans: baseForShots.map(row => ({beatId: row.beatId, wordIds: row.sourceSpan.wordIds})), narrationAlignment, byWordId, shotPacing, maxShotMs});
  const shotsPerBeat = new Map(baseForShots.map((row, index) => [row.beatId, shotPlans[index].split ? shotPlans[index].shots.length : 1]));
  const termsOf = value => String(value || "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(token => token.length > 2 || /\d/.test(token));
  const evidenceText = new Map([...(scriptPackage.claims || []).map(row => [row.claimId, row.text]), ...(scriptPackage.places || []).map(row => [row.placeId, row.label]), ...(scriptPackage.entities || []).map(row => [row.entityId, row.name])]);
  const anchorTerms = row => (row.dataRefs || []).flatMap(ref => ["numeric-series", "coordinates", "entity", "paired-states"].includes(ref.kind) ? (ref.refIds || []).flatMap(id => termsOf(evidenceText.get(id))) : []);
  let floorByRuleId = new Map();
  // F22: shots in the episode (the same split plan) size each capped treatment's menu capacity.
  const episodeShots = [...shotsPerBeat.values()].reduce((sum, n) => sum + n, 0), treatmentCapacity = typeof treatmentCapacityFor === "function" ? id => treatmentCapacityFor(id, episodeShots) : null;
  const scheduleAndCap = (rows, priority) => capRulesToTreatmentCapacity(scheduleRuleRequirements(rows, validatedRules, globalLimits, {floorByRuleId: priority, shotsPerBeat}), {treatmentCapacity, priorityOf: id => priority.get(id) || 0});
  // Per floored category and rule: triggered rule rows before scheduling (the block message tells triggers from scheduling limits).
  const triggered = new Map();
  for (const row of requirements) if (row.kind !== "base" && typeof treatmentCategory === "function") for (const category of new Set((row.candidateTreatmentIds || []).map(treatmentCategory))) if (Number(capabilityFloors?.[category]) > 0) { const byRule = triggered.get(category) || new Map(); byRule.set(row.ruleId, (byRule.get(row.ruleId) || 0) + 1); triggered.set(category, byRule); }
  if (capabilityFloors && typeof treatmentCategory === "function") {
    const serves = (rule, category) => (rule.preferredTreatmentIds || []).some(id => treatmentCategory(id) === category);
    const contested = [...triggered.keys()].sort(lexical);
    const priorityFor = order => new Map(validatedRules.map(({rule}) => [rule.ruleId, Math.max(0, ...order.map((category, index) => serves(rule, category) ? order.length - index : 0))]));
    const permutations = list => list.length <= 1 ? [list] : list.flatMap((item, index) => permutations([...list.slice(0, index), ...list.slice(index + 1)]).map(rest => [item, ...rest]));
    let best = null;
    for (const order of permutations(contested)) {
      let deficit;
      try {
        const trial = structuredClone(requirements);
        const rows = foldReplacementRules(splitBaseShots({requirements: scheduleAndCap(trial, priorityFor(order)), narrationAlignment, byWordId, shotPacing, episodeId: scriptPackage.episodeId, anchorTerms, maxPerShot, maxShotMs}));
        deficit = projectCapabilityFloors({requirements: rows, capabilityFloors, treatmentCategory}).reduce((sum, row) => sum + Math.max(0, row.required - row.capacity), 0);
      } catch { deficit = Infinity; }
      if (!best || deficit < best.deficit) best = {order, deficit};
      if (deficit === 0) break;
    }
    if (best) floorByRuleId = priorityFor(best.order);
  }
  const scheduled=scheduleAndCap(requirements,floorByRuleId);
  const shotRequirements=foldReplacementRules(splitBaseShots({requirements:scheduled,narrationAlignment,byWordId,shotPacing,episodeId:scriptPackage.episodeId,anchorTerms,maxPerShot,maxShotMs}));
  const baseRows=shotRequirements.filter(row=>row.kind==="base").sort((left,right)=>byWordId.get(left.sourceSpan.wordIds[0])-byWordId.get(right.sourceSpan.wordIds[0]));
  for(let index=0;index<baseRows.length;index++){
    const row=baseRows[index],next=baseRows[index+1];
    row.timing.startMs=index===0?0:row.sourceSpan.startMs;
    row.timing.endMs=next?next.sourceSpan.startMs:narrationAlignment.audio.durationMs;
    row.timing.durationMs=row.timing.endMs-row.timing.startMs;
    if(row.timing.durationMs<1)throw fail("COVERAGE_BLOCK",`Base visual interval for ${row.beatId} has no positive presentation duration`);
    requireSchema(row,REQUIREMENT_SCHEMA,"VisualRequirementV1");
  }
  if (capabilityFloors) {
    const short = projectCapabilityFloors({requirements: shotRequirements, capabilityFloors, treatmentCategory}).filter(row => !row.ok);
    if (short.length) throw fail("CAPABILITY_BLOCK", `P03 cannot reach the locked channel capability floors: ${short.map(row => `${row.category} at most ${row.capacity} of ${row.shots} shots, needs ${row.required} (floor ${row.floor}; triggered rule rows before scheduling: ${[...(triggered.get(row.category) || new Map())].map(([ruleId, count]) => `${ruleId}=${count}`).join(",") || "none"}; kept by scheduling: ${[...(triggered.get(row.category) || new Map()).keys()].map(ruleId => `${ruleId}=${scheduled.filter(item => item.ruleId === ruleId).length}`).join(",") || "none"})`).join("; ")}`, short);
  }

  const set = {
    schemaVersion: "1.0.0",
    episodeId: scriptPackage.episodeId,
    requirements: shotRequirements,
    receipt: receiptFor(scriptPackage, narrationAlignment, channelProfile, capabilitySnapshot, shotPacing),
  };
  requireSchema(set, REQUIREMENT_SET_SCHEMA, "VisualRequirementSetV1");
  return set;
}

function assertCurrentTiming(requirement, narrationAlignment, byWordId, baseIntervals = new Map()) {
  const ids = requirement.sourceSpan.wordIds;
  const start = byWordId.get(ids[0]);
  const end = byWordId.get(ids.at(-1));
  if (!Number.isInteger(start) || !Number.isInteger(end) || start > end || end - start + 1 !== ids.length) {
    throw fail("STALE_CHECKPOINT", `Requirement ${requirement.opportunityId} references a missing or non-contiguous word span`);
  }
  const currentWords = narrationAlignment.words.slice(start, end + 1);
  const expectedPresentation=requirement.kind==="base"?baseIntervals.get(requirement.opportunityId):null;
  const timingMatches=expectedPresentation
    ? requirement.timing.startMs===expectedPresentation.startMs&&requirement.timing.endMs===expectedPresentation.endMs&&requirement.timing.durationMs===expectedPresentation.endMs-expectedPresentation.startMs
    : requirement.timing.startMs===currentWords[0].startMs&&requirement.timing.endMs===currentWords.at(-1).endMs&&requirement.timing.durationMs===currentWords.at(-1).endMs-currentWords[0].startMs;
  if (currentWords.some((word, index) => word.wordId !== ids[index]) ||
      requirement.timing.startWordId !== currentWords[0].wordId || requirement.timing.endWordId !== currentWords.at(-1).wordId || !timingMatches ||
      requirement.sourceSpan.startMs !== currentWords[0].startMs || requirement.sourceSpan.endMs !== currentWords.at(-1).endMs) {
    throw fail("STALE_CHECKPOINT", `Requirement ${requirement.opportunityId} timing does not match NarrationAlignmentV1`);
  }
  const contained = narrationAlignment.chapters.some(chapter => {
    const chapterStart = byWordId.get(chapter.startWordId);
    const chapterEnd = byWordId.get(chapter.endWordId);
    return start >= chapterStart && end <= chapterEnd;
  });
  if (!contained) throw fail("SCHEMA_MISMATCH", `Requirement ${requirement.opportunityId} crosses an alignment chapter boundary`);
}

/** Convert derived requirements into enumerated, qualified treatment opportunities. */
export function deriveTreatmentOpportunities({requirements, narrationAlignment, capabilitySnapshot} = {}) {
  if (!Array.isArray(requirements)) throw fail("MISSING_FIELD", "requirements must be a VisualRequirementV1 array");
  const alignmentValidation = validateNarrationAlignment(narrationAlignment);
  if (!alignmentValidation.valid) throw fail("SCHEMA_MISMATCH", "NarrationAlignmentV1 is invalid", alignmentValidation.errors);
  requireAlignmentSchema(narrationAlignment);
  validateCapabilitySnapshotShape(capabilitySnapshot);
  const treatmentById = new Map();
  for (const treatment of capabilitySnapshot.treatments) {
    if (treatmentById.has(treatment.id)) throw fail("SCHEMA_MISMATCH", `Capability snapshot repeats treatment ID ${treatment.id}`);
    treatmentById.set(treatment.id, treatment);
  }
  const byWordId = wordIndex(narrationAlignment);
  const bases=requirements.filter(row=>row?.kind==="base").sort((left,right)=>byWordId.get(left?.sourceSpan?.wordIds?.[0])-byWordId.get(right?.sourceSpan?.wordIds?.[0]));
  const baseIntervals=new Map(bases.map((row,index)=>[row.opportunityId,{startMs:index===0?0:row.sourceSpan.startMs,endMs:bases[index+1]?.sourceSpan.startMs??narrationAlignment.audio.durationMs}]));
  const seenIds = new Set();
  const opportunities = requirements.map(requirement => {
    requireSchema(requirement, REQUIREMENT_SCHEMA, "VisualRequirementV1");
    if (seenIds.has(requirement.opportunityId)) throw fail("SCHEMA_MISMATCH", `Requirements repeat opportunity ID ${requirement.opportunityId}`);
    seenIds.add(requirement.opportunityId);
    assertCurrentTiming(requirement, narrationAlignment, byWordId, baseIntervals);
    if (JSON.stringify(requirement.fallbackTreatmentIds) !== JSON.stringify(requirement.candidateTreatmentIds)) {
      throw fail("SCHEMA_MISMATCH", `Requirement ${requirement.opportunityId} carries a fallback list that differs from its derived candidates`);
    }
    for (const id of requirement.candidateTreatmentIds) {
      const row = treatmentById.get(id);
      if (!row) throw fail("SCHEMA_MISMATCH", `Requirement ${requirement.opportunityId} references unknown treatment ID ${id}`);
      if (row.status !== "qualified") throw fail("STALE_CHECKPOINT", `Requirement ${requirement.opportunityId} candidate ${id} is not qualified in the current capability snapshot`);
    }
    const opportunity = {
      schemaVersion: "2.0.0",
      opportunityId: requirement.opportunityId,
      ruleId: requirement.ruleId,
      beatId: requirement.beatId,
      chapterId: requirement.chapterId,
      sourceSpan: requirement.sourceSpan,
      trigger: requirement.trigger,
      purpose: requirement.purpose,
      context: requirement.context,
      ...(requirement.visualPlan ? {visualPlan: requirement.visualPlan} : {}),
      dataRefs: requirement.dataRefs,
      requiredness: requirement.requiredness,
      kind:requirement.kind,evidenceRequired:requirement.evidenceRequired,actionRequired:requirement.actionRequired,namedEntityRequired:requirement.namedEntityRequired,
      ...(requirement.claimLevel ? {claimLevel: requirement.claimLevel} : {}),
      candidateTreatmentIds: requirement.candidateTreatmentIds,
      fallbackTreatmentIds: requirement.fallbackTreatmentIds,
      timing: requirement.timing,
      inventoryQuery: requirement.inventoryQuery,
      status: "DERIVED",
    };
    requireSchema(opportunity, OPPORTUNITY_SCHEMA, "TreatmentOpportunityV2");
    return opportunity;
  });
  return opportunities;
}

/** W442: re-derive the shot split from the frozen pacing and current alignment; any difference is an error. */
export function verifyBaseShotPlan({requirements, narrationAlignment, shotPacing, episodeId, maxPerShot = null, maxShotMs = shotPacing?.__maxShotMs ?? null} = {}) {
  const pacingCheck = validateShotPacing(shotPacing);
  if (!pacingCheck.ok) return {ok: false, errors: pacingCheck.errors.map(issue => `shot pacing: ${issue}`)};
  if (!Array.isArray(requirements) || !Array.isArray(narrationAlignment?.words) || !Number.isSafeInteger(narrationAlignment?.audio?.durationMs) || typeof episodeId !== "string") return {ok: false, errors: ["shot plan inputs are missing"]};
  const errors = [], byWordId = wordIndex(narrationAlignment), groups = new Map();
  for (const row of requirements.filter(item => item?.kind === "base")) {
    if (!Array.isArray(row.sourceSpan?.wordIds) || !row.sourceSpan.wordIds.length || row.sourceSpan.wordIds.some(id => !byWordId.has(id))) { errors.push(`beat ${row.beatId} references words outside the current alignment`); continue; }
    if (!groups.has(row.beatId)) groups.set(row.beatId, []);
    groups.get(row.beatId).push(row);
  }
  if (errors.length) return {ok: false, errors};
  const first = row => byWordId.get(row.sourceSpan.wordIds[0]);
  const ordered = [...groups.entries()].map(([beatId, rows]) => ({beatId, rows: rows.sort((a, b) => first(a) - first(b))})).sort((a, b) => first(a.rows[0]) - first(b.rows[0]));
  for (const group of ordered) {
    const indices = group.rows.flatMap(row => row.sourceSpan.wordIds.map(id => byWordId.get(id)));
    if (indices.some((value, offset) => value !== indices[0] + offset)) errors.push(`beat ${group.beatId} base shots do not form one contiguous word span`);
  }
  if (errors.length) return {ok: false, errors};
  let plans;
  try { plans = plannedBeatShots({episodeId, spans: ordered.map(group => ({beatId: group.beatId, wordIds: group.rows.flatMap(row => row.sourceSpan.wordIds)})), narrationAlignment, byWordId, shotPacing, maxShotMs}); }
  catch (error) { return {ok: false, errors: [`shot plan could not be recomputed: ${error.message}`]}; }
  ordered.forEach((group, index) => {
    const plan = plans[index];
    if (group.rows.length !== plan.shots.length) errors.push(`beat ${group.beatId} has ${group.rows.length} base shot(s) but the measured pacing plan has ${plan.shots.length}`);
    else plan.shots.forEach((shot, k) => { const row = group.rows[k]; if (row.ruleId !== shot.ruleId || row.opportunityId !== shot.opportunityId || JSON.stringify(row.sourceSpan.wordIds) !== JSON.stringify(shot.wordIds)) errors.push(`beat ${group.beatId} shot ${k + 1} differs from the measured pacing plan`); });
    for(const shot of plan.shots){
      const hasOverlay=requirements.some(row=>row.kind==="overlay"&&row.beatId===group.beatId&&row.ruleId===`uncut-shot-overlay:${shot.ruleId}`&&JSON.stringify(row.sourceSpan?.wordIds)===JSON.stringify(shot.wordIds));
      if(Boolean(shot.ceilingUncut)!==hasOverlay)errors.push(`beat ${group.beatId} shot ${shot.ruleId} has an incorrect uncut-shot overlay requirement`);
    }
    if (!plan.split) return;
    // F21: a rule row sits exactly on ONE shot of its beat (where its evidence is spoken), at most maxPerShot rule rows per shot.
    const load = new Map();
    for (const row of requirements.filter(item => item?.kind !== "base" && item?.beatId === group.beatId)) {
      if(row.ruleId?.startsWith("uncut-shot-overlay:"))continue;
      const shot = plan.shots.find(item => JSON.stringify(item.wordIds) === JSON.stringify(row.sourceSpan?.wordIds));
      const expectedId = shot ? `opp-${hashValue({episodeId, beatId: row.beatId, ruleId: row.ruleId, wordIds: shot.wordIds}).slice(0, 24)}` : null;
      if (!shot || row.opportunityId !== expectedId) { errors.push(`rule opportunity ${row.opportunityId} is not anchored to one shot of beat ${group.beatId}`); continue; }
      load.set(shot.opportunityId, (load.get(shot.opportunityId) || 0) + 1);
      if (Number.isInteger(maxPerShot) && load.get(shot.opportunityId) > maxPerShot) errors.push(`shot ${shot.opportunityId} of beat ${group.beatId} carries more than ${maxPerShot} rule rows`);
    }
  });
  return {ok: errors.length === 0, errors};
}

/** Validate the hash-bound alignment receipt used by timing-dependent stage gates. */
export function validateRequirementDerivationReceipt(value) {
  const errors = [];
  if (!isObject(value)) return {valid: false, errors: [{code: "SCHEMA_MISMATCH", field: "$", message: "receipt must be an object"}]};
  for (const key of Object.keys(value)) {
    if (!(key in RECEIPT_SCHEMA.properties)) errors.push({code: "SCHEMA_MISMATCH", field: key, message: "unknown receipt field"});
  }
  for (const key of RECEIPT_SCHEMA.required) {
    if (!Object.hasOwn(value, key)) errors.push({code: "MISSING_FIELD", field: key, message: `${key} is required`});
  }
  for (const message of validateJsonSchema(value, RECEIPT_SCHEMA)) {
    const field = message.split(":")[0].replace(/^\//u, "");
    const code = message.includes("missing required property") ? "MISSING_FIELD" : "SCHEMA_MISMATCH";
    if (!errors.some(row => row.field === field && row.code === code)) errors.push({code, field, message});
  }
  const frontier = value.wordFrontier;
  if (isObject(frontier) && WORD_ID.test(frontier.firstWordId || "") && WORD_ID.test(frontier.lastWordId || "") && Number.isSafeInteger(frontier.wordCount) && frontier.wordCount > 0) {
    const expectedLast = `w-${String(frontier.wordCount).padStart(6, "0")}`;
    if (frontier.firstWordId !== "w-000001" || frontier.lastWordId !== expectedLast) {
      errors.push({code: "SCHEMA_MISMATCH", field: "wordFrontier", message: "must cover the complete sequential word range"});
    }
  }
  return {valid: errors.length === 0, errors};
}

/** The locked channel capability floors and each treatment's declared category (the same sources P07's visual-mix gate uses). */
export function capabilityFloorInputs(context){
  if(!context.runConfig?.inputHashes?.["build/config/channel_target_locks.json"])return {};
  const {targets}=loadChannelTargetLock({root:context.root,profile:context.profile});
  if(!isObject(targets?.capabilityFloors))return {};
  const registry=loadTreatmentRegistry(context.root),declared=loadTreatmentCategories(context.root);
  const category=new Map(registry.treatments.map(row=>[row.id,typeof row.category==="string"?row.category:declared[row.id]?.category||null]));
  const caps=new Map(registry.treatments.map(row=>[row.id,row.variationCaps||null])),share=Number(targets.variety?.maximumSingleTreatmentShare);
  const treatmentCapacityFor=(id,shots)=>{const perEpisode=Number.isInteger(caps.get(id)?.maxPerEpisode)?caps.get(id).maxPerEpisode:Infinity,byShare=declared[id]?.varietyExempt===true||!Number.isFinite(share)?Infinity:Math.floor(share*shots);return Math.min(perEpisode,byShare);};
  return {capabilityFloors:targets.capabilityFloors,treatmentCategory:id=>category.get(id)||null,treatmentCapacityFor};
}
export async function produceP03(context){
  const scriptPackage=readPArtifact({context,stageId:"P01",role:"script-package",schema:"ScriptPackageV2"});
  const alignment=readPArtifact({context,stageId:"P02",role:"narration-alignment",schema:"NarrationAlignmentV1"});
  const binding=readPArtifact({context,stageId:"P02",role:"alignment-binding",schema:"P02NarrationAlignmentV1"});
  if(binding.beatWordSpans.length!==scriptPackage.beats.length)throw Object.assign(new Error("P02 bound spans do not cover every retained beat"),{code:"COVERAGE_BLOCK"});
  Object.defineProperty(alignment,"__retainedBeatWordSpans",{value:new Map(binding.beatWordSpans.map(row=>[row.beatId,row])),enumerable:false});
  // F21: the channel's locked capability floors steer rule priority and are projected here (P07 gates the final mix).
  const floors=capabilityFloorInputs(context);
  const shotPacing=loadFrozenShotPacing(context),frozenCompliance=context.runConfig?.inputHashes?.["build/config/platform_compliance_policy.json"]
    ? loadPlatformCompliance({root:context.root,profile:context.profile}) : null;
  const maxShotMs=frozenCompliance?.policy?.originality?.maxThirdPartyShotMs ?? shotPacing.__maxShotMs ?? null;
  const set=deriveVisualRequirementSet({scriptPackage,narrationAlignment:alignment,channelProfile:context.profile,capabilitySnapshot:context.capabilitySnapshot,fitCatalog:treatmentFitCatalogFor(context),shotPacing,root:context.root,maxShotMs,...floors});
  // W496: one cached editorial call per beat plans every shot (role, ideal frame, own subject/place/era, exclusions, search set).
  // Production runs carry the route policy; tests inject pRouteClients or skip (never a real model call from a fixture).
  const planClients=context.services?.pRouteClients||(context.policy?.productionLunaTransport?createPRouteClients({context}):null);
  if(planClients){const planned=await attachVisualPlans({context,requirements:set.requirements,alignment,client:planClients.opusClient});assertVisualPlanCapacity(planned.failedBeats);set.requirements=planned.requirements;if(planned.failedBeats.length)console.error(`P03 visual plan: ${planned.planned}/${set.requirements.length} rows planned; beats without a plan keep beat context: ${JSON.stringify(planned.failedBeats).slice(0,600)}`);}
  // W619: every requirement states its claim level (from its visual plan; no plan -> literal).
  set.requirements=set.requirements.map(row=>({...row,claimLevel:claimLevelForPlan(row.visualPlan)}));
  set.requirements=tagSpatialRequirements(set.requirements,{root:context.root});
  const coverage=adaptS09RequirementCoverage({context,requirements:set.requirements,scriptPackage,alignment});
  const opportunities=deriveTreatmentOpportunities({requirements:set.requirements,narrationAlignment:alignment,capabilitySnapshot:context.capabilitySnapshot});
  if(!coverage.complete||coverage.beatIds.length!==scriptPackage.beats.length)throw Object.assign(new Error("base visual requirement coverage is incomplete"),{code:"COVERAGE_BLOCK"});
  const base=`build/runtime/pipeline/${context.episode}/runs/${context.runId}`;
  return {outputs:[
    {role:"requirements",relativePath:`${base}/requirements.json`,payload:set,schema:"VisualRequirementSetV1"},
    {role:"opportunities",relativePath:`${base}/opportunities.json`,payload:{schemaVersion:"PipelineArtifactSetV1",episodeId:context.episode,runId:context.runId,kind:"opportunities",items:opportunities},schema:"PipelineArtifactSetV1"},
    {role:"requirement-derivation-receipt",relativePath:`${base}/requirement_derivation_receipt.json`,payload:set.receipt,schema:"RequirementDerivationReceiptV1"},
  ],workUnits:[]};
}
export async function main(argv=process.argv.slice(2)){const result=await runPStage({stageId:"P03",argv,produce:produceP03});return result.status==="COMPLETE"?0:["DEFERRED","BACKOFF"].includes(result.status)?75:1;}
// No top-level await: libraries import helpers from stage entry files (p_stage_gates <- p03/p08/p09/p11, p_delivery_adapters <- p12/p13);
// a pending entry-module evaluation deadlocked any later dynamic import of those libraries (P03 exit 13, 2026-10-11).
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().then(code=>{process.exitCode=code;},error=>{console.error(error);process.exitCode=1;});
