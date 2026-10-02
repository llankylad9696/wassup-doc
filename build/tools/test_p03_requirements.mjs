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
import {profileHash} from "./lib/channel_profile_validator.mjs";
import {validate as validateJsonSchema} from "./lib/schema_check.mjs";
import {deriveTreatmentOpportunities, deriveVisualRequirementSet, validateRequirementDerivationReceipt} from "./p03_requirements.mjs";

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
assert.equal(validateNarrationAlignment(alignment).valid, true);

const qualification = "e".repeat(64);
const snapshot = {
  schemaVersion: "CapabilitySnapshotV1", registryHash: "f".repeat(64), engineCommit: "c".repeat(40),
  profileId: "fixture-profile",
  treatments: ["designed-scene", "still-motion"].map(id => ({
    id, status: "qualified", qualificationRefs: [qualification], requiredDataKinds: ["entity", "source-claim"],
    rendererDependencies: [], fallbackTreatmentIds: [],
  })),
};
const rule = {
  ruleId: "essential-named-entity", scope: "trigger",
  trigger: {event: "named-entity", requiredFields: ["entity", "era", "place", "action", "claim", "source", "negativeContext"]},
  treatmentFamily: "contextual", candidateTreatmentIds: ["still-motion"], fallbackTreatmentIds: ["designed-scene"],
  minCount: 1, maxCount: null, minSpacingMs: 0, maxSpacingMs: null, minDurationMs: 800, cooldownGroup: "context",
  requiredDataKinds: ["entity", "source-claim"], evidenceRefs: ["evidence-fixture"], mustBeMeaningful: true, qualificationRequired: true,
};
const optionalRule = {...rule, ruleId: "optional-context-treatment", minDurationMs: 500};
const profile = {
  schemaVersion: "ChannelProfileV2", profileId: snapshot.profileId, version: 2, status: "APPROVED",
  proposalId: "proposal-fixture", channelId: "fixture-channel", evidencePackageId: "evidence-fixture",
  competitorEvidenceRefs: ["evidence-fixture"], userApproval: {statement: "Approved fixture profile", contentHash: ""}, profileHash: "",
  registrySnapshotHash: hashTreatmentRegistrySnapshot(snapshot), qualificationRefs: [qualification],
  rightsPolicy: {default: "commercial-editorial-cleared", unknownRights: "BLOCK"},
  fallbackPolicy: {maxDepth: 2, allowCrossFamily: false, terminalAction: "BLOCKED"},
  globalLimits: {maxSimultaneousTreatments: 2, maxOverlayCountPerMinute: 4, defaultMinSpacingMs: 1000},
  essentialRules: [rule], optionalRules: [optionalRule], forbiddenRules: [],
};
profile.userApproval.contentHash = crypto.createHash("sha256").update(profile.userApproval.statement, "utf8").digest("hex");
profile.profileHash = profileHash(profile);

const set = deriveVisualRequirementSet({scriptPackage, narrationAlignment: alignment, channelProfile: profile, capabilitySnapshot: snapshot});
assert.equal(set.episodeId, episode);
assert.equal(set.requirements.length, 2);
assert.equal(set.requirements[0].requiredness, "essential", "mandatory signature stays explicit in the requirement set");
assert.equal(set.requirements[1].requiredness, "optional", "optional treatment coverage remains separate from the mandatory signature");
assert.deepEqual(set.requirements[0].context.entities.map(row => row.name), ["Construction workers"]);
assert.deepEqual(set.requirements[0].inventoryQuery.protectedContext.entities, ["Construction workers", "Hoover workers"]);
assert(set.requirements[0].inventoryQuery.protectedContext.exclusions.includes("office workers"));
assert(set.requirements[0].inventoryQuery.protectedContext.exclusions.includes("modern construction equipment"));
assert.deepEqual(set.requirements[0].sourceSpan.claimIds, ["claim-workers"]);
assert.deepEqual(set.requirements[0].sourceSpan.sourceRefIds, ["source-dam"]);
assert.deepEqual(set.requirements[0].sourceSpan.wordIds, words.map(row => row.wordId));
assert.equal(set.requirements[0].timing.startMs, words[0].startMs);
assert.equal(set.requirements[0].timing.endMs, words.at(-1).endMs);
assert.match(set.receipt.alignmentHash, /^[a-f0-9]{64}$/);
assert.match(set.receipt.inputFingerprint, /^[a-f0-9]{64}$/);
assert.deepEqual(validateRequirementDerivationReceipt(set.receipt), {valid: true, errors: []});
assert.deepEqual(validateJsonSchema(set, readSchema("VisualRequirementSetV1.schema.json")), []);
assert.deepEqual(validateJsonSchema(set.requirements[0], readSchema("VisualRequirementV1.schema.json")), []);

const opportunities = deriveTreatmentOpportunities({requirements: set.requirements, narrationAlignment: alignment, capabilitySnapshot: snapshot});
assert.equal(opportunities.length, 2);
assert.deepEqual(opportunities[0].candidateTreatmentIds, ["still-motion"]);
assert.deepEqual(opportunities[0].fallbackTreatmentIds, ["designed-scene"]);
assert.equal(opportunities[0].status, "DERIVED", "derivation does not accept or allocate a treatment");
assert.deepEqual(validateJsonSchema(opportunities[0], readSchema("TreatmentOpportunityV2.schema.json")), []);

const changedProfile = structuredClone(profile);
changedProfile.essentialRules[0].minCount = 2;
changedProfile.profileHash = profileHash(changedProfile);
const changedSet = deriveVisualRequirementSet({scriptPackage, narrationAlignment: alignment, channelProfile: changedProfile, capabilitySnapshot: snapshot});
assert.notEqual(changedSet.receipt.inputFingerprint, set.receipt.inputFingerprint, "receipt binds profile inputs as well as word alignment");

const noEntity = structuredClone(scriptPackage);
noEntity.beats[0].entityIds = [];
assert(validateScriptPackage(noEntity).errors.some(error => error.code === "KEYWORD_ONLY_CONTEXT"));
assert.throws(() => deriveVisualRequirementSet({scriptPackage: noEntity, narrationAlignment: alignment, channelProfile: profile, capabilitySnapshot: snapshot}), error => error.code === "SCHEMA_MISMATCH");

const missingSpan = structuredClone(alignment);
missingSpan.words[1].text = "engineers";
assert.throws(() => deriveVisualRequirementSet({scriptPackage, narrationAlignment: missingSpan, channelProfile: profile, capabilitySnapshot: snapshot}), error => error.code === "MISSING_FIELD");

const unknownTreatment = structuredClone(profile);
unknownTreatment.essentialRules[0].candidateTreatmentIds = ["unregistered-treatment"];
unknownTreatment.profileHash = profileHash(unknownTreatment);
assert.throws(() => deriveVisualRequirementSet({scriptPackage, narrationAlignment: alignment, channelProfile: unknownTreatment, capabilitySnapshot: snapshot}), error => error.code === "SCHEMA_MISMATCH");

const invalidTiming = structuredClone(alignment);
invalidTiming.words[1].endMs = invalidTiming.words[1].startMs;
assert.throws(() => deriveVisualRequirementSet({scriptPackage, narrationAlignment: invalidTiming, channelProfile: profile, capabilitySnapshot: snapshot}), error => error.code === "SCHEMA_MISMATCH");

const untyped = structuredClone(set.requirements[0]);
untyped.dataRefs[0] = {refIds: ["construction-workers"]};
assert(validateJsonSchema(untyped, readSchema("VisualRequirementV1.schema.json")).some(error => /kind/.test(error)));

const badReceipt = structuredClone(set.receipt);
badReceipt.wordFrontier.lastWordId = "w-999999";
assert.equal(validateRequirementDerivationReceipt(badReceipt).valid, false);

console.log("test_p03_requirements: PASS (typed context, protected Hoover query, word timing, qualified treatments, and receipt)");
