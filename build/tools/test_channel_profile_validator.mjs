import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {collectChannelEvidence} from "./lib/channel_evidence_collector.mjs";
import {buildChannelProfileProposal, hashTreatmentRegistrySnapshot} from "./lib/channel_profile_builder.mjs";
import {approvalContentHash, approveChannelProfile, profileHash, validateChannelProfile, writeApprovedChannelProfile} from "./lib/channel_profile_validator.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

// W688a: approval requires an explicit platform-compliance entry for the channel; the fixture channel gets one in its own root.
const complianceRoot = makeTestTempDir("profile-compliance-");
fs.mkdirSync(path.join(complianceRoot, "build/config"), {recursive: true});
fs.writeFileSync(path.join(complianceRoot, "build/config/platform_compliance_policy.json"), JSON.stringify({schemaVersion: "PlatformCompliancePolicyV1", byChannel: {"fixture-channel": {}}}));
process.on("exit", () => removeTempDirSafe(complianceRoot));

const at = "2026-09-30T12:00:00.000Z";
assert.equal(assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]), FIXTURE_RANGE_LABEL.split("-")[0]);
const sourceRefs = [
  {sourceRefId: "source-a", kind: "metadata", uri: "urn:channel-note:profile-a", title: "A", publisher: "Fixture", accessedAt: at},
  {sourceRefId: "source-b", kind: "public-page", uri: "https://example.test/b", title: "B", publisher: "Fixture", accessedAt: at},
];
const policy = {schemaVersion: 1, essentialMinDistinctSources: 2, essentialMinConfidence: 0.7, essentialMinSupport: 0.6, optionalMinConfidence: 0.5,
  forbiddenMinDistinctSources: 2, forbiddenMinConfidence: 0.7, defaultMinSpacingMs: 18000, defaultMaxOverlayCountPerMinute: 12, maxFallbackDepth: 2,
  requireQualifiedEssential: true, qualificationStatusField: "qualificationStatus", qualifiedValue: "QUALIFIED", proposalStatus: "PROPOSED", competitorMediaImported: false};
function snapshot({blocked = [], extraFallbacks = []} = {}) {
  return {schemaVersion: "CapabilitySnapshotV1", registryHash: "a".repeat(64), engineCommit: "b".repeat(40), profileId: "fixture-profile",
    treatments: ["still-motion", "callout", ...extraFallbacks].map(id => ({id, status: blocked.includes(id) ? "blocked" : "qualified", qualificationRefs: blocked.includes(id) ? [] : [crypto.createHash("sha256").update(id).digest("hex")], requiredDataKinds: [], rendererDependencies: [], fallbackTreatmentIds: []}))};
}
function evidence(signalOverrides = {}) {
  const signal = {polarity: "positive", treatmentFamily: "annotation", treatmentIds: ["still-motion"], fallbackTreatmentIds: ["callout"],
    trigger: {event: "named_entity", requiredFields: ["entity"]}, requiredDataKinds: ["entity"], supportScore: 0.8, observedCount: 3, minDurationMs: 900, medianSpacingMs: 18000, cooldownGroup: "annotation", ...signalOverrides};
  return collectChannelEvidence({channelId: "fixture-channel", sources: sourceRefs, observations: sourceRefs.map((source, index) => ({observationId: `observation-${index}`, sourceType: "competitor", sourceRefIds: [source.sourceRefId], observationType: "treatment", statement: "A repeated treatment pattern.", confidence: 0.9, signal})), policy: {collectedAt: at}});
}
function proposalFor(snapshotValue, signalOverrides) { return buildChannelProfileProposal({evidence: evidence(signalOverrides), registrySnapshot: snapshotValue, policy}); }
function approval(statement = "I approve this channel profile proposal.", approvedAt = "2026-10-03") { return {statement, approvedAt, contentHash: approvalContentHash(statement, approvedAt)}; }
function approved(snapshotValue = snapshot(), overrides = {}) {
  const proposal = proposalFor(snapshotValue, overrides);
  const profile = approveChannelProfile({root: complianceRoot, proposal, userApproval: approval(), registrySnapshot: snapshotValue});
  return {proposal, profile, snapshot: snapshotValue};
}

const {proposal, profile, snapshot: current} = approved();
const nextEngineSnapshot = {...current, engineCommit: "d".repeat(40)};
assert.equal(hashTreatmentRegistrySnapshot(nextEngineSnapshot), hashTreatmentRegistrySnapshot(current), "approved treatment projection is independent of the run-bound engine commit");
const blockedSnapshot = structuredClone(current);
blockedSnapshot.treatments[0].status = "blocked";
assert.notEqual(hashTreatmentRegistrySnapshot(blockedSnapshot), hashTreatmentRegistrySnapshot(current), "blocked treatment dispositions remain approval-bound");
assert.equal(profile.status, "APPROVED");
assert.equal(profile.profileHash, profileHash(profile));
assert.equal(validateChannelProfile(profile, {proposal, registrySnapshot: current}).ok, true);
assert.equal(profile.registrySnapshotHash, proposal.registrySnapshotHash);
assert.deepEqual(profile.competitorEvidenceRefs, proposal.evidenceRefs);
assert(profile.qualificationRefs.length > 0);
assert.equal(profile.userApproval.contentHash, approvalContentHash(profile.userApproval.statement, profile.userApproval.approvedAt));
assert(!validateChannelProfile({...profile, userApproval: {...profile.userApproval, approvedAt: "2026-10-02"}}, {proposal, registrySnapshot: current}).ok, "approval date is covered by the approval hash");
const impossibleApprovalDate = structuredClone(profile);
impossibleApprovalDate.userApproval.approvedAt = "2026-02-31";
impossibleApprovalDate.userApproval.contentHash = approvalContentHash(impossibleApprovalDate.userApproval.statement, impossibleApprovalDate.userApproval.approvedAt);
impossibleApprovalDate.profileHash = profileHash(impossibleApprovalDate);
assert(!validateChannelProfile(impossibleApprovalDate, {proposal, registrySnapshot: current}).ok, "approval date must be a real calendar date");
assert.throws(() => approveChannelProfile({root: complianceRoot, proposal, registrySnapshot: current}), error => error.code === "MISSING_OR_INVALID_APPROVAL");
assert.throws(() => approveChannelProfile({root: complianceRoot, proposal, userApproval: {...approval(), contentHash: "0".repeat(64)}, registrySnapshot: current}), error => error.code === "MISSING_OR_INVALID_APPROVAL");

const stale = structuredClone(current);
stale.treatments[0].status = "blocked";
assert.throws(() => approveChannelProfile({root: complianceRoot, proposal, userApproval: approval(), registrySnapshot: stale}), error => error.code === "REGISTRY_SNAPSHOT_MISMATCH");
const disabledSnapshot = snapshot({blocked: ["still-motion"]});
const disabledProposal = structuredClone(proposal);
disabledProposal.registrySnapshotHash = hashTreatmentRegistrySnapshot(disabledSnapshot);
const disabledProfile = approveChannelProfile({root: complianceRoot, proposal: disabledProposal, userApproval: approval(), registrySnapshot: disabledSnapshot});
assert(disabledProfile.formatMenu.treatmentFamilies.some(row => row.treatmentIds.includes("still-motion")), "unqualified competitor evidence remains an optional menu row");
assert(!disabledProfile.qualificationRefs.includes(crypto.createHash("sha256").update("still-motion").digest("hex")), "unqualified menu options do not claim qualification evidence");

const staticMenu = structuredClone(profile);
staticMenu.formatMenu.hookTypes[0].preferredTreatmentIds = ["still-motion"];
staticMenu.profileHash = profileHash(staticMenu);
assert(validateChannelProfile(staticMenu, {proposal, registrySnapshot: current}).errors.some(row => row.code === "INVALID_PROFILE"), "V3 refuses static preferred-treatment lists");

const forbiddenProposal = structuredClone(proposal);
forbiddenProposal.visualSignature.forbiddenRules.push({ruleId: "forbid-still-motion", scope: "trigger", trigger: {event: "named_entity", requiredFields: ["entity"]}, treatmentFamily: "annotation", treatmentIds: ["still-motion"], evidenceRefs: proposal.evidenceRefs, reason: "Fixture forbidden overlap"});
assert.throws(() => approveChannelProfile({root: complianceRoot, proposal: forbiddenProposal, userApproval: approval(), registrySnapshot: current}), error => error.code === "FORBIDDEN_OVERLAP");

assert.equal(profile.schemaVersion, "ChannelProfileV3");
assert.equal(Object.hasOwn(profile, "essentialRules"), false, "approved V3 profiles contain no per-trigger mandate list");
assert(profile.formatMenu.treatmentFamilies.every(row => !("preferredTreatmentIds" in row) && !("minCount" in row)), "observed treatments become optional weighted menu entries");
assert.deepEqual(profile.fallbackPolicy, {maxDepth: proposal.fallbackPolicy.maxDepth, allowCrossFamily: true, terminalAction: "BLOCKED"});
assert.deepEqual(profile.treatmentStyle, {familyWeights: {}});

const temporaryRoot = makeTestTempDir("channel-profile-validator-");
try {
  fs.mkdirSync(path.join(temporaryRoot, "build", "config"), {recursive: true});
  fs.copyFileSync(fileURLToPath(new URL("../config/channel_profiles.json", import.meta.url)), path.join(temporaryRoot, "build", "config", "channel_profiles.json"));
  const written = writeApprovedChannelProfile({root: temporaryRoot, profile, proposal, registrySnapshot: current});
  const config = JSON.parse(fs.readFileSync(written, "utf8"));
  assert.equal(config.profiles[profile.profileId].profileHash, profile.profileHash);
} finally {
  removeTempDirSafe(temporaryRoot);
}

console.log("test_channel_profile_validator: PASS");
