#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  S15_EXACT_SUCCESSOR_DAG_REASON,
  exactS15SuccessorDagEligibility,
  isGenericTypedManifestRecoveryReason,
  successorS15ContinuationPatch,
  terminalRepairEligibility,
} from "./lib/autopilot_supervisor.mjs";
import {
  S15_RECOVERY_CONTINUATION_BATCH,
  S15_RECOVERY_CONTINUATION_FRONTIER,
  S15_RECOVERY_CONTINUATION_ID,
  S15_RECOVERY_CONTINUATION_PURPOSE,
  createS15RecoveryContinuation,
  writeS15RecoveryContinuation,
} from "./lib/s15_recovery_continuation.mjs";
import {loadWorkOrderStore, WorkOrderState} from "./lib/work_orders.mjs";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const write = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, Buffer.isBuffer(value) || typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const read = (root, relative) => JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
const batchHash = S15_RECOVERY_CONTINUATION_BATCH;
const fixtureEpisode = ["EP", "002"].join("");
const allocationId = "beat-one";
const candidateId = "library:candidate-one";

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-stale-successor-rebind-"));
  const artifactPath = "assets/history/_review/strips/beat-one.png";
  const artifact = Buffer.from("fixture-image-artifact");
  write(root, artifactPath, artifact);
  const artifactSha256 = sha(artifact);
  const candidate = {
    id: candidateId,
    mediaType: "image",
    localPreview: artifactPath,
    reviewEvidence: {artifactSha256, batchHash},
  };
  const candidates = {schemaVersion: 2, episode: fixtureEpisode, batchHash, items: {
    [allocationId]: {outcome: "selected", mediaType: "image", candidates: [candidate]},
  }};
  write(root, "assets/history/_review/candidates.json", candidates);
  const gaps = {schemaVersion: 1, episode: fixtureEpisode, batchHash, gaps: [{
    name: allocationId,
    source: "review-quality",
    reason: "no current ledger verdict",
    classification: "review_not_completed",
  }]};
  const gapFile = write(root, "assets/history/_review/shortlist_gaps.json", gaps);
  const staleGapSha256 = "a".repeat(64);
  const staleManifest = {
    schemaVersion: 1,
    kind: "s15-exact-recovery-continuation",
    status: "prepared",
    episode: fixtureEpisode,
    stage: "S15",
    purpose: S15_RECOVERY_CONTINUATION_PURPOSE,
    recoveryId: S15_RECOVERY_CONTINUATION_ID,
    recoveryToken: "s15-recovery-stale-token",
    frontierDigest: S15_RECOVERY_CONTINUATION_FRONTIER,
    batchHash,
    gapSha256: staleGapSha256,
    source: {candidates: "assets/history/_review/candidates.json", gaps: "assets/history/_review/shortlist_gaps.json", priorRecovery: "assets/history/_review/typed_review_gap_recovery.json"},
    queues: {ambiguousReview: [{allocationId, name: allocationId, candidateIds: [candidateId], mediaType: "image"}], actionWindow: []},
    provisionalResults: [],
    workOrders: {ids: [], orderDigest: sha(JSON.stringify([])), orderCount: 0, readyCount: 0},
    transmission: {authorized: false, provider: null, scope: null},
  };
  const staleManifestPath = "assets/history/_review/typed_review_gap_recovery.continuation.json";
  const staleManifestFile = write(root, staleManifestPath, staleManifest);
  const successorDAG = {
    manifest: staleManifestPath,
    manifestSha256: sha(fs.readFileSync(staleManifestFile)),
    recoveryId: S15_RECOVERY_CONTINUATION_ID,
    recoveryToken: staleManifest.recoveryToken,
    frontierDigest: S15_RECOVERY_CONTINUATION_FRONTIER,
    batchHash,
  };
  const failure = {
    stage: "S15",
    classification: "review-resourcing-exhausted",
    message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",
    recordedAt: "2026-08-24T01:00:00.000Z",
    batchHash,
    gapFile: "assets/history/_review/shortlist_gaps.json",
    successorDAG,
    gapTaxonomy: {reviewNotCompleted: 1, videoActionWindowMissing: 0, providerCoverageIncomplete: 0, providerDeferred: 0},
  };
  const job = {episode: fixtureEpisode, jobId: "s15-stale-successor-job", state: {
    status: "failed-nonretryable",
    lastProgressStage: "S14",
    failure,
    terminalRecovery: {reason: "bounded S15 exact recovery continuation", recoveryContract: "s15-exact-recovery-continuation-v1", recoveryToken: "s15-recovery-old-token"},
    qualityGapRecovery: {aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED", batchHash, gapFile: "assets/history/_review/shortlist_gaps.json", typedRecovery: {status: "exhausted"}},
  }};
  const authority = {ok: true, commit: "new-s15-successor-contract", pinnedAt: Date.parse("2026-08-24T02:00:00.000Z"), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "test-delegation", recoveryCapabilities: ["production-recovery"]};
  const typedRecovery = {schemaVersion: 1, episode: fixtureEpisode, batchHash, gapSha256: staleGapSha256, queues: {ambiguousReview: [{name: allocationId, shortlistCandidateIds: [candidateId], mediaType: "image"}], actionWindow: []}};
  write(root, "assets/history/_review/typed_review_gap_recovery.json", typedRecovery);
  return {root, gapFile, staleManifestFile, staleManifest, successorDAG, failure, job, authority, candidates, candidate, artifactSha256};
}

const f = fixture();
assert.equal(isGenericTypedManifestRecoveryReason("bounded S15 exact recovery continuation"), false, "exact successor continuation bypasses the legacy typed-manifest projection");
assert.equal(isGenericTypedManifestRecoveryReason("bounded S15 exact successor DAG continuation"), true, "uncompiled exact successor receipts remain eligible for their bootstrap path");
assert.equal(isGenericTypedManifestRecoveryReason("bounded S15 typed frontier activation"), true, "ordinary typed frontier activation retains the generic projection path");
const beforeStale = sha(fs.readFileSync(f.staleManifestFile));
const beforePrior = sha(fs.readFileSync(path.join(f.root, "assets/history/_review/typed_review_gap_recovery.json")));
const eligible = exactS15SuccessorDagEligibility({root: f.root, job: f.job, failure: f.failure});
assert.equal(eligible.eligible, true, "stale gap hash with exact successor identity is compilable");
assert.equal(eligible.reason, S15_EXACT_SUCCESSOR_DAG_REASON, "stale successor uses explicit exact-DAG reason");
assert.equal(eligible.reviewQueues.length, 1, "only current typed review rows enter the successor frontier");
const terminal = terminalRepairEligibility(f.job, f.authority, {root: f.root});
assert.equal(terminal.eligible, true, "terminal eligibility promotes stale exact successor");
assert.equal(terminal.reason, S15_EXACT_SUCCESSOR_DAG_REASON, "terminal eligibility does not fall through to generic S15");

const freshPath = "assets/history/_review/typed_review_gap_recovery.successor.json";
const first = writeS15RecoveryContinuation({
  root: f.root,
  episode: fixtureEpisode,
  jobId: f.job.jobId,
  manifestPath: freshPath,
  expectedBatchHash: batchHash,
  expectedGapSha256: eligible.currentGapSha256,
  typedQueues: eligible.typedQueues,
  tokenFactory: () => "s15-recovery-fresh-token-1",
});
assert.notEqual(first.manifest.recoveryToken, f.staleManifest.recoveryToken, "successor compilation mints a fresh token");
assert.notEqual(first.manifestSha256, beforeStale, "successor manifest hash is fresh");
assert.equal(first.manifest.gapSha256, eligible.currentGapSha256, "fresh manifest binds current gap hash");
assert.equal(sha(fs.readFileSync(f.staleManifestFile)), beforeStale, "stale receipt remains byte-identical history");
assert.equal(sha(fs.readFileSync(path.join(f.root, "assets/history/_review/typed_review_gap_recovery.json"))), beforePrior, "prior typed recovery receipt remains byte-identical history");
const store = loadWorkOrderStore({root: f.root, episode: fixtureEpisode, jobId: f.job.jobId});
const exactOrders = Object.values(store.orders).filter(order => order.inputs?.recoveryToken === first.manifest.recoveryToken);
assert.ok(exactOrders.length > 0, "fresh successor creates an identity-bound DAG");
assert.ok(exactOrders.every(order => ["S15", "S16"].includes(order.stage)), "successor cannot create S12-S14 replay work");
const reconciler = exactOrders.find(order => order.type === "RECONCILE_S15_RECOVERY");
assert.equal(reconciler?.status, WorkOrderState.READY, "fresh reconciler is immediately ready");
assert.equal(reconciler?.claimedBy, null, "fresh reconciler is ownerless and reclaimable");
assert.equal(reconciler?.completionContract?.networkForbidden, true, "compilation does not grant provider transmission");

const reboundPatch = successorS15ContinuationPatch({
  job: f.job,
  continuation: first,
  authority: f.authority,
  failure: f.failure,
  now: () => "2026-08-24T02:00:00.000Z",
});
assert.equal(reboundPatch.status, "claimed", "successor rebind leaves the exact continuation runnable");
assert.equal(reboundPatch.failure, null, "active terminal failure is cleared only after its typed history is preserved");
assert.equal(reboundPatch.terminalRecovery.recoveryToken, first.manifest.recoveryToken, "active receipt follows the fresh successor token");
assert.equal(reboundPatch.terminalRecovery.manifestSha256, first.manifestSha256, "active receipt follows the fresh successor manifest hash");
assert.equal(reboundPatch.terminalRecoveryProgress.successorCompiledAt, "2026-08-24T02:00:00.000Z", "successor compile progress is hash-bound and durable");
assert.ok(reboundPatch.terminalRecoveryHistory.some(row => row.recoveryToken === f.job.state.terminalRecovery.recoveryToken), "prior terminal receipt remains immutable history");
const reboundJob = {...f.job, state: {...f.job.state, ...reboundPatch}};
const {validateExactS15Continuation} = await import("./lib/s15_recovery_activation.mjs");
const rebound = validateExactS15Continuation({
  root: f.root,
  job: reboundJob,
  authority: f.authority,
  manifestPath: freshPath,
  transmissionEligible: false,
});
assert.equal(rebound.eligible, true, "fresh successor identity is immediately reclaimable after rebind");
assert.equal(rebound.manifest.recoveryToken, first.manifest.recoveryToken, "reclaim validation uses the active successor token");

const second = createS15RecoveryContinuation({
  root: f.root,
  episode: fixtureEpisode,
  jobId: f.job.jobId,
  manifestPath: freshPath,
  expectedBatchHash: batchHash,
  expectedGapSha256: eligible.currentGapSha256,
  typedQueues: eligible.typedQueues,
  tokenFactory: () => "s15-recovery-fresh-token-2",
});
assert.deepEqual(second.manifest.queues, first.manifest.queues, "restart preserves the same deduplicated typed frontier");
assert.equal(second.manifest.frontierDigest, first.manifest.frontierDigest, "restart preserves frontier identity");
assert.equal(second.manifest.batchHash, first.manifest.batchHash, "restart preserves batch identity");

const foreignIdentity = {...f.failure, successorDAG: {...f.failure.successorDAG, frontierDigest: "c".repeat(64)}};
assert.notEqual(exactS15SuccessorDagEligibility({root: f.root, job: f.job, failure: foreignIdentity})?.eligible, true, "foreign frontier identity fails closed");
const foreignBatch = {...f.failure, batchHash: "d".repeat(64), successorDAG: {...f.failure.successorDAG, batchHash: "d".repeat(64)}};
assert.notEqual(exactS15SuccessorDagEligibility({root: f.root, job: f.job, failure: foreignBatch})?.eligible, true, "foreign batch identity fails closed");
const unrelatedS15 = {...f.job, state: {...f.job.state, terminalRecovery: {reason: "bounded S15 typed residual queue boundary"}}};
assert.notEqual(exactS15SuccessorDagEligibility({root: f.root, job: unrelatedS15, failure: f.failure})?.eligible, true, "unrelated S15 recovery lineage fails closed");
const semanticGaps = {schemaVersion: 1, episode: fixtureEpisode, batchHash, gaps: [{name: allocationId, source: "review-quality", reason: "semantic gap", classification: "semantic_exhausted"}]};
write(f.root, "assets/history/_review/shortlist_gaps.json", semanticGaps);
const semanticOnly = exactS15SuccessorDagEligibility({root: f.root, job: f.job, failure: f.failure});
assert.equal(semanticOnly.eligible, false, "semantic-only frontier cannot compile an exact successor");
assert.match(semanticOnly.reason, /non-empty typed frontier/, "semantic-only rejection is explicit");

fs.rmSync(f.root, {recursive: true, force: true});
console.log("S15 stale successor rebind tests passed");
