#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {convertRetainedScript, validateScriptPackage} from "./lib/script_package.mjs";
import {NARRATION_ALIGNMENT_ARTIFACT_TYPE, NARRATION_ALIGNMENT_SCHEMA_VERSION, NARRATION_ALIGNMENT_VALIDATOR_ID, validateNarrationAlignment} from "./lib/narration_alignment.mjs";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {hashTreatmentRegistrySnapshot} from "./lib/channel_profile_builder.mjs";
import {approvalContentHash, profileHash} from "./lib/channel_profile_validator.mjs";
import {validate as validateJsonSchema} from "./lib/schema_check.mjs";
import {capRulesToTreatmentCapacity, deriveTreatmentOpportunities, deriveVisualRequirementSet, foldReplacementRules, projectCapabilityFloors, scheduleRuleRequirements, validateRequirementDerivationReceipt} from "./p03_requirements.mjs";
import {adaptS09RequirementCoverage} from "./lib/p_planning_adapters.mjs";
import {fitCatalogFromRows,loadTreatmentFitPolicy} from "./lib/treatment_ranking.mjs";
import {buildShotPacing} from "./lib/shot_pacing.mjs";

const schemaDir = fileURLToPath(new URL("../schemas/", import.meta.url));
const readSchema = name => JSON.parse(fs.readFileSync(path.join(schemaDir, name), "utf8"));
const episode = assertFixtureEpisode(`EP${String(900 + (process.pid % 100)).padStart(3, "0")}`);
const scriptText = "Construction workers excavate the Hoover Dam site.";
const beats = {episodeId: episode, beats: [{
  id: "workers-beat", narration: scriptText, sectionStart: true, sectionTitle: "Construction",
  claimIds: ["claim-workers"], entityIds: ["construction-workers"], dateIds: ["dam-era"],
  placeIds: ["dam-site"], actionIds: ["excavate"], sourceRefIds: ["source-dam"], negativeContextIds: ["avoid-wrong-workers"],
}]};
const scriptPackage = convertRetainedScript({
  scriptText,
  beats,
  claims: [{claimId: "claim-workers", text: "Construction workers excavated the Hoover Dam site during construction.", sourceRefIds: ["source-dam"]}],
  entities: [
    {entityId: "construction-workers", name: "Construction workers", type: "group", conflictsWith: ["office-workers"]},
    {entityId: "office-workers", name: "Office workers", type: "group", conflictsWith: ["construction-workers"]},
  ],
  aliases: [{aliasId: "workers-alias", entityId: "construction-workers", value: "Hoover workers"}],
  dates: [{dateId: "dam-era", label: "Hoover Dam construction", startYear: 1931, endYear: 1936}],
  places: [{placeId: "dam-site", label: "Hoover Dam site"}],
  actions: [{actionId: "excavate", label: "Excavate"}],
  sourceRefs: [{sourceRefId: "source-dam", url: "https://example.test/dam-history", title: "Dam construction history"}],
  negativeContext: [{negativeContextId: "avoid-wrong-workers", mustAvoid: ["office workers", "modern construction equipment"]}],
  standards: {status: "PASS"},
});

const wordTexts = scriptText.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu);
const words = wordTexts.map((word, index) => ({
  wordId: `w-${String(index + 1).padStart(6, "0")}`,
  text: word,
  startMs: index * 100,
  endMs: index * 100 + 80,
  confidence: 0.99,
}));
for (const word of words) Object.defineProperty(word, "confidenceSource", {value: "measured", enumerable: false});
const alignment = {
  artifactType: NARRATION_ALIGNMENT_ARTIFACT_TYPE,
  schemaVersion: NARRATION_ALIGNMENT_SCHEMA_VERSION,
  audio: {sha256: "a".repeat(64), durationMs: 1200, sampleRateHz: 48000},
  words,
  chapters: [{chapterId: "aligned-opening", startMs: words[0].startMs, endMs: words.at(-1).endMs, startWordId: words[0].wordId, endWordId: words.at(-1).wordId}],
  provenance: {
    source: "S05", retained: true, sourceArtifactPath: `videos/${episode}/build/transcript/audio.json`,
    sourceArtifactHash: "b".repeat(64), adapter: NARRATION_ALIGNMENT_VALIDATOR_ID,
    adapterVersion: NARRATION_ALIGNMENT_SCHEMA_VERSION, engineCommit: "c".repeat(40), inputFingerprint: "d".repeat(64),
  },
};
Object.defineProperty(alignment,"__retainedBeatWordSpans",{enumerable:false,value:new Map([["workers-beat",{beatId:"workers-beat",startWordId:words[0].wordId,endWordId:words.at(-1).wordId,startMs:words[0].startMs,endMs:words.at(-1).endMs}]])});
assert.equal(validateNarrationAlignment(alignment).valid, true);

const qualification = "e".repeat(64);
const snapshot = {
  schemaVersion: "CapabilitySnapshotV1", registryHash: "f".repeat(64), engineCommit: "c".repeat(40),
  profileId: "fixture-profile",
  treatments: ["designed-scene", "still-motion"].map(id => ({
    id, status: "qualified", qualificationRefs: [qualification], requiredDataKinds: ["entity", "source-claim"],
    rendererDependencies: [], fallbackTreatmentIds: [],
  })).concat([{id:"base-treatment",status:"qualified",qualificationRefs:[qualification],requiredDataKinds:[],rendererDependencies:[],fallbackTreatmentIds:[]}]).sort((a,b)=>a.id.localeCompare(b.id)),
};
const fitCatalog = fitCatalogFromRows({registryHash: snapshot.registryHash, policy: loadTreatmentFitPolicy().policy, rows: [{id: "base-treatment", status: "qualified", family: "still-camera", serves: ["base"], requiredDataKinds: []}, {id: "designed-scene", status: "qualified", family: "designed-scene", serves: ["designed-scene"], requiredDataKinds: ["entity", "source-claim"]}, {id: "still-motion", status: "qualified", family: "still-camera", serves: ["still"], requiredDataKinds: ["entity", "source-claim"]}]});
const standardsRel = "research/channels/engineering-megaprojects/channel_standards.json", standardsBytes = fs.readFileSync(new URL(`../../${standardsRel}`, import.meta.url)), shotPacing = buildShotPacing({standards: JSON.parse(standardsBytes), sourcePath: standardsRel, sourceSha256: crypto.createHash("sha256").update(standardsBytes).digest("hex")});
const rule = {
  ruleId: "essential-named-entity", scope: "trigger",
  trigger: {event: "named-entity", requiredFields: ["entity", "era", "place", "action", "claim", "source", "negativeContext"]},
  treatmentFamily: "contextual", preferredTreatmentIds: ["designed-scene", "still-motion"],
  minCount: 1, maxCount: null, minSpacingMs: 0, maxSpacingMs: null, minDurationMs: 500, cooldownGroup: "context",
  requiredDataKinds: ["entity", "source-claim"], evidenceRefs: ["evidence-fixture"], mustBeMeaningful: true, qualificationRequired: true,
};
const optionalRule = {...rule, ruleId: "optional-context-treatment", minDurationMs: 500};
const profile = {
  schemaVersion: "ChannelProfileV2", profileId: snapshot.profileId, version: 2, status: "APPROVED",
  proposalId: "proposal-fixture", channelId: "fixture-channel", evidencePackageId: "evidence-fixture",
  competitorEvidenceRefs: ["evidence-fixture"], userApproval: {statement: "Approved fixture profile", approvedAt: "2026-10-03", contentHash: ""}, profileHash: "",
  registrySnapshotHash: hashTreatmentRegistrySnapshot(snapshot), qualificationRefs: [qualification],
  rightsPolicy: {default: "commercial-editorial-cleared", unknownRights: "BLOCK"},
  fallbackPolicy: {maxDepth: 2, allowCrossFamily: true, terminalAction: "BLOCKED"},
  globalLimits: {maxSimultaneousTreatments: 2, maxOverlayCountPerMinute: 4, defaultMinSpacingMs: 1000},
  treatmentStyle: {familyWeights: {}},
  essentialRules: [rule], optionalRules: [optionalRule], forbiddenRules: [],
};
profile.userApproval.contentHash = approvalContentHash(profile.userApproval.statement, profile.userApproval.approvedAt);
profile.profileHash = profileHash(profile);

const set = deriveVisualRequirementSet({fitCatalog, shotPacing, scriptPackage, narrationAlignment: alignment, channelProfile: profile, capabilitySnapshot: snapshot});
assert.equal(set.episodeId, episode);
assert.equal(set.requirements.length, 3, "every beat receives a base requirement even when profile rules are sparse");
const base = set.requirements.find(row => row.kind === "base");
const essential = set.requirements.find(row => row.ruleId === rule.ruleId);
const optional = set.requirements.find(row => row.ruleId === optionalRule.ruleId);
assert(base && essential && optional);
assert.equal(base.ruleId, "base:workers-beat", "a beat within one measured shot keeps its single base requirement");
assert.equal(base.requiredness, "essential");
assert.equal(essential.requiredness, "essential", "essential signature cannot become optional");
assert.equal(optional.requiredness, "optional", "optional treatment coverage remains separate from the mandatory signature");
{
  const shot = structuredClone(base);
  const ruleRow = treatments => ({...structuredClone(base), opportunityId: `opp-${"a".repeat(24)}`, ruleId: "before-after-rule", requiredness: "essential", minCount: 1, kind: "signature", candidateTreatmentIds: treatments, fallbackTreatmentIds: treatments});
  const folded = foldReplacementRules([shot, ruleRow(["before-after-wipe"]), {...ruleRow(["comparison"]), opportunityId: `opp-${"b".repeat(24)}`, minCount: 2}]);
  const foldedBase = folded.find(row => row.kind === "base");
  assert.deepEqual(foldedBase.foldedRules, [{ruleId: "before-after-rule", requiredness: "essential", minCount: 2, treatmentIds: ["before-after-wipe", "comparison"]}], "folded before/after rule retains its minimum and unions repeated treatment sets");
  assert.deepEqual(validateJsonSchema(foldedBase, readSchema("VisualRequirementV1.schema.json")), [], "folded essential rule row validates against VisualRequirementV1");
}
assert.deepEqual(essential.context.entities.map(row => row.name), ["Construction workers"]);
assert.deepEqual(essential.inventoryQuery.protectedContext.entities, ["Construction workers", "Hoover workers"]);
assert(essential.inventoryQuery.protectedContext.exclusions.includes("office workers"));
assert(essential.inventoryQuery.protectedContext.exclusions.includes("modern construction equipment"));
assert.deepEqual(essential.sourceSpan.claimIds, ["claim-workers"]);
assert.deepEqual(essential.sourceSpan.sourceRefIds, ["source-dam"]);
assert.deepEqual(essential.sourceSpan.wordIds, words.map(row => row.wordId));
assert.equal(essential.timing.startMs, words[0].startMs);
assert.equal(essential.timing.endMs, words.at(-1).endMs);
assert.match(set.receipt.alignmentHash, /^[a-f0-9]{64}$/);
assert.match(set.receipt.inputFingerprint, /^[a-f0-9]{64}$/);
assert.deepEqual(validateRequirementDerivationReceipt(set.receipt), {valid: true, errors: []});
assert.deepEqual(validateJsonSchema(set, readSchema("VisualRequirementSetV1.schema.json")), []);
assert.deepEqual(validateJsonSchema(base, readSchema("VisualRequirementV1.schema.json")), []);

const opportunities = deriveTreatmentOpportunities({requirements: set.requirements, narrationAlignment: alignment, capabilitySnapshot: snapshot});
assert.equal(opportunities.length, 3);
assert.deepEqual(opportunities.find(row => row.ruleId === rule.ruleId).candidateTreatmentIds, ["designed-scene", "still-motion"], "rule candidates are derived from capability fit, not copied from the profile");
assert.deepEqual(opportunities.find(row => row.ruleId === rule.ruleId).fallbackTreatmentIds, ["designed-scene", "still-motion"], "the legacy fallback field equals the derived candidates");
assert.equal(opportunities[0].status, "DERIVED", "derivation does not accept or allocate a treatment");
assert.deepEqual(validateJsonSchema(opportunities[0], readSchema("TreatmentOpportunityV2.schema.json")), []);
assert.equal(opportunities.find(row=>row.kind==="base").evidenceRequired,true);
assert.equal(opportunities.find(row=>row.ruleId===rule.ruleId).actionRequired,true);
assert.equal(opportunities.find(row=>row.ruleId===rule.ruleId).namedEntityRequired,true);
const planningCoverage=adaptS09RequirementCoverage({context:{episode},requirements:set.requirements,scriptPackage,alignment});
assert.equal(planningCoverage.complete,true);
assert.equal(planningCoverage.beatIds[0],scriptPackage.beats[0].beatId,"evidence/action/named flags survive the planning adapter unchanged");

const sparseProfile=structuredClone(profile);sparseProfile.essentialRules=[];sparseProfile.optionalRules=[];sparseProfile.profileHash=profileHash(sparseProfile);
const sparse=deriveVisualRequirementSet({fitCatalog,shotPacing,scriptPackage,narrationAlignment:alignment,channelProfile:sparseProfile,capabilitySnapshot:snapshot});
assert.equal(sparse.requirements.filter(row=>row.kind==="base").length,scriptPackage.beats.length,"sparse profiles still plan a primary visual for every base beat");
assert.equal(sparse.requirements.every(row=>row.requiredness==="essential"),true);

const nonfactual=structuredClone(scriptPackage);nonfactual.beats[0].claimIds=[];nonfactual.beats[0].sourceRefIds=[];nonfactual.claims=[];nonfactual.sourceRefs=[];
const nonfactualSet=deriveVisualRequirementSet({fitCatalog,shotPacing,scriptPackage:nonfactual,narrationAlignment:alignment,channelProfile:sparseProfile,capabilitySnapshot:snapshot});
assert.equal(nonfactualSet.requirements[0].evidenceRequired,false,"a base visual with no factual claim needs no invented citation");
assert.deepEqual(nonfactualSet.requirements[0].dataRefs,[]);
const mismatchedInterval=structuredClone(set.requirements[0]);mismatchedInterval.timing.endMs++;
assert.throws(()=>deriveTreatmentOpportunities({requirements:[mismatchedInterval],narrationAlignment:alignment,capabilitySnapshot:snapshot}),error=>error.code==="STALE_CHECKPOINT");

const changedProfile = structuredClone(profile);
changedProfile.essentialRules[0].minCount = 2;
changedProfile.profileHash = profileHash(changedProfile);
const changedSet = deriveVisualRequirementSet({fitCatalog,shotPacing, scriptPackage, narrationAlignment: alignment, channelProfile: changedProfile, capabilitySnapshot: snapshot});
assert.notEqual(changedSet.receipt.inputFingerprint, set.receipt.inputFingerprint, "receipt binds profile inputs as well as word alignment");

const noEntity = structuredClone(scriptPackage);
noEntity.beats[0].entityIds = [];
assert(validateScriptPackage(noEntity).errors.some(error => error.code === "KEYWORD_ONLY_CONTEXT"));
assert.throws(() => deriveVisualRequirementSet({fitCatalog,shotPacing, scriptPackage: noEntity, narrationAlignment: alignment, channelProfile: profile, capabilitySnapshot: snapshot}), error => error.code === "SCHEMA_MISMATCH");

const missingSpan = structuredClone(alignment);
missingSpan.words[1].text = "engineers";
assert.throws(() => deriveVisualRequirementSet({fitCatalog,shotPacing, scriptPackage, narrationAlignment: missingSpan, channelProfile: profile, capabilitySnapshot: snapshot}), error => error.code === "MISSING_FIELD");

const unknownTreatment = structuredClone(profile);
unknownTreatment.essentialRules[0].preferredTreatmentIds = ["unregistered-treatment"];
unknownTreatment.profileHash = profileHash(unknownTreatment);
assert.throws(() => deriveVisualRequirementSet({fitCatalog,shotPacing, scriptPackage, narrationAlignment: alignment, channelProfile: unknownTreatment, capabilitySnapshot: snapshot}), error => error.code === "SCHEMA_MISMATCH");

const invalidTiming = structuredClone(alignment);
invalidTiming.words[1].endMs = invalidTiming.words[1].startMs;
assert.throws(() => deriveVisualRequirementSet({fitCatalog,shotPacing, scriptPackage, narrationAlignment: invalidTiming, channelProfile: profile, capabilitySnapshot: snapshot}), error => error.code === "SCHEMA_MISMATCH");

const untyped = structuredClone(set.requirements[0]);
untyped.dataRefs[0] = {refIds: ["construction-workers"]};
assert(validateJsonSchema(untyped, readSchema("VisualRequirementV1.schema.json")).some(error => /kind/.test(error)));

const badReceipt = structuredClone(set.receipt);
badReceipt.wordFrontier.lastWordId = "w-999999";
assert.equal(validateRequirementDerivationReceipt(badReceipt).valid, false);

assert.deepEqual(base.candidateTreatmentIds, ["base-treatment"]);
assert.throws(() => deriveVisualRequirementSet({scriptPackage,narrationAlignment:alignment,channelProfile:profile,capabilitySnapshot:snapshot}), error => error.code === "MISSING_FIELD");
const staleCatalog=fitCatalogFromRows({registryHash:"0".repeat(64),policy:loadTreatmentFitPolicy().policy,rows:[{id:"base-treatment",status:"qualified",family:"still-camera",serves:["base"],requiredDataKinds:[]},{id:"designed-scene",status:"qualified",family:"designed-scene",serves:["designed-scene"],requiredDataKinds:["entity","source-claim"]},{id:"still-motion",status:"qualified",family:"still-camera",serves:["still"],requiredDataKinds:["entity","source-claim"]}]});
assert.throws(() => deriveVisualRequirementSet({fitCatalog:staleCatalog,shotPacing,scriptPackage,narrationAlignment:alignment,channelProfile:profile,capabilitySnapshot:snapshot}), error => error.code === "STALE_CHECKPOINT");
const mismatchedFallback=structuredClone(set.requirements[0]);mismatchedFallback.fallbackTreatmentIds=["designed-scene"];
assert.throws(()=>deriveTreatmentOpportunities({requirements:[mismatchedFallback],narrationAlignment:alignment,capabilitySnapshot:snapshot}),error=>error.code==="SCHEMA_MISMATCH");

// F20: the profile scheduling fields are enforced. EP001 had chapter_open + phase_change essentials on the same 50 shots.
{
  const mk = (ruleId, beatId, startMs, extra = {}) => ({opportunityId: `opp-${ruleId}-${beatId}`, ruleId, beatId, chapterId: extra.chapterId || "c1", kind: extra.kind || "signature", requiredness: "essential",
    timing: {startWordId: `w-${beatId}`, endWordId: `w-${beatId}e`, startMs, endMs: startMs + (extra.durationMs ?? 2000), durationMs: extra.durationMs ?? 2000}});
  const opener = {ruleId: "r-open", scope: "chapter", trigger: {event: "chapter_open", requiredFields: ["structure"]}, minSpacingMs: 18000, maxCount: 3, minDurationMs: 900, cooldownGroup: "cutaway"};
  const phase = {ruleId: "r-phase", scope: "trigger", trigger: {event: "phase_change", requiredFields: ["matching_angle", "place"]}, minSpacingMs: 18000, maxCount: 3, minDurationMs: 900, cooldownGroup: "before-after"};
  const stat = {ruleId: "r-stat", scope: "trigger", trigger: {event: "numeric_claim", requiredFields: ["source", "unit", "value"]}, minSpacingMs: 18000, maxCount: 3, minDurationMs: 900, cooldownGroup: "stat"};
  const rules = [opener, phase, stat].map(rule => ({rule, requiredness: "essential"}));
  const rows = [
    {kind: "base", opportunityId: "base-1", beatId: "b1"},
    mk("r-open", "b1", 0), mk("r-phase", "b1", 0), mk("r-stat", "b1", 0),          // one shot, three rules
    mk("r-open", "b2", 5000), mk("r-phase", "b2", 5000), mk("r-stat", "b2", 5000), // same chapter, inside every spacing window
    mk("r-phase", "b3", 30000), mk("r-stat", "b3", 30000),
    mk("r-open", "b4", 40000, {chapterId: "c2"}),
    mk("r-stat", "b5", 50000, {durationMs: 400}),                                    // below minDurationMs
  ];
  const kept = scheduleRuleRequirements(rows, rules, {maxSimultaneousTreatments: 1, defaultMinSpacingMs: 18000});
  const ids = kept.map(row => row.opportunityId);
  assert(ids.includes("base-1"), "base rows are never scheduled away");
  assert.deepEqual(ids.filter(id => id.endsWith("-b1")), ["opp-r-open-b1"], "one rule row per shot; the chapter opener wins the opening shot");
  assert(!ids.includes("opp-r-open-b2"), "a chapter-scope rule fires once per chapter");
  assert(ids.includes("opp-r-stat-b2"), "a sourced number (value+unit+source) outranks the place+entity heuristic on a free shot");
  assert(!ids.includes("opp-r-phase-b2"), "one rule row per shot");
  assert(ids.includes("opp-r-stat-b3") && !ids.includes("opp-r-phase-b3"), "25 s after the last stat clears its 18 s cooldown; the higher-priority stat takes the shot");
  assert(ids.includes("opp-r-open-b4"), "the next chapter gets its own opener");
  assert(!ids.includes("opp-r-stat-b5"), "a shot shorter than minDurationMs is skipped");
}

// F20b: a replacement rule on a shot is that shot's presentation (folded into the base row); overlay rules stay separate rows.
{
  const base = structuredClone(set.requirements.find(row => row.kind === "base"));
  const span = base.sourceSpan;
  const rule = (ruleId, kind, treatments, dataRefs) => ({...structuredClone(base), opportunityId: `opp-${ruleId}`, ruleId, kind, candidateTreatmentIds: treatments, fallbackTreatmentIds: [...treatments], dataRefs, sourceSpan: structuredClone(span)});
  const before = rule("essential-before-after", "signature", ["before-after-wipe"], [{kind: "paired-states", refIds: ["claim-1"]}]);
  const stat = rule("essential-stat", "data", ["count-up"], [{kind: "numeric-series", refIds: ["claim-2"]}]);
  const out = foldReplacementRules([base, before, stat]);
  assert.deepEqual(out.map(row => row.opportunityId), [base.opportunityId, stat.opportunityId], "the signature row is folded away; the overlay row stays");
  const shot = out[0];
  assert.deepEqual(shot.candidateTreatmentIds, [...new Set(["before-after-wipe", ...base.candidateTreatmentIds])].sort(), "the shot offers the rule's treatments beside its own media treatments");
  assert.deepEqual(shot.fallbackTreatmentIds, shot.candidateTreatmentIds, "the fallback set is the same union");
  assert(base.candidateTreatmentIds.every(id => shot.candidateTreatmentIds.includes(id)), "an unbindable signature falls back to the shot's own footage (2026-10-18 rehearsal P10)");
  assert.equal(shot.ruleId, base.ruleId, "the shot keeps its base identity");
  assert(shot.dataRefs.some(ref => ref.kind === "paired-states"), "the rule's data needs travel with the shot");
  const other = rule("essential-3d", "signature", ["object-3d"], []);
  assert.throws(() => foldReplacementRules([base, before, other]), /more than one replacement rule/, "two replacement rules on one shot fail closed");
}

// F21 (EP001 rehearsal 2026-10-17): the locked capability floors are planned at P03, not only checked at P07.
{
  // A: a place without P01 coordinates still triggers a coordinates rule; P04 resolves the coordinates as the rule's data kind.
  const coordRule = {...rule, ruleId: "essential-place-coordinates", trigger: {event: "place_change", requiredFields: ["coordinates", "place"]}};
  const placeProfile = structuredClone(profile);placeProfile.essentialRules = [coordRule];placeProfile.optionalRules = [];placeProfile.profileHash = profileHash(placeProfile);
  const placed = deriveVisualRequirementSet({fitCatalog, shotPacing, scriptPackage, narrationAlignment: alignment, channelProfile: placeProfile, capabilitySnapshot: snapshot});
  assert(!scriptPackage.places.some(place => place.coordinates), "the fixture place has no coordinates, like every P01 place");
  assert(placed.requirements.some(row => row.ruleId === coordRule.ruleId), "a named place satisfies the coordinates trigger");

  // C: a rule serving a floored category claims a contested shot before an equally specific unfloored rule.
  const mk = (ruleId, beatId, startMs) => ({opportunityId: `opp-${ruleId}-${beatId}`, ruleId, beatId, chapterId: "c1", kind: "data", requiredness: "essential", timing: {startWordId: `w-${beatId}`, endWordId: `w-${beatId}e`, startMs, endMs: startMs + 2000, durationMs: 2000}});
  const stat = {ruleId: "r-stat", scope: "trigger", trigger: {event: "numeric_claim", requiredFields: ["source", "unit", "value"]}, minSpacingMs: 0, maxCount: 3, minDurationMs: 900, cooldownGroup: "stat"};
  const route = {ruleId: "r-route", scope: "trigger", trigger: {event: "numeric_claim", requiredFields: ["distance", "endpoints", "route"]}, minSpacingMs: 0, maxCount: 3, minDurationMs: 900, cooldownGroup: "map"};
  const rows = [{kind: "base", opportunityId: "base-1", beatId: "b1"}, mk("r-stat", "b1", 0), mk("r-route", "b1", 0)], rules = [stat, route].map(row => ({rule: row, requiredness: "essential"}));
  assert.deepEqual(scheduleRuleRequirements(rows, rules, {maxSimultaneousTreatments: 1}).map(row => row.opportunityId), ["base-1", "opp-r-stat-b1"], "without floors profile order decides the tie");
  assert.deepEqual(scheduleRuleRequirements(rows, rules, {maxSimultaneousTreatments: 1}, {floorByRuleId: new Map([["r-route", 0.06]])}).map(row => row.opportunityId), ["base-1", "opp-r-route-b1"], "the floored map rule takes the shot");
  // A beat that splits into two shots holds two rule rows (one per shot after anchoring); EP001: one rule per BEAT starved every chart.
  assert.deepEqual(scheduleRuleRequirements(rows, rules, {maxSimultaneousTreatments: 1}, {shotsPerBeat: new Map([["b1", 2]])}).map(row => row.opportunityId), ["base-1", "opp-r-stat-b1", "opp-r-route-b1"], "a two-shot beat carries both rules");

  // D: the projection is an upper bound per floored category; a category nobody offers fails P03 with exact numbers.
  const category = id => ({"map-route": "maps", "camera-rig-depth-stack": "threeDimensional", "hw-arrow": "annotationOverRealMedia"})[id] || null;
  const shot = (id, words, treatments) => ({kind: "base", opportunityId: id, beatId: "b1", sourceSpan: {wordIds: words}, candidateTreatmentIds: treatments});
  const projected = projectCapabilityFloors({capabilityFloors: {maps: 0.5, threeDimensional: 0.5, annotationOverRealMedia: 0.1}, treatmentCategory: category, requirements: [
    shot("s1", ["w1", "w2"], ["camera-rig-depth-stack"]), shot("s2", ["w3"], ["push-in"]),
    {kind: "data", opportunityId: "r1", beatId: "b1", sourceSpan: {wordIds: ["w3"]}, candidateTreatmentIds: ["map-route"]}]});
  assert.deepEqual(projected.map(row => [row.category, row.capacity, row.required, row.ok]), [["annotationOverRealMedia", 0, 1, false], ["maps", 1, 1, true], ["threeDimensional", 1, 1, true]], "rule rows count on the shot that holds them");
  assert.throws(() => deriveVisualRequirementSet({fitCatalog, shotPacing, scriptPackage, narrationAlignment: alignment, channelProfile: profile, capabilitySnapshot: snapshot, capabilityFloors: {maps: 0.06}, treatmentCategory: category}),
    error => error.code === "CAPABILITY_BLOCK" && /maps at most 0 of \d+ shots, needs \d+/.test(error.message), "an unreachable floor fails at P03 with the numbers");
}

// F22: rule rows beyond their treatment menu's episode capacity are dropped, evenly through the episode, never base rows.
{
  const ruleRow = (index, ids) => ({opportunityId: `opp-cap-${index}`, kind: "data", ruleId: "rule-data", candidateTreatmentIds: ids, timing: {startMs: index * 1000}});
  const rows = [{opportunityId: "opp-base", kind: "base", ruleId: "base", candidateTreatmentIds: ["comparison"], timing: {startMs: 0}}, ...Array.from({length: 8}, (_, index) => ruleRow(index, ["comparison", "comparison-split"]))];
  const capacity = id => ({comparison: 2, "comparison-split": 1})[id] ?? Infinity;
  const kept = capRulesToTreatmentCapacity(rows, {treatmentCapacity: capacity});
  assert.equal(kept.filter(row => row.kind === "base").length, 1, "base rows are never dropped");
  assert.equal(kept.filter(row => row.kind !== "base").length, 3, "F22 rule rows are capped at their treatment menu's capacity");
  assert.deepEqual(kept.filter(row => row.kind !== "base").map(row => row.timing.startMs), [0, 2000, 4000], "kept rows are spread through the episode");
  assert.deepEqual(capRulesToTreatmentCapacity([...rows.slice(0, 2), ruleRow(9, ["comparison", "still-motion"])], {treatmentCapacity: id => id === "still-motion" ? Infinity : 0}).map(row => row.opportunityId), ["opp-base", "opp-cap-9"], "an uncapped treatment keeps the row; an exhausted menu drops it");
  assert.equal(capRulesToTreatmentCapacity(rows, {}).length, rows.length, "no capacity function, no cap");
}

console.log("test_p03_requirements: PASS (typed context, protected Hoover query, word timing, qualified treatments, receipt, F20/F20b scheduling, F21 floors, F22 menu capacity)");
