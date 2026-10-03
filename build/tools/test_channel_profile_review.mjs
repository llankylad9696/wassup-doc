import assert from "node:assert/strict";
import {collectChannelEvidence} from "./lib/channel_evidence_collector.mjs";
import {buildChannelProfileProposal, validateChannelProfileProposal} from "./lib/channel_profile_builder.mjs";

const at = "2026-09-30T12:00:00.000Z";
const policy = {schemaVersion: 1, essentialMinDistinctSources: 2, essentialMinConfidence: 0.7, essentialMinSupport: 0.6, optionalMinConfidence: 0.5,
  forbiddenMinDistinctSources: 2, forbiddenMinConfidence: 0.7, defaultMinSpacingMs: 18000, defaultMaxOverlayCountPerMinute: 12, maxFallbackDepth: 2,
  requireQualifiedEssential: true, qualificationStatusField: "qualificationStatus", qualifiedValue: "QUALIFIED", proposalStatus: "PROPOSED", competitorMediaImported: false};
const sources = [
  {sourceRefId: "review-a", kind: "public-page", uri: "https://example.test/a", title: "A", publisher: "Fixture", accessedAt: at},
  {sourceRefId: "review-b", kind: "metadata", uri: "urn:channel-note:b", title: "B", publisher: "Fixture", accessedAt: at},
];
function snapshot(blocked = []) {
  return {schemaVersion: "CapabilitySnapshotV1", registryHash: "a".repeat(64), engineCommit: "b".repeat(40), profileId: "review-profile",
    treatments: ["callout", "object-3d", "still-motion"].map(id => ({id, status: blocked.includes(id) ? "blocked" : "qualified", qualificationRefs: blocked.includes(id) ? [] : ["c".repeat(64)], requiredDataKinds: [], rendererDependencies: [], fallbackTreatmentIds: []}))};
}
function evidenceFor(treatmentId = "still-motion") {
  const signal = {polarity: "positive", treatmentFamily: "motion", treatmentIds: [treatmentId], fallbackTreatmentIds: ["callout"], trigger: {event: "scale_comparison", requiredFields: ["entity"]}, requiredDataKinds: ["entity"], supportScore: 0.8, observedCount: 2, minDurationMs: 1000, medianSpacingMs: 20000, cooldownGroup: "visual"};
  return collectChannelEvidence({channelId: "review-channel", sources, observations: sources.map((source, i) => ({observationId: `obs-${i}`, sourceType: i ? "outlier" : "competitor", sourceRefIds: [source.sourceRefId], observationType: "treatment", statement: "Repeated reviewed treatment fixture.", confidence: 0.9, signal})), policy: {collectedAt: at}});
}
function build(evidence, capabilitySnapshot) { return buildChannelProfileProposal({evidence, registrySnapshot: capabilitySnapshot, policy}); }

const evidence = evidenceFor();
const current = snapshot();
const proposal = build(evidence, current);
assert.equal(validateChannelProfileProposal(proposal, {evidence, registrySnapshot: current, policy}).ok, true);
const pending = build(evidenceFor("object-3d"), snapshot(["object-3d"]));
assert.equal(pending.visualSignature.essentialRules[0].qualificationRequired, true, "an unqualified essential treatment remains explicitly pending qualification");
assert.equal(validateChannelProfileProposal(pending, {evidence: evidenceFor("object-3d"), registrySnapshot: snapshot(["object-3d"]), policy}).ok, true);
const invalidPending = structuredClone(pending);
invalidPending.visualSignature.essentialRules[0].fallbackTreatmentIds = [];
assert.equal(validateChannelProfileProposal(invalidPending, {evidence: evidenceFor("object-3d"), registrySnapshot: snapshot(["object-3d"]), policy}).ok, false, "the W325 validator rejects a pending essential rule without an executable fallback");
assert.equal(proposal.status, "PROPOSED");
assert.equal(proposal.visualSignature.essentialRules[0].candidateTreatmentIds[0], "still-motion");
assert.equal(proposal.visualSignature.essentialRules[0].evidenceRefs.length, 2);
assert.deepEqual(proposal.visualSignature.forbiddenRules, []);
const negativeSignal = {...evidence.observations[0].signal, polarity: "negative"};
const negative = collectChannelEvidence({channelId: "review-channel", sources, observations: evidence.observations.map(row => ({...row, signal: negativeSignal})), policy: {collectedAt: at}});
const forbidden = build(negative, current);
assert(forbidden.visualSignature.forbiddenRules.every(rule => !("fallbackTreatmentIds" in rule)));
assert.equal(JSON.stringify(proposal).includes("ChannelProfileV2"), false);
console.log("test_channel_profile_review: PASS");
