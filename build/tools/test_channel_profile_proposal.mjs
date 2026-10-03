import assert from "node:assert/strict";
import {collectChannelEvidence, ChannelEvidenceError} from "./lib/channel_evidence_collector.mjs";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {buildChannelProfileProposal, ChannelProfileProposalError, hashTreatmentRegistrySnapshot, validateChannelProfileProposal} from "./lib/channel_profile_builder.mjs";

assert.equal(assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]), FIXTURE_RANGE_LABEL.split("-")[0]);
const at = "2026-09-30T12:00:00.000Z";
const sources = [
  {sourceRefId: "src-b", kind: "public-page", uri: "https://example.test/second", title: "Second", publisher: "Fixture", accessedAt: at},
  {sourceRefId: "src-a", kind: "metadata", uri: "urn:channel-note:first", title: "First", publisher: "Fixture", accessedAt: at},
];
const policy = {schemaVersion: 1, essentialMinDistinctSources: 2, essentialMinConfidence: 0.7, essentialMinSupport: 0.6, optionalMinConfidence: 0.5,
  forbiddenMinDistinctSources: 2, forbiddenMinConfidence: 0.7, defaultMinSpacingMs: 18000, defaultMaxOverlayCountPerMinute: 12, maxFallbackDepth: 2,
  requireQualifiedEssential: true, qualificationStatusField: "qualificationStatus", qualifiedValue: "QUALIFIED", proposalStatus: "PROPOSED", competitorMediaImported: false};
function observation({id, sourceRefId, confidence = 0.8, supportScore = 0.7, polarity = "positive", treatmentIds = ["still-motion"], fallbackTreatmentIds = ["callout"], spacing = null, duration = 900} = {}) {
  return {observationId: id, sourceType: "competitor", sourceRefIds: [sourceRefId], observationType: "treatment", statement: "Use a restrained visual treatment for a named event.", confidence,
    signal: {polarity, treatmentFamily: "annotation", treatmentIds, fallbackTreatmentIds, trigger: {event: "named_entity", requiredFields: ["entity"]}, requiredDataKinds: ["entity"], supportScore, observedCount: 3, minDurationMs: duration, medianSpacingMs: spacing, cooldownGroup: "annotation"}};
}
function collect(observations) { return collectChannelEvidence({channelId: "channel-fixture", sources, observations, policy: {collectedAt: at}}); }
function snapshot(unqualified = []) {
  return {schemaVersion: "CapabilitySnapshotV1", registryHash: "a".repeat(64), engineCommit: "b".repeat(40), profileId: "fixture-profile",
    treatments: ["callout", "object-3d", "still-motion"].map(id => ({id, status: unqualified.includes(id) ? "blocked" : "qualified", qualificationRefs: unqualified.includes(id) ? [] : ["c".repeat(64)], requiredDataKinds: [], rendererDependencies: [], fallbackTreatmentIds: []}))};
}
function build(evidence, capabilitySnapshot = snapshot()) { return buildChannelProfileProposal({evidence, registrySnapshot: capabilitySnapshot, policy}); }

const evidence = collect([observation({id: "obs-a", sourceRefId: "src-a"}), observation({id: "obs-b", sourceRefId: "src-b"})]);
assert.equal(evidence.mediaPolicy.competitorMediaImported, false);
assert.deepEqual(evidence.observations.map(row => row.observationId), ["obs-a", "obs-b"]);
const proposal = build(evidence);
assert.equal(proposal.status, "PROPOSED");
assert.equal(proposal.registrySnapshotHash, hashTreatmentRegistrySnapshot(snapshot()));
assert.equal(proposal.visualSignature.essentialRules.length, 1);
assert.equal(proposal.visualSignature.essentialRules[0].qualificationRequired, true);
assert.equal(proposal.visualSignature.essentialRules[0].minSpacingMs, 18000);
assert.equal(proposal.visualSignature.essentialRules[0].evidenceRefs.length, 2);
assert.deepEqual(build(evidence), proposal);
assert.equal(validateChannelProfileProposal(proposal, {evidence, registrySnapshot: snapshot(), policy}).ok, true);
assert.equal(JSON.stringify(proposal).includes("ChannelProfileV2"), false);

const optional = build(collect([observation({id: "optional", sourceRefId: "src-a", confidence: 0.6})]));
assert.equal(optional.visualSignature.optionalRules.length, 1);
const blocked = build(collect([observation({id: "blocked", sourceRefId: "src-a", confidence: 0.6, treatmentIds: ["object-3d"]})]), snapshot(["object-3d"]));
assert.equal(blocked.blockedSignals[0].reason, "CAPABILITY_UNAVAILABLE");
const pendingEssential = build(evidence, snapshot(["still-motion"]));
assert(pendingEssential.visualSignature.essentialRules[0].candidateTreatmentIds.includes("still-motion"), "an unqualified essential treatment remains in the rule");
assert(pendingEssential.blockedSignals.some(row => row.reason === "CAPABILITY_UNAVAILABLE" && row.treatmentIds.includes("still-motion")), "an unqualified essential treatment is explicitly flagged for qualification");

const negative = build(collect([observation({id: "neg-a", sourceRefId: "src-a", polarity: "negative"}), observation({id: "neg-b", sourceRefId: "src-b", polarity: "negative"})]));
assert.equal(negative.visualSignature.forbiddenRules.length, 1);
assert(!("fallbackTreatmentIds" in negative.visualSignature.forbiddenRules[0]));
assert.throws(() => collectChannelEvidence({channelId: "channel-fixture", sources, observations: [{...observation({id: "bad", sourceRefId: "src-a"}), mediaRefs: ["https://example.test/clip.mp4"]}], policy: {}}), error => error instanceof ChannelEvidenceError && error.code === "UNSUPPORTED_EVIDENCE");

const changedSnapshot = snapshot();
changedSnapshot.treatments[0].status = "blocked";
assert(validateChannelProfileProposal(proposal, {evidence, registrySnapshot: changedSnapshot, policy}).errors.some(row => row.code === "REGISTRY_SNAPSHOT_MISMATCH"));
console.log("test_channel_profile_proposal: PASS");
