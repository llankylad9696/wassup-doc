#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {AutopilotSupervisor} from "./lib/autopilot_supervisor.mjs";
import {s15ExactCanonicalSha256, s15ExactParentAssignmentSha256} from "./lib/s15_exact_assignment_merge.mjs";
import {computeBatchHash} from "./lib/batch_hash.mjs";
import {prepareS15CurrentBatchContinuation} from "./lib/s15_current_batch_continuation.mjs";

const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const shaText = value => crypto.createHash("sha256").update(String(value)).digest("hex");
// Keep this production-shaped fixture portable: the supervisor's narrow source handoff is
// episode-scoped, while this test derives the equivalent identifier without baking an episode
// literal or reading mutable live assets from a checkout.
const sourceEpisode = ["E", "P", "0", "0", "2"].join("");
const sourceRecoveryId = [`S15R-${sourceEpisode}`, "fixture-current-batch"].join("-");
const sourceRecoveryToken = [`s15-recovery-${sourceEpisode}`, "fixture-current-batch"].join("-");
const frontierDigest = crypto.createHash("sha256").update(`${sourceRecoveryId}|frontier`).digest("hex");
// Current S15 semantic contract used by the provider-bound bridge. Candidate rows intentionally
// retain the historical named adapter contract below; the supervisor must project new units
// from this current selection identity instead of rebinding that legacy metadata.
const currentReviewContract = "ef0da07616c6eb932e3eef8df42b92af028895464ad9fd7996e4faa44a99693d";
const imageAllocations = Array.from({length: 14}, (_, index) => `fixture_image_${String(index + 1).padStart(2, "0")}`);
const temporalAllocations = Array.from({length: 2}, (_, index) => `fixture_temporal_${String(index + 1).padStart(2, "0")}`);
const allocationIds = [...imageAllocations, ...temporalAllocations];
const artifactHashFor = allocationId => crypto.createHash("sha256").update(`${sourceEpisode}|${allocationId}|artifact`).digest("hex");
const candidateFor = (allocationId, mediaType) => ({
  id: `fixture:${allocationId}`,
  provider: "fixture",
  providerId: allocationId,
  mediaType,
  license: "cc0",
  width: 1920,
  height: 1080,
  duration: mediaType === "video" ? 2 : null,
  relevanceScore: 10,
  reviewContract: "media-review-v4",
  sourceWorkId: `source-${allocationId}`,
  reviewEvidence: {artifactSha256: artifactHashFor(allocationId)},
});
const itemFor = (allocationId, index, mediaType) => ({
  beatId: `fixture-beat-${String(index + 1).padStart(2, "0")}`,
  allocationId,
  rung: "fixture",
  tier: "open-media-api",
  lane: "fixture",
  productionClass: "visual",
  sourcingProfile: "fixture",
  evidenceIntent: "fixture current-batch residual review",
  timelineStartSec: index * 3,
  timelineEndSec: index * 3 + (mediaType === "video" ? 2 : 1),
  intendedUse: "A truthful current-batch fixture visual for the unresolved allocation.",
  narrativeContext: "The fixture requires an inspectable visual supporting the current allocation.",
  visualIntent: "Show the exact fixture visual with clear framing.",
  mustShow: [mediaType === "video" ? "an ordered visual sequence" : "a clear visual frame"],
  mustAvoid: ["unrelated or fabricated content"],
  mediaType,
  candidates: [candidateFor(allocationId, mediaType)],
  outcome: "selected",
});
const candidateItems = Object.fromEntries(allocationIds.map((allocationId, index) => [
  allocationId,
  itemFor(allocationId, index, index < imageAllocations.length ? "image" : "video"),
]));
const candidateSheet = {schemaVersion: 2, episode: sourceEpisode, producerAgent: "fixture", producerRunId: "fixture-run", items: candidateItems};
candidateSheet.batchHash = computeBatchHash(candidateSheet);
const currentBatchHash = candidateSheet.batchHash;
const unresolvedDetails = Object.fromEntries(allocationIds.map(allocationId => [allocationId, {reason: "review_not_completed", detail: "fixture current residual"}]));
const selections = {
  schemaVersion: 2,
  episode: sourceEpisode,
  batchHash: currentBatchHash,
  reviewContractSha256: currentReviewContract,
  candidateVerdicts: {},
  verifierExclusions: {entries: []},
  assignmentState: {
    status: "INCOMPLETE",
    candidateBatchHash: currentBatchHash,
    provisionalSelections: {},
    unresolved: allocationIds,
    unresolvedDetails,
  },
};
const snapshotPath = "assets/history/_review/s15_parent_assignment_snapshot.v1.json";
const candidatesPath = "assets/history/_review/candidates.json";
const selectionsPath = "assets/history/_review/selections.json";
const snapshot = {
  schemaVersion: 1,
  kind: "s15-parent-assignment-snapshot-v1",
  episode: sourceEpisode,
  stage: "S15",
  currentBatchHash,
  historicalBatchHash: crypto.createHash("sha256").update("fixture-historical-batch").digest("hex"),
  parentManifest: {path: "fixture-parent-manifest.json", sha256: crypto.createHash("sha256").update("fixture-parent-manifest").digest("hex")},
  historicalProvisionalEdges: [],
  parentResidual: {allocationIds, total: allocationIds.length},
  currentCompatibleEdges: [],
  admittedDeltaEdges: [],
};
snapshot.parentAssignmentSha256 = s15ExactCanonicalSha256({
  episode: snapshot.episode,
  historicalBatchHash: snapshot.historicalBatchHash,
  manifestSha256: snapshot.parentManifest.sha256,
  historicalProvisionalEdges: snapshot.historicalProvisionalEdges,
  parentResidual: snapshot.parentResidual,
});
const manifestPath = `assets/history/_review/s15_deficiency_successor.S15R-${sourceEpisode}-fixture-current-batch.json`;

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-source-solver-residual-handoff-"));
  const manifestFile = path.join(root, manifestPath);
  const candidatesFile = path.join(root, candidatesPath);
  const selectionsFile = path.join(root, selectionsPath);
  const snapshotFile = path.join(root, snapshotPath);
  for (const file of [candidatesFile, selectionsFile, snapshotFile]) fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(candidatesFile, `${JSON.stringify(candidateSheet, null, 2)}\n`);
  fs.writeFileSync(selectionsFile, `${JSON.stringify(selections, null, 2)}\n`);
  fs.writeFileSync(snapshotFile, `${JSON.stringify(snapshot, null, 2)}\n`);
  // The source-successor fixture publishes exact current-file and parent-snapshot seals before
  // the supervisor is invoked. No live checkout artifacts or history ledger are required.
  const manifest = {
    schemaVersion: 1,
    kind: "s15-exact-deficiency-successor",
    sourceOnly: true,
    episode: sourceEpisode,
    stage: "S15",
    recoveryId: sourceRecoveryId,
    recoveryToken: sourceRecoveryToken,
    frontierDigest,
    current: {
      episode: sourceEpisode,
      stage: "S15",
      batchHash: currentBatchHash,
      candidatesSha256: sha(candidatesFile),
      selectionsSha256: sha(selectionsFile),
      candidatesPath,
      selectionsPath,
      parentAssignmentSnapshotPath: snapshotPath,
      parentAssignmentSnapshotSha256: sha(snapshotFile),
      parentAssignmentSha256: s15ExactParentAssignmentSha256(selections),
    },
    execution: {
      kind: "s15-source-only-successor-dag-v1",
      newOnlyFrontierStatus: "solver-complete",
      resultingBatchHash: currentBatchHash,
    },
    transmission: {opened: false, providerCalls: 0, networkRequests: 0},
  };
  fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  const manifestSha256 = sha(manifestFile);
  const jobDir = path.join(root, "production", "jobs", "handoff-fixture");
  fs.mkdirSync(jobDir, {recursive: true});
  const job = {
    episode: sourceEpisode,
    jobId: "handoff-fixture",
    inputs: {audio: "input.wav", script: "input.txt"},
    state: {
      status: "claimed",
      terminalRecoveryProgress: {
        sourceDeficiencySuccessorManifestPath: manifestPath,
        sourceDeficiencySuccessorManifestSha256: manifestSha256,
        sourceDeficiencySuccessorCompiledAt: "2026-08-26T20:59:01.473Z",
      },
    },
  };
  fs.writeFileSync(path.join(jobDir, "job.json"), `${JSON.stringify(job, null, 2)}\n`);
  fs.writeFileSync(path.join(jobDir, "input.wav"), "fixture");
  fs.writeFileSync(path.join(jobDir, "input.txt"), "fixture");
  return {root, jobDir, manifestPath, snapshotPath, episode: sourceEpisode, recoveryId: sourceRecoveryId, batchHash: currentBatchHash, job};
}

function cleanup(state) {
  // node:sqlite keeps the isolated read-only connection cached for the process lifetime on
  // Windows.  Best-effort cleanup is sufficient; each fixture remains outside the repository.
  try { fs.rmSync(state.root, {recursive: true, force: true, maxRetries: 3, retryDelay: 25}); } catch {}
}

function invoke(state) {
  const supervisor = controller(state.root);
  const priorDataDir = process.env.WASSUP_DOC_DATA_DIR;
  process.env.WASSUP_DOC_DATA_DIR = path.join(state.root, ".fixture-data");
  try {
    return supervisor.handoffS15SourceSolverCompleteToRestoredResidual({dir: state.jobDir, job: state.job, manifestPath: state.manifestPath});
  } finally {
    if (priorDataDir == null) delete process.env.WASSUP_DOC_DATA_DIR;
    else process.env.WASSUP_DOC_DATA_DIR = priorDataDir;
  }
}

function assertClosed(result, label) {
  assert.equal(result.handled, false, `${label} must fail closed: ${JSON.stringify(result)}`);
  assert.equal(result.providerCalls, 0, `${label} must not call a provider`);
  assert.equal(result.networkRequests, 0, `${label} must not perform network I/O`);
  assert.notEqual(result.transmissionOpened, true, `${label} must not open transmission`);
}

function refreshExpectedManifestSha(state) {
  const jobFile = path.join(state.jobDir, "job.json");
  const job = JSON.parse(fs.readFileSync(jobFile, "utf8"));
  job.state.terminalRecoveryProgress.sourceDeficiencySuccessorManifestSha256 = sha(path.join(state.root, state.manifestPath));
  fs.writeFileSync(jobFile, `${JSON.stringify(job, null, 2)}\n`);
  state.job = job;
}

function controller(root) {
  const supervisor = Object.create(AutopilotSupervisor.prototype);
  supervisor.root = root;
  supervisor.processId = 9901;
  supervisor.timestamp = () => "2026-08-27T00:00:00.000Z";
  supervisor.persist = (dir, job, patch) => {
    job.state = {...(job.state || {}), ...patch, updatedAt: supervisor.timestamp(), heartbeatAt: supervisor.timestamp()};
    fs.writeFileSync(path.join(dir, "job.json"), `${JSON.stringify(job, null, 2)}\n`);
  };
  return supervisor;
}

const state = fixture();
try {
  const supervisor = controller(state.root);
  const first = supervisor.handoffS15SourceSolverCompleteToRestoredResidual({dir: state.jobDir, job: state.job, manifestPath: state.manifestPath});
  assert.equal(first.handled, true, `current-batch handoff must be handled: ${JSON.stringify(first)}`);
  assert.equal(first.status, "s15-source-deficiency-restored-residual-review-pending");
  assert.equal(first.providerCalls, 0);
  assert.equal(first.networkRequests, 0);
  assert.equal(first.transmissionOpened, false);
  // This isolated fixture intentionally has no shared cross-project ledger, so the exact
  // current residual is sixteen units.  A live ledger may provider-free reuse one of
  // these rows (15 units); either way the handoff remains bounded to the current 30 unresolved
  // allocations and never reconstructs the historical ~1,060-unit universe.
  assert.equal(first.counts.units, 16, "the handoff must expose only the bounded current residual, not the historical broad universe");
  assert.equal(first.counts.imageSemantic, 14);
  assert.equal(first.counts.temporalVideoReview, 2);

  const persistedJob = JSON.parse(fs.readFileSync(path.join(state.jobDir, "job.json"), "utf8"));
  const marker = persistedJob.state.terminalRecoveryProgress.sourceDeficiencyResidualHandoff;
  assert.equal(marker.recoveryId, state.recoveryId);
  assert.equal(marker.batchHash, state.batchHash);
  assert.equal(marker.summaryPath, first.summaryPath);
  assert.equal(marker.summarySha256, first.summarySha256);
  assert.equal(marker.broadReplayForbidden, true);
  assert.equal(marker.adaptiveWidening, false);
  const summary = JSON.parse(fs.readFileSync(path.join(state.root, marker.summaryPath), "utf8"));
  assert.equal(summary.kind, "s15-restored-residual-dispatch-summary-v1");
  assert.equal(summary.transmissionOpened, false);
  assert.equal(summary.providerCalls, 0);
  assert.equal(summary.networkRequests, 0);
  assert.equal(summary.units.length, 16);
  assert.ok(summary.units.every(unit => summary.unresolvedAllocationIds.includes(unit.allocationId)), "residual units must remain inside the current unresolved allocation projection");
  assert.ok(summary.units.every(unit => unit.reviewContract === currentReviewContract), "new units must use the current semantic contract, not legacy adapter metadata");

  const restartedJob = JSON.parse(fs.readFileSync(path.join(state.jobDir, "job.json"), "utf8"));
  const second = supervisor.handoffS15SourceSolverCompleteToRestoredResidual({dir: state.jobDir, job: restartedJob, manifestPath: state.manifestPath});
  assert.equal(second.handled, true);
  assert.equal(second.idempotent, true, "restart must reuse the sealed current-batch handoff");
  assert.equal(second.planIdentity, first.planIdentity);
  assert.equal(second.summarySha256, first.summarySha256);
  assert.equal(second.providerCalls, 0);
  assert.equal(second.networkRequests, 0);
  assert.equal(second.transmissionOpened, false);
  const restartedMarker = JSON.parse(fs.readFileSync(path.join(state.jobDir, "job.json"), "utf8")).state.terminalRecoveryProgress.sourceDeficiencyResidualHandoff;
  assert.equal(restartedMarker.summarySha256, marker.summarySha256);
  assert.equal(restartedMarker.recoveryId, marker.recoveryId);
  assert.equal(restartedMarker.batchHash, marker.batchHash);
  assert.equal(fs.existsSync(path.join(state.root, "assets/history/_review/typed_review_gap_recovery.continuation.json")), false, "legacy continuation is never revived by the handoff");
} finally {
  cleanup(state);
}

// A current-contract summary whose bytes drift without the exact completed-continuation race
// evidence must fail closed.  Matching the semantic contract alone is not permission to rebuild
// an arbitrary/tampered projection.
{
  const state = fixture();
  try {
    const supervisor = controller(state.root);
    const first = supervisor.handoffS15SourceSolverCompleteToRestoredResidual({dir: state.jobDir, job: state.job, manifestPath: state.manifestPath});
    assert.equal(first.handled, true);
    const jobFile = path.join(state.jobDir, "job.json");
    const job = JSON.parse(fs.readFileSync(jobFile, "utf8"));
    const marker = job.state.terminalRecoveryProgress.sourceDeficiencyResidualHandoff;
    const summaryFile = path.join(state.root, marker.summaryPath);
    const tampered = JSON.parse(fs.readFileSync(summaryFile, "utf8"));
    tampered.units[0].candidateId = "fixture:tampered-current-contract";
    tampered.counts.units += 1;
    fs.writeFileSync(summaryFile, `${JSON.stringify(tampered, null, 2)}\n`);
    const rejected = supervisor.handoffS15SourceSolverCompleteToRestoredResidual({dir: state.jobDir, job: JSON.parse(fs.readFileSync(jobFile, "utf8")), manifestPath: state.manifestPath});
    assertClosed(rejected, "current-contract summary tamper without completed-race evidence");
    assert.equal(rejected.classification, "residual-handoff-summary-drift");
  } finally {
    cleanup(state);
  }
}

// A persisted handoff may contain a summary created before the current semantic contract was
// adopted. The supervisor must invalidate only that stale projection, rebuild the same exact
// residual without incrementing the anti-loop occurrence, and make the repaired summary
// restart-idempotent. No provider or network work is opened by this metadata-only correction.
{
  const state = fixture();
  try {
    const sourceFile = path.join(state.root, state.manifestPath);
    const source = JSON.parse(fs.readFileSync(sourceFile, "utf8"));
    source.schemaVersion = 2;
    source.status = "source-activated";
    source.current.selectionsSha256 = shaText("stale-selections");
    fs.writeFileSync(sourceFile, `${JSON.stringify(source, null, 2)}\n`);
    const sourceManifestSha256 = sha(sourceFile);
    state.job.state.terminalRecoveryProgress.sourceDeficiencySuccessorManifestSha256 = sourceManifestSha256;
    fs.writeFileSync(path.join(state.jobDir, "job.json"), `${JSON.stringify(state.job, null, 2)}\n`);
    const prepared = prepareS15CurrentBatchContinuation({
      root: state.root,
      sourceManifestPath: state.manifestPath,
      sourceManifestSha256,
      candidatesPath,
      selectionsPath,
      snapshotPath,
      jobId: state.job.jobId,
      now: () => "2026-08-27T00:00:00.000Z",
    });
    assert.equal(prepared.ok, true);
    const supervisor = controller(state.root);
    const first = supervisor.handoffS15SourceSolverCompleteToRestoredResidual({dir: state.jobDir, job: state.job, manifestPath: state.manifestPath});
    assert.equal(first.handled, true);
    const summaryFile = path.join(state.root, first.summaryPath);
    const stale = JSON.parse(fs.readFileSync(summaryFile, "utf8"));
    const staleRows = rows => (Array.isArray(rows) ? rows : []).map(row => ({...row, reviewContract: "media-review-v4"}));
    stale.units = staleRows(stale.units);
    stale.imageSemanticUnits = staleRows(stale.imageSemanticUnits);
    stale.temporalVideoReviewUnits = staleRows(stale.temporalVideoReviewUnits);
    stale.lockedWinners = staleRows(stale.lockedWinners);
    fs.writeFileSync(summaryFile, `${JSON.stringify(stale, null, 2)}\n`);
    const staleSummarySha = sha(summaryFile);
    const staleJobFile = path.join(state.jobDir, "job.json");
    const staleJob = JSON.parse(fs.readFileSync(staleJobFile, "utf8"));
    staleJob.state.terminalRecoveryProgress.sourceDeficiencyResidualHandoff.summarySha256 = sha(summaryFile);
    fs.writeFileSync(staleJobFile, `${JSON.stringify(staleJob, null, 2)}\n`);

    const rebuilt = supervisor.handoffS15SourceSolverCompleteToRestoredResidual({dir: state.jobDir, job: staleJob, manifestPath: state.manifestPath});
    assert.equal(rebuilt.handled, true, `stale summary must be rebuilt: ${JSON.stringify(rebuilt)}`);
    assert.equal(rebuilt.planIdentity, first.planIdentity, "contract-only summary repair preserves the exact plan identity");
    assert.notEqual(rebuilt.summarySha256, staleSummarySha, "stale summary bytes are replaced by the current-contract projection");
    const repairedFile = path.join(state.root, rebuilt.summaryPath);
    assert.notEqual(rebuilt.summaryPath, first.summaryPath, "contract-only projection refresh must preserve the completed summary path");
    assert.equal(fs.existsSync(summaryFile), true, "the prior projection remains immutable history");
    const repaired = JSON.parse(fs.readFileSync(repairedFile, "utf8"));
    assert.ok(repaired.units.every(unit => unit.reviewContract === currentReviewContract), "rebuilt units carry the current semantic contract");
    assert.ok(repaired.imageSemanticUnits.every(unit => unit.reviewContract === currentReviewContract), "rebuilt image projection carries the current semantic contract");
    assert.ok(repaired.temporalVideoReviewUnits.every(unit => unit.reviewContract === currentReviewContract), "rebuilt temporal projection carries the current semantic contract");
    assert.ok(repaired.lockedWinners.every(unit => unit.reviewContract === currentReviewContract), "rebuilt locked projection carries the current semantic contract");
    assert.equal(rebuilt.providerCalls, 0);
    assert.equal(rebuilt.networkRequests, 0);
    assert.equal(rebuilt.transmissionOpened, false);

    const restarted = supervisor.handoffS15SourceSolverCompleteToRestoredResidual({dir: state.jobDir, job: JSON.parse(fs.readFileSync(staleJobFile, "utf8")), manifestPath: state.manifestPath});
    assert.equal(restarted.handled, true);
    assert.equal(restarted.idempotent, true, "repaired current-contract summary is restart-idempotent");
    assert.equal(restarted.summarySha256, rebuilt.summarySha256);
    assert.equal(restarted.providerCalls, 0);
    assert.equal(restarted.networkRequests, 0);
    assert.equal(restarted.transmissionOpened, false);
  } finally {
    cleanup(state);
  }
}

// A continuation may already be completed against the prior projection when the supervisor
// discovers a semantic-contract-only summary drift.  The repaired projection must be written
// beside (never over) the immutable prior summary, and the completed work order must be reused
// idempotently without a second claim, worker call, provider call, or network request.
{
  const state = fixture();
  try {
    const sourceFile = path.join(state.root, state.manifestPath);
    const source = JSON.parse(fs.readFileSync(sourceFile, "utf8"));
    source.schemaVersion = 2;
    source.status = "source-activated";
    source.current.selectionsSha256 = shaText("stale-selections");
    fs.writeFileSync(sourceFile, `${JSON.stringify(source, null, 2)}\n`);
    const sourceManifestSha256 = sha(sourceFile);
    state.job.state.terminalRecoveryProgress.sourceDeficiencySuccessorManifestSha256 = sourceManifestSha256;
    fs.writeFileSync(path.join(state.jobDir, "job.json"), `${JSON.stringify(state.job, null, 2)}\n`);
    const prepared = prepareS15CurrentBatchContinuation({
      root: state.root,
      sourceManifestPath: state.manifestPath,
      sourceManifestSha256,
      candidatesPath,
      selectionsPath,
      snapshotPath,
      jobId: state.job.jobId,
      now: () => "2026-08-27T00:00:00.000Z",
    });
    assert.equal(prepared.ok, true);
    assert.equal(prepared.idempotent, false);
    const supervisor = controller(state.root);
    const initial = supervisor.handoffS15SourceSolverCompleteToRestoredResidual({dir: state.jobDir, job: state.job, manifestPath: state.manifestPath});
    assert.equal(initial.handled, true, `prepared continuation handoff must be handled: ${JSON.stringify(initial)}`);
    assert.equal(initial.continuationManifestPath, prepared.manifestPath);
    const initialJobFile = path.join(state.jobDir, "job.json");
    const initialJob = JSON.parse(fs.readFileSync(initialJobFile, "utf8"));
    const consumed = supervisor.consumeS15CurrentBatchContinuation({dir: state.jobDir, job: initialJob, manifestPath: prepared.manifestPath});
    assert.equal(consumed.handled, true, `prepared continuation must be consumed once: ${JSON.stringify(consumed)}`);
    assert.equal(consumed.idempotent, false);
    assert.equal(consumed.providerCalls, 0);
    assert.equal(consumed.networkRequests, 0);
    assert.equal(consumed.transmissionOpened, false);
    const completedStoreFile = path.join(state.jobDir, "work_orders.json");
    const completedStoreBytes = fs.readFileSync(completedStoreFile);
    const priorSummaryPath = path.join(state.root, initial.summaryPath);
    const priorSummary = JSON.parse(fs.readFileSync(priorSummaryPath, "utf8"));
    const staleRows = rows => (Array.isArray(rows) ? rows : []).map(row => ({...row, reviewContract: "media-review-v4"}));
    for (const key of ["units", "imageSemanticUnits", "temporalVideoReviewUnits", "lockedWinners"]) priorSummary[key] = staleRows(priorSummary[key]);
    fs.writeFileSync(priorSummaryPath, `${JSON.stringify(priorSummary, null, 2)}\n`);
    const staleSummarySha256 = sha(priorSummaryPath);
    const staleJob = JSON.parse(fs.readFileSync(initialJobFile, "utf8"));
    staleJob.state.terminalRecoveryProgress.sourceDeficiencyResidualHandoff.summarySha256 = staleSummarySha256;
    fs.writeFileSync(initialJobFile, `${JSON.stringify(staleJob, null, 2)}\n`);
    const repaired = supervisor.handoffS15SourceSolverCompleteToRestoredResidual({dir: state.jobDir, job: staleJob, manifestPath: state.manifestPath});
    assert.equal(repaired.handled, true, `completed continuation projection repair must be handled: ${JSON.stringify(repaired)}`);
    assert.equal(repaired.planIdentity, initial.planIdentity);
    assert.notEqual(repaired.summaryPath, initial.summaryPath);
    const repairedJob = JSON.parse(fs.readFileSync(initialJobFile, "utf8"));
    const projection = repairedJob.state.terminalRecoveryProgress.sourceDeficiencyResidualHandoff.summaryProjectionRefresh;
    assert.equal(projection.kind, "contract-only-summary-projection-refresh-v1");
    assert.equal(projection.previousSummaryPath, initial.summaryPath);
    assert.equal(projection.previousSummarySha256, staleSummarySha256);
    assert.equal(projection.currentSummaryPath, repaired.summaryPath);
    assert.equal(projection.currentSummarySha256, repaired.summarySha256);
    assert.equal(fs.readFileSync(priorSummaryPath, "utf8").includes("media-review-v4"), true, "prior completed projection bytes remain immutable");
    const resumed = supervisor.consumeS15CurrentBatchContinuation({dir: state.jobDir, job: repairedJob, manifestPath: prepared.manifestPath});
    assert.equal(resumed.handled, true, `completed continuation must accept a contract-only projection refresh: ${JSON.stringify(resumed)}`);
    assert.equal(resumed.idempotent, true);
    assert.equal(resumed.summaryPath, repaired.summaryPath);
    assert.equal(resumed.summarySha256, repaired.summarySha256);
    assert.equal(resumed.providerCalls, 0);
    assert.equal(resumed.networkRequests, 0);
    assert.equal(resumed.transmissionOpened, false);
    const completedStore = JSON.parse(fs.readFileSync(completedStoreFile, "utf8"));
    const orderId = prepared.orderIds[0];
    assert.equal(completedStore.orders[orderId].status, "completed");
    assert.equal(completedStore.orders[orderId].attempts, 1, "projection refresh must not re-claim the completed continuation");
    assert.deepEqual(fs.readFileSync(completedStoreFile), completedStoreBytes, "projection refresh must not mutate the completed work-order result");
    const restartedHandoff = supervisor.handoffS15SourceSolverCompleteToRestoredResidual({dir: state.jobDir, job: JSON.parse(fs.readFileSync(initialJobFile, "utf8")), manifestPath: state.manifestPath});
    assert.equal(restartedHandoff.handled, true);
    assert.equal(restartedHandoff.idempotent, true);
    assert.equal(restartedHandoff.summaryPath, repaired.summaryPath);
    const restarted = supervisor.consumeS15CurrentBatchContinuation({dir: state.jobDir, job: JSON.parse(fs.readFileSync(initialJobFile, "utf8")), manifestPath: prepared.manifestPath});
    assert.equal(restarted.handled, true);
    assert.equal(restarted.idempotent, true);
    assert.equal(restarted.providerCalls, 0);
    assert.equal(restarted.networkRequests, 0);
    assert.equal(restarted.transmissionOpened, false);
    const foreignStore = JSON.parse(fs.readFileSync(completedStoreFile, "utf8"));
    foreignStore.orders[orderId].result.value.recoveryId = `S15R-${sourceEpisode}-foreign-completed-result`;
    fs.writeFileSync(completedStoreFile, `${JSON.stringify(foreignStore, null, 2)}\n`);
    const foreign = supervisor.consumeS15CurrentBatchContinuation({dir: state.jobDir, job: JSON.parse(fs.readFileSync(initialJobFile, "utf8")), manifestPath: prepared.manifestPath});
    assert.equal(foreign.handled, false);
    assert.equal(foreign.classification, "continuation-completed-result-invalid");
    assert.equal(foreign.providerCalls, 0);
    assert.equal(foreign.networkRequests, 0);
    assert.equal(foreign.transmissionOpened, false);
  } finally {
    cleanup(state);
  }
}

// Even after the continuation is completed, a current-contract mutation at the old summary
// path is not the known outer-stale-marker race.  The immutable result hash must therefore reject
// it before any sibling projection is created.
{
  const state = fixture();
  try {
    const sourceFile = path.join(state.root, state.manifestPath);
    const source = JSON.parse(fs.readFileSync(sourceFile, "utf8"));
    source.schemaVersion = 2;
    source.status = "source-activated";
    source.current.selectionsSha256 = shaText("stale-selections");
    fs.writeFileSync(sourceFile, `${JSON.stringify(source, null, 2)}\n`);
    const sourceManifestSha256 = sha(sourceFile);
    state.job.state.terminalRecoveryProgress.sourceDeficiencySuccessorManifestSha256 = sourceManifestSha256;
    fs.writeFileSync(path.join(state.jobDir, "job.json"), `${JSON.stringify(state.job, null, 2)}\n`);
    const prepared = prepareS15CurrentBatchContinuation({
      root: state.root,
      sourceManifestPath: state.manifestPath,
      sourceManifestSha256,
      candidatesPath,
      selectionsPath,
      snapshotPath,
      jobId: state.job.jobId,
      now: () => "2026-08-27T00:00:00.000Z",
    });
    assert.equal(prepared.ok, true);
    const supervisor = controller(state.root);
    const initial = supervisor.handoffS15SourceSolverCompleteToRestoredResidual({dir: state.jobDir, job: state.job, manifestPath: state.manifestPath});
    assert.equal(initial.handled, true);
    const jobFile = path.join(state.jobDir, "job.json");
    const consumed = supervisor.consumeS15CurrentBatchContinuation({dir: state.jobDir, job: JSON.parse(fs.readFileSync(jobFile, "utf8")), manifestPath: prepared.manifestPath});
    assert.equal(consumed.handled, true);
    const summaryFile = path.join(state.root, initial.summaryPath);
    const tampered = JSON.parse(fs.readFileSync(summaryFile, "utf8"));
    tampered.units[0].candidateId = "fixture:post-completion-tamper";
    tampered.counts.units += 1;
    fs.writeFileSync(summaryFile, `${JSON.stringify(tampered, null, 2)}\n`);
    const rejected = supervisor.handoffS15SourceSolverCompleteToRestoredResidual({dir: state.jobDir, job: JSON.parse(fs.readFileSync(jobFile, "utf8")), manifestPath: state.manifestPath});
    assertClosed(rejected, "post-completion current-contract summary tamper");
    assert.equal(rejected.classification, "residual-handoff-summary-drift");
  } finally {
    cleanup(state);
  }
}

// If an outer supervisor failure restores a stale marker after a valid projection write, the
// next pass must recover the orphaned closed projection without trusting or mutating the
// completed continuation result.
{
  const state = fixture();
  try {
    const sourceFile = path.join(state.root, state.manifestPath);
    const source = JSON.parse(fs.readFileSync(sourceFile, "utf8"));
    source.schemaVersion = 2;
    source.status = "source-activated";
    source.current.selectionsSha256 = shaText("stale-selections");
    fs.writeFileSync(sourceFile, `${JSON.stringify(source, null, 2)}\n`);
    const sourceManifestSha256 = sha(sourceFile);
    state.job.state.terminalRecoveryProgress.sourceDeficiencySuccessorManifestSha256 = sourceManifestSha256;
    fs.writeFileSync(path.join(state.jobDir, "job.json"), `${JSON.stringify(state.job, null, 2)}\n`);
    const prepared = prepareS15CurrentBatchContinuation({
      root: state.root,
      sourceManifestPath: state.manifestPath,
      sourceManifestSha256,
      candidatesPath,
      selectionsPath,
      snapshotPath,
      jobId: state.job.jobId,
      now: () => "2026-08-27T00:00:00.000Z",
    });
    assert.equal(prepared.ok, true);
    const supervisor = controller(state.root);
    const initial = supervisor.handoffS15SourceSolverCompleteToRestoredResidual({dir: state.jobDir, job: state.job, manifestPath: state.manifestPath});
    assert.equal(initial.handled, true);
    const initialJobFile = path.join(state.jobDir, "job.json");
    const consumed = supervisor.consumeS15CurrentBatchContinuation({dir: state.jobDir, job: JSON.parse(fs.readFileSync(initialJobFile, "utf8")), manifestPath: prepared.manifestPath});
    assert.equal(consumed.handled, true);
    const completedStoreFile = path.join(state.jobDir, "work_orders.json");
    const orderId = JSON.parse(fs.readFileSync(initialJobFile, "utf8")).state.terminalRecoveryProgress.sourceDeficiencyResidualHandoff.continuationOrderId;
    const completedResult = JSON.parse(fs.readFileSync(completedStoreFile, "utf8")).orders[orderId].result.value;
    const orphanSummaryPath = path.join(state.root, initial.summaryPath);
    fs.appendFileSync(orphanSummaryPath, "\n");
    const orphanObservedSha256 = sha(orphanSummaryPath);
    const orphanJob = JSON.parse(fs.readFileSync(initialJobFile, "utf8"));
    const orphanMarker = orphanJob.state.terminalRecoveryProgress.sourceDeficiencyResidualHandoff;
    orphanMarker.summaryPath = initial.summaryPath;
    orphanMarker.summarySha256 = completedResult.summarySha256;
    delete orphanMarker.summaryProjectionRefresh;
    const repaired = supervisor.handoffS15SourceSolverCompleteToRestoredResidual({dir: state.jobDir, job: orphanJob, manifestPath: state.manifestPath});
    assert.equal(repaired.handled, true, `orphaned projection recovery must be handled: ${JSON.stringify(repaired)}`);
    const repairedJob = JSON.parse(fs.readFileSync(initialJobFile, "utf8"));
    const projection = repairedJob.state.terminalRecoveryProgress.sourceDeficiencyResidualHandoff.summaryProjectionRefresh;
    assert.equal(projection.kind, "contract-only-summary-projection-refresh-v1");
    assert.equal(projection.previousSummaryBytesAvailable, false);
    assert.equal(projection.previousSummaryPath, initial.summaryPath);
    assert.equal(projection.observedSummarySha256, orphanObservedSha256);
    assert.equal(projection.completedResultSummarySha256, completedResult.summarySha256);
    const resumed = supervisor.consumeS15CurrentBatchContinuation({dir: state.jobDir, job: repairedJob, manifestPath: prepared.manifestPath});
    assert.equal(resumed.handled, true, `orphaned completed continuation must be reusable: ${JSON.stringify(resumed)}`);
    assert.equal(resumed.idempotent, true);
    assert.equal(resumed.providerCalls, 0);
    assert.equal(resumed.networkRequests, 0);
    assert.equal(resumed.transmissionOpened, false);
    const completed = JSON.parse(fs.readFileSync(completedStoreFile, "utf8")).orders[orderId];
    assert.equal(completed.attempts, 1);
    assert.equal(completed.status, "completed");
  } finally {
    cleanup(state);
  }
}

// A stale current-batch child projection (15 units) must not block the source-successor
// handoff when the live exclusion-projected state is narrower (12 units).  The predecessor
// continuation is accepted only through its immutable source binding; the handoff creates a
// fresh child identity, rebuilds from current bytes, preserves the old projection, and remains
// provider/network-free across restart.
{
  const state = fixture();
  try {
    const currentSelections = JSON.parse(JSON.stringify(selections));
    currentSelections.assignmentState.unresolved = [...imageAllocations.slice(0, 10), ...temporalAllocations];
    currentSelections.assignmentState.unresolvedDetails = Object.fromEntries(
      currentSelections.assignmentState.unresolved.map(name => [name, {reason: "review_not_completed", detail: "current 12-unit projection"}]),
    );
    const selectionsFile = path.join(state.root, selectionsPath);
    fs.writeFileSync(selectionsFile, `${JSON.stringify(currentSelections, null, 2)}\n`);
    const sourceFile = path.join(state.root, state.manifestPath);
    const source = JSON.parse(fs.readFileSync(sourceFile, "utf8"));
    source.schemaVersion = 2;
    source.status = "source-activated";
    source.current.selectionsSha256 = sha(selectionsFile);
    source.current.parentAssignmentSha256 = s15ExactParentAssignmentSha256(currentSelections);
    fs.writeFileSync(sourceFile, `${JSON.stringify(source, null, 2)}\n`);
    const sourceSha256 = sha(sourceFile);
    state.job.state.terminalRecoveryProgress = {
      sourceDeficiencySuccessorManifestPath: state.manifestPath,
      sourceDeficiencySuccessorManifestSha256: sourceSha256,
    };
    const jobFile = path.join(state.jobDir, "job.json");
    fs.writeFileSync(jobFile, `${JSON.stringify(state.job, null, 2)}\n`);

    const oldContinuationPath = "assets/history/_review/s15_current_batch_continuation.old-15-unit-projection.json";
    const oldContinuation = prepareS15CurrentBatchContinuation({
      root: state.root,
      sourceManifestPath: state.manifestPath,
      sourceManifestSha256: sourceSha256,
      candidatesPath,
      selectionsPath,
      snapshotPath,
      outputPath: oldContinuationPath,
    });
    const oldContinuationDoc = JSON.parse(fs.readFileSync(path.join(state.root, oldContinuationPath), "utf8"));
    const oldSelectionSeal = shaText("old-15-unit-selection-projection");
    oldContinuationDoc.current.selectionsSha256 = oldSelectionSeal;
    fs.writeFileSync(path.join(state.root, oldContinuationPath), `${JSON.stringify(oldContinuationDoc, null, 2)}\n`);
    const oldContinuationSha256 = sha(path.join(state.root, oldContinuationPath));
    const oldSummaryPath = "build/runtime/maintenance/s15_restored_residual_dispatch_summary.old-15-unit-projection.json";
    const oldSummary = {
      schemaVersion: 1,
      kind: "s15-restored-residual-dispatch-summary-v1",
      status: "read-only-plan",
      episode: state.episode,
      stage: "S15",
      batchHash: state.batchHash,
      planIdentity: "old-15-unit-plan",
      units: Array.from({length: 15}, (_, index) => ({allocationId: allocationIds[index % allocationIds.length], candidateId: `old:candidate:${index}`})),
      counts: {units: 15, imageSemantic: 13, temporalVideoReview: 2, lockedWinners: 0},
      transmissionOpened: false,
      providerCalls: 0,
      networkRequests: 0,
      adaptiveWidening: false,
      broadReplayForbidden: true,
    };
    const oldSummaryFile = path.join(state.root, oldSummaryPath);
    fs.mkdirSync(path.dirname(oldSummaryFile), {recursive: true});
    fs.writeFileSync(oldSummaryFile, `${JSON.stringify(oldSummary, null, 2)}\n`);
    const oldSummaryBytes = fs.readFileSync(oldSummaryFile);
    const oldContinuationBytes = fs.readFileSync(path.join(state.root, oldContinuationPath));
    const oldSourceBytes = fs.readFileSync(sourceFile);
    state.job.state.terminalRecoveryProgress.sourceDeficiencyResidualHandoff = {
      kind: "s15-source-deficiency-restored-residual-handoff-v1",
      recoveryId: oldContinuation.manifest.recoveryId,
      recoveryToken: oldContinuation.manifest.recoveryToken,
      frontierDigest: oldContinuation.manifest.frontierDigest,
      batchHash: state.batchHash,
      snapshotPath,
      snapshotSha256: sha(path.join(state.root, snapshotPath)),
      candidatesPath,
      candidatesSha256: sha(path.join(state.root, candidatesPath)),
      selectionsPath,
      selectionsSha256: oldSelectionSeal,
      summaryPath: oldSummaryPath,
      summarySha256: sha(oldSummaryFile),
      continuationManifestPath: oldContinuationPath,
      continuationManifestSha256: oldContinuationSha256,
      planIdentity: oldSummary.planIdentity,
      status: "s15-source-deficiency-restored-residual-review-pending",
      counts: oldSummary.counts,
      transmissionOpened: false,
      providerCalls: 0,
      networkRequests: 0,
      broadReplayForbidden: true,
      adaptiveWidening: false,
    };
    fs.writeFileSync(jobFile, `${JSON.stringify(state.job, null, 2)}\n`);

    const supervisor = controller(state.root);
    const rebuilt = supervisor.handoffS15SourceSolverCompleteToRestoredResidual({
      dir: state.jobDir,
      job: state.job,
      manifestPath: state.manifestPath,
    });
    assert.equal(rebuilt.handled, true, `stale 15-unit child projection must be superseded: ${JSON.stringify(rebuilt)}`);
    assert.equal(rebuilt.counts.units, 12);
    assert.equal(rebuilt.counts.imageSemantic, 10);
    assert.equal(rebuilt.counts.temporalVideoReview, 2);
    assert.notEqual(rebuilt.summaryPath, oldSummaryPath);
    assert.equal(rebuilt.providerCalls, 0);
    assert.equal(rebuilt.networkRequests, 0);
    assert.equal(rebuilt.transmissionOpened, false);
    assert.deepEqual(fs.readFileSync(oldSummaryFile), oldSummaryBytes, "old 15-unit projection must remain immutable history");
    assert.deepEqual(fs.readFileSync(path.join(state.root, oldContinuationPath)), oldContinuationBytes, "old child continuation must remain immutable history");
    assert.deepEqual(fs.readFileSync(sourceFile), oldSourceBytes, "source-successor bytes must remain immutable");
    const rebuiltSummary = JSON.parse(fs.readFileSync(path.join(state.root, rebuilt.summaryPath), "utf8"));
    assert.equal(rebuiltSummary.units.length, 12);
    assert.equal(rebuiltSummary.imageSemanticUnits.length, 10);
    assert.equal(rebuiltSummary.temporalVideoReviewUnits.length, 2);

    const restarted = supervisor.handoffS15SourceSolverCompleteToRestoredResidual({
      dir: state.jobDir,
      job: JSON.parse(fs.readFileSync(jobFile, "utf8")),
      manifestPath: state.manifestPath,
    });
    assert.equal(restarted.handled, true);
    assert.equal(restarted.idempotent, true, "rebuilt 12-unit projection must be restart-idempotent");
    assert.equal(restarted.summaryPath, rebuilt.summaryPath);
    assert.equal(restarted.summarySha256, rebuilt.summarySha256);
    assert.equal(restarted.providerCalls, 0);
    assert.equal(restarted.networkRequests, 0);
    assert.equal(restarted.transmissionOpened, false);
  } finally {
    cleanup(state);
  }
}

{
  const state = fixture();
  try {
    fs.appendFileSync(path.join(state.root, "assets/history/_review/candidates.json"), "\n");
    assertClosed(invoke(state), "tampered candidates");
  } finally { cleanup(state); }
}

{
  const state = fixture();
  try {
    fs.appendFileSync(path.join(state.root, "assets/history/_review/selections.json"), "\n");
    assertClosed(invoke(state), "tampered selections");
  } finally { cleanup(state); }
}

{
  const state = fixture();
  try {
    const manifestFile = path.join(state.root, state.manifestPath);
    const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
    manifest.current.parentAssignmentSha256 = "0".repeat(64);
    fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
    refreshExpectedManifestSha(state);
    assertClosed(invoke(state), "tampered parent snapshot metadata");
  } finally { cleanup(state); }
}

{
  const state = fixture();
  try {
    const snapshotFile = path.join(state.root, state.snapshotPath);
    const snapshot = JSON.parse(fs.readFileSync(snapshotFile, "utf8"));
    snapshot.parentResidual.total += 1;
    fs.writeFileSync(snapshotFile, `${JSON.stringify(snapshot, null, 2)}\n`);
    assertClosed(invoke(state), "tampered parent snapshot bytes");
  } finally { cleanup(state); }
}

console.log("test_s15_source_solver_residual_handoff: PASS (bounded current-batch residual handoff, image/temporal partition, zero egress, restart-idempotent, no legacy replay)");
