import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {buildChannelProfileProposal} from "./lib/channel_profile_builder.mjs";
import {buildCapabilitySnapshot} from "./lib/capability_registry.mjs";
import {collectChannelEvidence} from "./lib/channel_evidence_collector.mjs";
import {validateChannelProfile} from "./lib/channel_profile_validator.mjs";
import {proposeChannelProfile, approveChannelProfileFile} from "./channel_profile.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {QUALIFICATION_INPUT_PATHS} from "./lib/qualification_identity.mjs";

const engineRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const temporaryRoot = makeTestTempDir("channel-profile-cli-");
const engineFixture = path.join(temporaryRoot, "engine");
const channelRoot = path.join(temporaryRoot, "channel");
const now = new Date("2026-10-03T12:00:00.000Z");
const approvalStatement = "Titanic works channel profile is approved aswell as you wanted me to.";

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

try {
  const fixtureEpisode = FIXTURE_RANGE_LABEL.split("-")[0];
  assert.equal(assertFixtureEpisode(fixtureEpisode), fixtureEpisode);

  fs.mkdirSync(path.join(engineFixture, ".git"), {recursive: true});
  fs.writeFileSync(path.join(engineFixture, ".git", "HEAD"), `${"a".repeat(40)}\n`);
  fs.mkdirSync(path.join(engineFixture, "build/config"), {recursive: true});
  fs.copyFileSync(path.join(engineRoot, "build/config/treatment_registry.json"), path.join(engineFixture, "build/config/treatment_registry.json"));
  fs.copyFileSync(path.join(engineRoot, "build/config/channel_profiles.json"), path.join(engineFixture, "build/config/channel_profiles.json"));
  for (const relative of QUALIFICATION_INPUT_PATHS) {
    if (relative === "build/treatments/**") continue;
    const source = path.join(engineRoot, ...relative.split("/"));
    const destination = path.join(engineFixture, ...relative.split("/"));
    fs.mkdirSync(path.dirname(destination), {recursive: true});
    fs.copyFileSync(source, destination);
  }
  fs.cpSync(path.join(engineRoot, "build/treatments"), path.join(engineFixture, "build/treatments"), {recursive: true});
  fs.cpSync(path.join(engineRoot, "build/qualification/treatments"), path.join(engineFixture, "build/qualification/treatments"), {recursive: true});

  const nicheRoot = path.join(channelRoot, "research/channels/engineering-megaprojects");
  writeJson(path.join(channelRoot, "build/intelligence/channel_profile.json"), {channel_id: "titanic-works", niche_id: "engineering-megaprojects", channel_name: "Titanic Works", look_hints: {palette: {ink: "#071A2B"}}});
  writeJson(path.join(channelRoot, "production/FORMAT_DNA.json"), {channel: "titanic-works", domainStrategy: "engineering-megaprojects"});
  fs.mkdirSync(nicheRoot, {recursive: true});
  fs.writeFileSync(path.join(nicheRoot, "competitors.md"), "Competitor observations support maps, data, and explanatory cutaways.\n");
  writeJson(path.join(nicheRoot, "edit_dna.json"), {slug: "engineering-megaprojects", videosStudied: [{id: "fixture-reference"}], visualGrammar: {recurringMotifs: ["maps", "charts"]}});
  writeJson(path.join(nicheRoot, "visual_measurements.json"), {schemaVersion: 1, videosStudied: 1});
  writeJson(path.join(nicheRoot, "channel_standards.json"), {channel: {channelId: "titanic-works"}, beatThem: [{qualityBar: "Show evidence in context."}]});

  const {output, proposal} = proposeChannelProfile({root: engineFixture, channel: "titanic-works", channelRoot, now});
  assert.equal(output, path.join(engineFixture, "plan/channel_profiles/titanic-works.proposal.json"));
  assert.equal(JSON.parse(fs.readFileSync(output, "utf8")).status, "PROPOSED");
  assert.equal(proposal.visualSignature.essentialRules.length, 7);
  assert.equal(proposal.visualSignature.essentialRules.find(row => row.treatmentFamily === "3d-cutaway").scope, "chapter");
  assert(proposal.visualSignature.essentialRules.some(row => row.trigger.event === "numeric_claim" && row.trigger.requiredFields.includes("single_headline")));
  assert(!proposal.visualSignature.forbiddenRules.length);
  const registry = JSON.parse(fs.readFileSync(path.join(engineFixture, "build/config/treatment_registry.json"), "utf8"));
  const object3d = registry.treatments.find(row => row.id === "object-3d");
  const threeDStatus = proposal.blockedSignals.find(row => row.treatmentIds.includes("object-3d"));
  if (object3d.status === "qualified") {
    assert.equal(threeDStatus, undefined, "currently qualified essential treatment is not held for qualification");
  } else {
    assert.equal(threeDStatus?.reason, "CAPABILITY_UNAVAILABLE", "unqualified essential treatment is explicitly held for qualification");
  }
  assert(proposal.visualSignature.essentialRules.some(row => row.candidateTreatmentIds.includes("object-3d")), "essential treatment remains in the proposal");

  const snapshot = buildCapabilitySnapshot({registry, qualifications: [], engineCommit: "a".repeat(40), profileId: "titanic-works", qualificationInputsHash: "f".repeat(64)});
  const evidenceSources = [
    {sourceRefId: "source-a", kind: "metadata", uri: "urn:channel-note:a", title: "A", publisher: "Fixture", accessedAt: now.toISOString()},
    {sourceRefId: "source-b", kind: "metadata", uri: "urn:channel-note:b", title: "B", publisher: "Fixture", accessedAt: now.toISOString()},
  ];
  const invalidEvidence = collectChannelEvidence({channelId: "titanic-works", sources: evidenceSources, observations: [{
    observationId: "invalid-treatment", sourceType: "competitor", sourceRefIds: ["source-a", "source-b"], observationType: "treatment", statement: "Invalid treatment ID.", confidence: 0.9,
    signal: {polarity: "positive", treatmentFamily: "bad", treatmentIds: ["not-registered"], fallbackTreatmentIds: ["still-motion"], trigger: {event: "named_entity", requiredFields: ["entity"]}, requiredDataKinds: ["entity"], supportScore: 0.9, observedCount: 1, minDurationMs: 0, medianSpacingMs: null, cooldownGroup: "invalid"},
  }], policy: {collectedAt: now.toISOString()}});
  assert.throws(() => buildChannelProfileProposal({evidence: invalidEvidence, registrySnapshot: snapshot, policy: registry.channelProfileProposalPolicy}), error => error.code === "UNSUPPORTED_EVIDENCE");

  const {output: approvedOutput, profile} = approveChannelProfileFile({root: engineFixture, proposalFile: output, statement: approvalStatement, now});
  assert.equal(approvedOutput, path.join(engineFixture, "build/config/channel_profiles.json"));
  assert.equal(profile.status, "APPROVED");
  assert.equal(profile.userApproval.statement, approvalStatement);
  assert.equal(profile.userApproval.contentHash, crypto.createHash("sha256").update(JSON.stringify({approvedAt: "2026-10-03", statement: approvalStatement})).digest("hex"));
  assert.equal(JSON.parse(fs.readFileSync(approvedOutput, "utf8")).profiles["titanic-works"].profileHash, profile.profileHash);
  assert.equal(validateChannelProfile({...profile, userApproval: {...profile.userApproval, statement: "changed"}}, {proposal, registrySnapshot: snapshot}).ok, false, "approval statement is hash-bound");
  console.log("test_channel_profile_cli: PASS");
} finally {
  removeTempDirSafe(temporaryRoot);
}
