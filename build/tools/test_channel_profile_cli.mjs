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
import {QUALIFICATION_INPUT_PATHS, loadTreatmentQualifications, qualificationInputsHash} from "./lib/qualification_identity.mjs";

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
  const effectiveSnapshot = buildCapabilitySnapshot({registry, qualifications: loadTreatmentQualifications({root: engineFixture, registry}), engineCommit: "a".repeat(40), profileId: "titanic-works", qualificationInputsHash: qualificationInputsHash(engineFixture)});
  const effectiveTreatments = new Map(effectiveSnapshot.treatments.map(row => [row.id, row]));
  const blocksForRule = (candidateProposal, rule) => candidateProposal.blockedSignals.filter(block => block.evidenceRefs.some(ref => rule.evidenceRefs.includes(ref)));
  const object3d = effectiveTreatments.get("object-3d");
  const object3dEssentialRule = proposal.visualSignature.essentialRules.find(row => row.candidateTreatmentIds.includes("object-3d"));
  assert(object3dEssentialRule);
  const threeDStatus = blocksForRule(proposal, object3dEssentialRule).find(row => row.treatmentIds.includes("object-3d"));
  if (object3d.status === "qualified") {
    assert.equal(threeDStatus, undefined, "currently qualified essential treatment is not held for qualification");
  } else {
    assert.equal(threeDStatus?.reason, "CAPABILITY_UNAVAILABLE", "unqualified essential treatment is explicitly held for qualification");
    assert.equal(object3dEssentialRule?.qualificationRequired, true);
  }
  assert(proposal.visualSignature.essentialRules.some(row => row.candidateTreatmentIds.includes("object-3d")), "essential treatment remains in the proposal");
  for (const rule of proposal.visualSignature.essentialRules) {
    assert.equal(rule.qualificationRequired, true, `${rule.ruleId} remains qualification-gated as an essential rule`);
    for (const treatmentId of [...rule.candidateTreatmentIds, ...rule.fallbackTreatmentIds]) {
      const effective = effectiveTreatments.get(treatmentId);
      assert(effective, `essential treatment ${treatmentId} is in the effective capability snapshot`);
      const blocked = blocksForRule(proposal, rule).find(row => row.treatmentIds.includes(treatmentId));
      if (effective.status === "qualified") assert.equal(blocked, undefined, `${treatmentId} is not held when effectively qualified`);
      else {
        assert.equal(blocked?.reason, "CAPABILITY_UNAVAILABLE", `${treatmentId} is held when not effectively qualified`);
        assert.equal(rule.qualificationRequired, true, `${rule.ruleId} remains qualification-gated for ${treatmentId}`);
      }
    }
  }

  const snapshot = buildCapabilitySnapshot({registry, qualifications: [], engineCommit: "a".repeat(40), profileId: "titanic-works", qualificationInputsHash: qualificationInputsHash(engineFixture)});
  const evidenceSources = [
    {sourceRefId: "source-a", kind: "metadata", uri: "urn:channel-note:a", title: "A", publisher: "Fixture", accessedAt: now.toISOString()},
    {sourceRefId: "source-b", kind: "metadata", uri: "urn:channel-note:b", title: "B", publisher: "Fixture", accessedAt: now.toISOString()},
  ];
  const invalidEvidence = collectChannelEvidence({channelId: "titanic-works", sources: evidenceSources, observations: [{
    observationId: "invalid-treatment", sourceType: "competitor", sourceRefIds: ["source-a", "source-b"], observationType: "treatment", statement: "Invalid treatment ID.", confidence: 0.9,
    signal: {polarity: "positive", treatmentFamily: "bad", treatmentIds: ["not-registered"], fallbackTreatmentIds: ["still-motion"], trigger: {event: "named_entity", requiredFields: ["entity"]}, requiredDataKinds: ["entity"], supportScore: 0.9, observedCount: 1, minDurationMs: 0, medianSpacingMs: null, cooldownGroup: "invalid"},
  }], policy: {collectedAt: now.toISOString()}});
  const object3dRule = proposal.visualSignature.essentialRules.find(row => row.candidateTreatmentIds.includes("object-3d"));
  const unqualifiedEvidence = collectChannelEvidence({channelId: "titanic-works", sources: evidenceSources, observations: [{
    observationId: "object-3d-unqualified-fixture", sourceType: "competitor", sourceRefIds: evidenceSources.map(row => row.sourceRefId), observationType: "treatment", statement: "A three-dimensional cutaway is an essential visual treatment.", confidence: 0.9,
    signal: {polarity: "positive", treatmentFamily: object3dRule.treatmentFamily, treatmentIds: object3dRule.candidateTreatmentIds, fallbackTreatmentIds: object3dRule.fallbackTreatmentIds, trigger: object3dRule.trigger, requiredDataKinds: object3dRule.requiredDataKinds, supportScore: 0.9, observedCount: 1, minDurationMs: object3dRule.minDurationMs, medianSpacingMs: object3dRule.minSpacingMs, cooldownGroup: object3dRule.cooldownGroup},
  }], policy: {collectedAt: now.toISOString()}});
  const unqualifiedProposal = buildChannelProfileProposal({evidence: unqualifiedEvidence, registrySnapshot: snapshot, policy: registry.channelProfileProposalPolicy});
  const heldEssentialRule = unqualifiedProposal.visualSignature.essentialRules.find(row => row.candidateTreatmentIds.includes("object-3d"));
  assert(heldEssentialRule, "object-3d remains essential without a qualification receipt");
  assert.equal(heldEssentialRule.qualificationRequired, true);
  const heldObject3d = blocksForRule(unqualifiedProposal, heldEssentialRule).find(row => row.treatmentIds.includes("object-3d"));
  assert.equal(heldObject3d?.reason, "CAPABILITY_UNAVAILABLE");
  const mixedSnapshot = structuredClone(effectiveSnapshot);
  for (const id of ["diagram", "still-motion"]) { const row = mixedSnapshot.treatments.find(item => item.id === id); row.status = "qualified"; row.qualificationRefs = [crypto.createHash("sha256").update(`synthetic:${id}`).digest("hex")]; }
  const scroll = mixedSnapshot.treatments.find(item => item.id === "scroll-camera-story"); scroll.status = "blocked"; scroll.qualificationRefs = [];
  const mixedEvidence = collectChannelEvidence({channelId:"titanic-works",sources:evidenceSources,observations:[
    ...["source-a","source-b"].map((sourceRefId,index)=>({observationId:`mixed-diagram-${index}`,sourceType:"competitor",sourceRefIds:[sourceRefId],observationType:"treatment",statement:"Essential diagram treatment",confidence:.9,signal:{polarity:"positive",treatmentFamily:"diagram",treatmentIds:["diagram"],fallbackTreatmentIds:["still-motion"],trigger:{event:"mechanism_explanation",requiredFields:["claim"]},requiredDataKinds:["source-claim"],supportScore:.9,observedCount:1,minDurationMs:900,medianSpacingMs:18000,cooldownGroup:"diagram-essential"}})),
    {observationId:"mixed-optional-timeline",sourceType:"competitor",sourceRefIds:["source-a"],observationType:"treatment",statement:"Optional timeline treatment",confidence:.65,signal:{polarity:"positive",treatmentFamily:"timeline",treatmentIds:["scroll-camera-story"],fallbackTreatmentIds:["diagram"],trigger:{event:"phase_change",requiredFields:["claim"]},requiredDataKinds:["source-claim"],supportScore:.8,observedCount:1,minDurationMs:900,medianSpacingMs:18000,cooldownGroup:"timeline-optional"}},
  ],policy:{collectedAt:now.toISOString()}});
  const mixedProposal=buildChannelProfileProposal({evidence:mixedEvidence,registrySnapshot:mixedSnapshot,policy:registry.channelProfileProposalPolicy});
  const mixedDiagram=mixedProposal.visualSignature.essentialRules.find(rule=>rule.treatmentFamily==="diagram");
  assert(mixedDiagram?.qualificationRequired); assert.equal(blocksForRule(mixedProposal,mixedDiagram).length,0);
  assert.equal(mixedProposal.visualSignature.optionalRules.some(rule=>rule.treatmentFamily==="timeline"),false);
  const mixedTimelineBlock=mixedProposal.blockedSignals.find(block=>block.signalKey.startsWith("timeline|phase_change|"));
  assert.equal(mixedTimelineBlock?.reason,"CAPABILITY_UNAVAILABLE");
  assert.deepEqual(new Set(mixedTimelineBlock?.treatmentIds),new Set(["scroll-camera-story","diagram"]));
  assert.throws(() => buildChannelProfileProposal({evidence: invalidEvidence, registrySnapshot: snapshot, policy: registry.channelProfileProposalPolicy}), error => error.code === "UNSUPPORTED_EVIDENCE");

  const approvalTreatmentIds = [...proposal.visualSignature.essentialRules, ...proposal.visualSignature.optionalRules]
    .flatMap(rule => [...rule.candidateTreatmentIds, ...rule.fallbackTreatmentIds]);
  const approvalReady = approvalTreatmentIds.every(id => effectiveTreatments.get(id)?.status === "qualified");
  // A package-lock change is a qualification input change; preserve the CLI approval proof when
  // the copied fixture still has current effective receipts, and never re-pin stale receipts.
  if (approvalReady) {
    const {output: approvedOutput, profile} = approveChannelProfileFile({root: engineFixture, proposalFile: output, statement: approvalStatement, now});
    assert.equal(approvedOutput, path.join(engineFixture, "build/config/channel_profiles.json"));
    assert.equal(profile.status, "APPROVED");
    assert.equal(profile.userApproval.statement, approvalStatement);
    assert.equal(profile.userApproval.contentHash, crypto.createHash("sha256").update(JSON.stringify({approvedAt: "2026-10-03", statement: approvalStatement})).digest("hex"));
    assert.equal(JSON.parse(fs.readFileSync(approvedOutput, "utf8")).profiles["titanic-works"].profileHash, profile.profileHash);
    assert.equal(validateChannelProfile({...profile, userApproval: {...profile.userApproval, statement: "changed"}}, {proposal, registrySnapshot: effectiveSnapshot}).ok, false, "approval statement is hash-bound");
  }
  console.log("test_channel_profile_cli: PASS");
} finally {
  removeTempDirSafe(temporaryRoot);
}
