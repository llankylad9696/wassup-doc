#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  S15_RECOVERY_CONTINUATION_BATCH,
  S15_RECOVERY_CONTINUATION_FRONTIER,
  S15_RECOVERY_CONTINUATION_ID,
  S15_RECOVERY_CONTINUATION_PURPOSE,
  S15_RECOVERY_IDENTITY_MODE_DERIVED,
  createS15RecoveryContinuation,
  deriveS15RecoveryIdentity,
  validateS15RecoveryManifestIdentity,
  writeS15RecoveryContinuation,
} from "./lib/s15_recovery_continuation.mjs";
import {S15_EXACT_CONTINUATION_REASON, validateExactS15Continuation} from "./lib/s15_recovery_activation.mjs";
import {exactS15WorkflowIdentity} from "./lib/autopilot_supervisor.mjs";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const put = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, Buffer.isBuffer(value) || typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const channelContext = (root, {episode, channel, niche, domain = niche}) => {
  put(root, "production/CHANNEL_PROFILE.md", `# Channel profile\n\n- Name: ${channel}\n`);
  put(root, "build/intelligence/channel_profile.json", {niche_id: niche, domain_strategy: domain, audience: {language: "en-US"}});
  put(root, `build/intake/${episode}.json`, {schemaVersion: 3, episode, channel, profile: {channel, sha256: sha(`profile:${channel}`)}});
};

function genericFixture({episode = "EP777", channel = "Documentary Alpha", niche = "history-documentary", batchHash = "7".repeat(64)} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-portability-"));
  const jobId = "portable-s15-job";
  channelContext(root, {episode, channel, niche});
  const artifact = Buffer.from(`portable-${episode}-${channel}`), artifactSha256 = sha(artifact);
  put(root, "assets/history/_review/previews/portable.jpg", artifact);
  const candidates = {schemaVersion: 2, episode, batchHash, items: {portable_image: {mediaType: "image", candidates: [{id: "portable:1", mediaType: "image", localPreview: "assets/history/_review/previews/portable.jpg", reviewEvidence: {batchHash, artifactSha256}}]}}};
  const gaps = {schemaVersion: 1, episode, batchHash, gaps: [{name: "portable_image", classification: "review_not_completed"}]};
  const queues = {ambiguousReview: [{name: "portable_image", normalizedReason: "REVIEW_NOT_COMPLETED", mediaType: "image", shortlistCandidateIds: ["portable:1"]}], actionWindow: []};
  put(root, "assets/history/_review/candidates.json", candidates);
  const gapFile = put(root, "assets/history/_review/shortlist_gaps.json", gaps);
  put(root, "assets/history/_review/typed_review_gap_recovery.json", {schemaVersion: 1, episode, batchHash, queues, workOrders: {frontierToken: "portable-old-token"}});
  put(root, "assets/history/_review/selections.json", {schemaVersion: 1, episode, batchHash, assignmentState: {provisionalSelections: {}}});
  return {root, episode, channel, niche, batchHash, jobId, gapSha256: sha(fs.readFileSync(gapFile)), queues};
}

{
  const fixture = genericFixture();
  try {
    const common = {root: fixture.root, episode: fixture.episode, jobId: fixture.jobId, expectedBatchHash: fixture.batchHash, expectedGapSha256: fixture.gapSha256};
    const first = createS15RecoveryContinuation({...common, tokenFactory: () => "portable-recovery-token-one"});
    const second = createS15RecoveryContinuation({...common, tokenFactory: () => "portable-recovery-token-two"});
    assert.equal(first.manifest.identityMode, S15_RECOVERY_IDENTITY_MODE_DERIVED, "non-EP002 S15 uses the generic derived identity lane");
    assert.equal(first.manifest.episode, "EP777");
    assert.match(first.manifest.recoveryId, /^S15R-EP777-77777777-[a-f0-9]{8}-[a-f0-9]{8}$/);
    assert.notEqual(first.manifest.recoveryId, S15_RECOVERY_CONTINUATION_ID, "fresh channels never inherit the Grocery EP002 recovery id");
    assert.equal(second.manifest.recoveryId, first.manifest.recoveryId, "same episode/channel/batch/gap frontier is restart-stable");
    assert.equal(second.manifest.frontierDigest, first.manifest.frontierDigest, "same exact frontier derives the same digest");
    assert.equal(validateS15RecoveryManifestIdentity({root: fixture.root, job: {episode: fixture.episode}, manifest: first.manifest}).ok, true);

    const written = writeS15RecoveryContinuation({...common, tokenFactory: () => "portable-recovery-token-three", manifestPath: "assets/history/_review/portable.continuation.json"});
    const typedFailure = {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash: fixture.batchHash};
    const authority = {ok: true, commit: "a".repeat(40), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "portable-recovery-test", recoveryCapabilities: ["production-recovery"]};
    const activationJob = {jobId: fixture.jobId, episode: fixture.episode, state: {status: "failed-nonretryable", lastProgressStage: "S14", failure: typedFailure}};
    const activated = validateExactS15Continuation({root: fixture.root, job: activationJob, authority, manifestPath: written.manifestPath});
    assert.equal(activated.eligible, true, `generic EP777 exact continuation must pass the same activation validator: ${activated.reason}`);
    const workflowJob = {jobId: fixture.jobId, episode: fixture.episode, state: {
      status: "claimed", lastProgressStage: "S14", failure: null, failureHistory: [typedFailure],
      terminalRecovery: {reason: S15_EXACT_CONTINUATION_REASON, manifestPath: written.manifestPath, manifestSha256: written.manifestSha256, batchHash: written.manifest.batchHash, recoveryId: written.manifest.recoveryId, recoveryToken: written.manifest.recoveryToken, purpose: written.manifest.purpose, frontierDigest: written.manifest.frontierDigest},
      terminalRecoveryProgress: {activatedAt: "2026-09-03T00:00:00.000Z", manifestPath: written.manifestPath, manifestSha256: written.manifestSha256, batchHash: written.manifest.batchHash, recoveryId: written.manifest.recoveryId, recoveryToken: written.manifest.recoveryToken, purpose: written.manifest.purpose, frontierDigest: written.manifest.frontierDigest},
    }};
    const workflowIdentity = exactS15WorkflowIdentity({root: fixture.root, job: workflowJob});
    assert.equal(workflowIdentity?.recoveryId, written.manifest.recoveryId, "generic supervisor workflow recognizes the derived non-EP002 continuation identity");

    const otherEpisode = deriveS15RecoveryIdentity({root: fixture.root, episode: "EP778", batchHash: fixture.batchHash, gapSha256: fixture.gapSha256, queues: fixture.queues});
    assert.notEqual(otherEpisode.recoveryId, first.manifest.recoveryId, "episode identity participates in the exact S15 recovery identity");

    channelContext(fixture.root, {episode: fixture.episode, channel: "Science Beta", niche: "science-explainer", domain: "science-explainer"});
    const changed = deriveS15RecoveryIdentity({root: fixture.root, episode: fixture.episode, batchHash: fixture.batchHash, gapSha256: fixture.gapSha256, queues: fixture.queues});
    assert.notEqual(changed.recoveryId, first.manifest.recoveryId, "channel/domain context participates in exact recovery identity");
    const stale = validateS15RecoveryManifestIdentity({root: fixture.root, job: {episode: fixture.episode}, manifest: first.manifest});
    assert.equal(stale.ok, false, "a derived manifest from another channel workspace fails closed");
    assert.match(stale.reason, /context|identity/i);
  } finally { fs.rmSync(fixture.root, {recursive: true, force: true}); }
}

{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-legacy-channel-scope-"));
  try {
    const legacy = {
      schemaVersion: 1,
      kind: "s15-exact-recovery-continuation",
      status: "prepared",
      episode: "EP002",
      stage: "S15",
      purpose: S15_RECOVERY_CONTINUATION_PURPOSE,
      batchHash: S15_RECOVERY_CONTINUATION_BATCH,
      gapSha256: "a".repeat(64),
      recoveryId: S15_RECOVERY_CONTINUATION_ID,
      frontierDigest: S15_RECOVERY_CONTINUATION_FRONTIER,
    };
    channelContext(root, {episode: "EP002", channel: "Unrelated Channel", niche: "unrelated-domain"});
    const foreign = validateS15RecoveryManifestIdentity({root, job: {episode: "EP002"}, manifest: legacy});
    assert.equal(foreign.ok, false, "another channel's EP002 cannot inherit the Grocery fixed recovery generation");
    assert.match(foreign.reason, /Grocery Verdict.*foreign/i);

    channelContext(root, {episode: "EP002", channel: "Grocery Verdict", niche: "grocery-label-investigation"});
    const preserved = validateS15RecoveryManifestIdentity({root, job: {episode: "EP002"}, manifest: legacy});
    assert.equal(preserved.ok, true, "the historical Grocery Verdict EP002 identity remains admissible in its own channel context");
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
}

{
  const fixture = genericFixture({episode: "EP002", channel: "Unrelated Channel", niche: "unrelated-domain", batchHash: S15_RECOVERY_CONTINUATION_BATCH});
  try {
    const implicit = createS15RecoveryContinuation({root: fixture.root, episode: fixture.episode, jobId: fixture.jobId, tokenFactory: () => "foreign-ep002-derived-token"});
    assert.equal(implicit.manifest.identityMode, S15_RECOVERY_IDENTITY_MODE_DERIVED, "foreign EP002 with the historical batch hash derives its own workspace identity");
    assert.notEqual(implicit.manifest.recoveryId, S15_RECOVERY_CONTINUATION_ID, "foreign EP002 creation cannot mint the Grocery legacy recovery id implicitly");
    assert.throws(() => createS15RecoveryContinuation({
      root: fixture.root,
      episode: fixture.episode,
      jobId: fixture.jobId,
      recoveryId: S15_RECOVERY_CONTINUATION_ID,
      frontierDigest: S15_RECOVERY_CONTINUATION_FRONTIER,
      tokenFactory: () => "foreign-ep002-explicit-token",
    }), /Grocery Verdict EP002.*foreign/i, "explicit legacy identity minting is refused outside the Grocery workspace");
  } finally { fs.rmSync(fixture.root, {recursive: true, force: true}); }
}

console.log("test_s15_recovery_portability: PASS (derived cross-episode/channel/domain identity plus isolated Grocery EP002 legacy compatibility)");
