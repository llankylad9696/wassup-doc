#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {computeBatchHash} from "./lib/batch_hash.mjs";
import {s15ExactCanonicalSha256, s15ExactParentAssignmentSha256} from "./lib/s15_exact_assignment_merge.mjs";
import {prepareS15CurrentBatchContinuation, S15_CURRENT_BATCH_CONTINUATION_KIND} from "./lib/s15_current_batch_continuation.mjs";
import {loadWorkOrderStore} from "./lib/work_orders.mjs";
import {AutopilotSupervisor} from "./lib/autopilot_supervisor.mjs";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const fileSha = file => sha(fs.readFileSync(file));
const write = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));

const episode = `EP${String(2).padStart(3, "0")}`;
const candidatesPath = "assets/history/_review/candidates.json";
const selectionsPath = "assets/history/_review/selections.json";
const snapshotPath = "assets/history/_review/s15_parent_assignment_snapshot.v1.json";
const sourcePath = `assets/history/_review/s15_deficiency_successor.S15R-${episode}-old.json`;
const outputPath = "assets/history/_review/s15_current_batch_continuation.fixture.json";

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-current-batch-continuation-"));
  const candidates = {
    schemaVersion: 2,
    episode,
    producerAgent: "fixture",
    producerRunId: "fixture-run",
    plan: {kind: "fixture-plan"},
    planSha256: sha("fixture-plan"),
    items: {
      fixture_shot: {
        beatId: "fixture-beat",
        allocationId: "fixture_shot",
        rung: "fixture",
        tier: "open-media-api",
        lane: "fixture",
        productionClass: "visual",
        sourcingProfile: "fixture",
        evidenceIntent: "fixture",
        timelineStartSec: 0,
        timelineEndSec: 1,
        fallbackLadder: [],
        excludedTierRationales: [],
        outcome: "candidate",
        fallbackTerminal: null,
        intendedUse: "fixture",
        narrativeContext: "fixture",
        visualIntent: "fixture",
        mustShow: ["fixture"],
        mustAvoid: [],
        mediaType: "image",
        searchPasses: 1,
        queries: ["fixture"],
        expectedProviders: ["fixture"],
        providersAttempted: ["fixture"],
        unavailableProviders: [],
        candidates: [{id: "fixture:candidate", provider: "fixture", providerId: "fixture", mediaType: "image", title: "fixture", previewUrl: "assets/fixture-artifact.bin", localPreview: "assets/fixture-artifact.bin", downloadUrl: "https://example.invalid/fixture", recordUrl: "https://example.invalid/fixture", creator: "fixture", rawRights: "cc0", license: "cc0", rightsStatus: "verified", downloadLocation: "fixture", reviewEvidence: {artifactSha256: sha("fixture-artifact")}}],
      },
    },
  };
  candidates.batchHash = computeBatchHash(candidates);
  const selections = {
    schemaVersion: 2,
    episode,
    batchHash: candidates.batchHash,
    reviewContractSha256: "media-review-v4",
    verifierExclusions: {entries: []},
    candidateVerdicts: {},
    assignmentState: {
      status: "INCOMPLETE",
      candidateBatchHash: candidates.batchHash,
      provisionalSelections: {},
      unresolved: ["fixture_shot"],
      unresolvedDetails: {fixture_shot: {reason: "review_not_completed"}},
    },
  };
  const snapshot = {
    schemaVersion: 1,
    kind: "s15-parent-assignment-snapshot-v1",
    episode,
    stage: "S15",
    currentBatchHash: candidates.batchHash,
    historicalBatchHash: sha("historical"),
    parentManifest: {path: "fixture-parent.json", sha256: sha("parent")},
    historicalProvisionalEdges: [],
    parentResidual: {allocationIds: ["fixture_shot"], total: 1},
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
  const candidatesFile = write(root, candidatesPath, candidates);
  const selectionsFile = write(root, selectionsPath, selections);
  const snapshotFile = write(root, snapshotPath, snapshot);
  const artifactFile = path.join(root, "assets/fixture-artifact.bin");
  fs.mkdirSync(path.dirname(artifactFile), {recursive: true});
  fs.writeFileSync(artifactFile, "fixture-artifact");
  const source = {
    schemaVersion: 2,
    kind: "s15-exact-deficiency-successor",
    status: "source-activated",
    sourceOnly: true,
    episode,
    stage: "S15",
    recoveryId: `S15R-${episode}-old-generation`,
    recoveryToken: "old-source-token",
    frontierDigest: sha("old-frontier"),
    current: {
      episode,
      stage: "S15",
      batchHash: candidates.batchHash,
      candidatesSha256: fileSha(candidatesFile),
      selectionsSha256: sha("stale-selections"),
      candidatesPath,
      selectionsPath,
    },
    execution: {newOnlyFrontierStatus: "solver-complete", resultingBatchHash: candidates.batchHash},
    transmission: {opened: false, providerCalls: 0, networkRequests: 0},
  };
  const sourceFile = write(root, sourcePath, source);
  return {root, sourceFile, candidatesFile, selectionsFile, snapshotFile, artifactFile, source, candidates, selections, snapshot};
}

const state = fixture();
const oldSourceBytes = fs.readFileSync(state.sourceFile);
const first = prepareS15CurrentBatchContinuation({
  root: state.root,
  sourceManifestPath: sourcePath,
  sourceManifestSha256: fileSha(state.sourceFile),
  candidatesPath,
  selectionsPath,
  snapshotPath,
  outputPath,
  jobId: "fixture-job",
  now: () => "2026-08-27T00:00:00.000Z",
});
assert.equal(first.ok, true);
assert.equal(first.status, "fresh-current-batch-continuation-ready");
assert.equal(first.idempotent, false);
assert.equal(first.providerCalls, 0);
assert.equal(first.networkRequests, 0);
assert.equal(first.transmissionOpened, false);
assert.equal(first.manifest.kind, S15_CURRENT_BATCH_CONTINUATION_KIND);
assert.equal(first.manifest.current.selectionsSha256, fileSha(state.selectionsFile));
assert.equal(first.manifest.current.parentAssignmentSha256, s15ExactParentAssignmentSha256(state.selections));
assert.equal(first.manifest.current.parentAssignmentSnapshotPath, snapshotPath);
assert.equal(first.manifest.current.parentAssignmentSnapshotSha256, fileSha(state.snapshotFile));
assert.equal(first.manifest.current.parentAssignmentSnapshotParentAssignmentSha256, state.snapshot.parentAssignmentSha256);
assert.notEqual(first.manifest.recoveryId, state.source.recoveryId);
assert.notEqual(first.manifest.recoveryToken, state.source.recoveryToken);
assert.equal(first.manifest.scope.broadReplayForbidden, true);
assert.equal(first.manifest.scope.adaptiveWidening, false);
assert.deepEqual(fs.readFileSync(state.sourceFile), oldSourceBytes, "old source generation must remain immutable");
const store = loadWorkOrderStore({root: state.root, episode, jobId: "fixture-job"});
assert.equal(first.orderIds.length, 1);
assert.equal(Object.keys(store.orders).length, 1);
const order = store.orders[first.orderIds[0]];
assert.equal(order.type, "RECONCILE_S15_CURRENT_BATCH_CONTINUATION");
assert.equal(order.status, "ready");
assert.equal(order.inputs.parentAssignmentSha256, first.manifest.current.parentAssignmentSha256);
assert.equal(order.inputs.exactCurrentBatch, true);
assert.equal(order.inputs.networkAllowed, false);

const second = prepareS15CurrentBatchContinuation({
  root: state.root,
  sourceManifestPath: sourcePath,
  sourceManifestSha256: fileSha(state.sourceFile),
  candidatesPath,
  selectionsPath,
  snapshotPath,
  outputPath,
  jobId: "fixture-job",
  now: () => "2026-08-27T00:00:00.000Z",
});
assert.equal(second.idempotent, true);
assert.equal(second.manifestSha256, first.manifestSha256);
assert.equal(second.manifest.recoveryId, first.manifest.recoveryId);
assert.deepEqual(second.manifest.current, first.manifest.current);
assert.equal(loadWorkOrderStore({root: state.root, episode, jobId: "fixture-job"}).orders[first.orderIds[0]].status, "ready");
assert.deepEqual(fs.readFileSync(state.sourceFile), oldSourceBytes);

// The production selections checkpoint predates the top-level episode field.  It
// remains safe to continue only when every declared nested episode (if any) and
// both current-batch bindings agree with the source manifest/candidate batch.
const missingSelectionEpisode = fixture();
delete missingSelectionEpisode.selections.episode;
write(missingSelectionEpisode.root, selectionsPath, missingSelectionEpisode.selections);
const missingEpisodeContinuation = prepareS15CurrentBatchContinuation({
  root: missingSelectionEpisode.root,
  sourceManifestPath: sourcePath,
  sourceManifestSha256: fileSha(missingSelectionEpisode.sourceFile),
  candidatesPath,
  selectionsPath,
  snapshotPath,
  outputPath: "assets/history/_review/s15_current_batch_continuation.missing-episode.fixture.json",
});
assert.equal(missingEpisodeContinuation.ok, true);
assert.equal(missingEpisodeContinuation.providerCalls, 0);
assert.equal(missingEpisodeContinuation.networkRequests, 0);

const missingTopLevelBatchBinding = fixture();
delete missingTopLevelBatchBinding.selections.batchHash;
write(missingTopLevelBatchBinding.root, selectionsPath, missingTopLevelBatchBinding.selections);
assert.throws(() => prepareS15CurrentBatchContinuation({
  root: missingTopLevelBatchBinding.root,
  sourceManifestPath: sourcePath,
  sourceManifestSha256: fileSha(missingTopLevelBatchBinding.sourceFile),
  candidatesPath,
  selectionsPath,
  snapshotPath,
  outputPath: "assets/history/_review/s15_current_batch_continuation.missing-top-level-batch.fixture.json",
}), /current selections are foreign to the candidate batch/);

const missingAssignmentBatchBinding = fixture();
delete missingAssignmentBatchBinding.selections.assignmentState.candidateBatchHash;
write(missingAssignmentBatchBinding.root, selectionsPath, missingAssignmentBatchBinding.selections);
assert.throws(() => prepareS15CurrentBatchContinuation({
  root: missingAssignmentBatchBinding.root,
  sourceManifestPath: sourcePath,
  sourceManifestSha256: fileSha(missingAssignmentBatchBinding.sourceFile),
  candidatesPath,
  selectionsPath,
  snapshotPath,
  outputPath: "assets/history/_review/s15_current_batch_continuation.missing-assignment-batch.fixture.json",
}), /current selections are foreign to the candidate batch/);

const foreignSelectionEpisode = fixture();
foreignSelectionEpisode.selections.assignmentState.episode = "EP" + String(999).padStart(3, "0");
write(foreignSelectionEpisode.root, selectionsPath, foreignSelectionEpisode.selections);
assert.throws(() => prepareS15CurrentBatchContinuation({
  root: foreignSelectionEpisode.root,
  sourceManifestPath: sourcePath,
  sourceManifestSha256: fileSha(foreignSelectionEpisode.sourceFile),
  candidatesPath,
  selectionsPath,
  snapshotPath,
  outputPath: "assets/history/_review/s15_current_batch_continuation.foreign-episode.fixture.json",
}), /current selections are foreign to the completed source episode/);

// The canonical supervisor takes the same path when the completed source generation's
// selection bytes are stale: it creates/reuses the fresh continuation before planning,
// without opening transmission or mutating the old source receipt.
const jobDir = path.join(state.root, "production", "jobs", "supervisor-fixture");
fs.mkdirSync(jobDir, {recursive: true});
const supervisorJob = {
  episode,
  jobId: "supervisor-fixture",
  state: {terminalRecoveryProgress: {sourceDeficiencySuccessorManifestPath: sourcePath, sourceDeficiencySuccessorManifestSha256: fileSha(state.sourceFile)}},
};
fs.writeFileSync(path.join(jobDir, "job.json"), `${JSON.stringify(supervisorJob, null, 2)}\n`);
const supervisor = Object.create(AutopilotSupervisor.prototype);
supervisor.root = state.root;
supervisor.processId = 9911;
supervisor.timestamp = () => "2026-08-27T00:00:00.000Z";
supervisor.persist = (_dir, job, patch) => {
  job.state = {...(job.state || {}), ...patch};
  fs.writeFileSync(path.join(jobDir, "job.json"), `${JSON.stringify(job, null, 2)}\n`);
};
const priorDataDir = process.env.WASSUP_DOC_DATA_DIR;
process.env.WASSUP_DOC_DATA_DIR = path.join(state.root, ".fixture-data");
let handoff;
try {
  handoff = supervisor.handoffS15SourceSolverCompleteToRestoredResidual({dir: jobDir, job: supervisorJob, manifestPath: sourcePath});
} finally {
  if (priorDataDir == null) delete process.env.WASSUP_DOC_DATA_DIR;
  else process.env.WASSUP_DOC_DATA_DIR = priorDataDir;
}
assert.equal(handoff.handled, true, `supervisor stale-selection handoff must create the fresh continuation: ${JSON.stringify(handoff)}`);
assert.equal(handoff.providerCalls, 0);
assert.equal(handoff.networkRequests, 0);
assert.equal(handoff.transmissionOpened, false);
assert.notEqual(handoff.manifestPath, sourcePath);
assert.ok(fs.existsSync(path.join(state.root, handoff.manifestPath)));
assert.deepEqual(fs.readFileSync(state.sourceFile), oldSourceBytes, "supervisor handoff must not rewrite the old source generation");
assert.ok(handoff.continuationManifestPath, "stale source selections must produce a fresh continuation binding");
// A handoff marker written by the pre-consumer supervisor may retain the exact
// current-batch hashes but omit the continuation pointer.  The immutable
// continuation manifest/order are still authoritative and must be rediscovered
// without creating a new generation or opening transmission.
const legacyJobFile = path.join(jobDir, "job.json");
const legacyJob = read(legacyJobFile);
delete legacyJob.state.terminalRecoveryProgress.sourceDeficiencyResidualHandoff.continuationManifestPath;
delete legacyJob.state.terminalRecoveryProgress.sourceDeficiencyResidualHandoff.continuationManifestSha256;
fs.writeFileSync(legacyJobFile, `${JSON.stringify(legacyJob, null, 2)}\n`);
const legacyHandoff = supervisor.handoffS15SourceSolverCompleteToRestoredResidual({
  dir: jobDir,
  job: legacyJob,
  manifestPath: sourcePath,
});
assert.equal(legacyHandoff.handled, true, `legacy handoff marker must recover the exact continuation pointer: ${JSON.stringify(legacyHandoff)}`);
assert.equal(legacyHandoff.idempotent, true);
assert.equal(legacyHandoff.continuationManifestPath, handoff.continuationManifestPath);
assert.equal(legacyHandoff.continuationManifestSha256, handoff.continuationManifestSha256);
const consumed = supervisor.consumeS15CurrentBatchContinuation({
  dir: jobDir,
  job: read(path.join(jobDir, "job.json")),
  manifestPath: legacyHandoff.continuationManifestPath,
});
assert.equal(consumed.handled, true, `fresh continuation work order must be consumed: ${JSON.stringify(consumed)}`);
assert.equal(consumed.status, handoff.status);
assert.equal(consumed.continuationStatus, "consumed");
assert.equal(consumed.idempotent, false);
assert.equal(consumed.providerCalls, 0);
assert.equal(consumed.networkRequests, 0);
assert.equal(consumed.transmissionOpened, false);
const consumedMarker = read(legacyJobFile).state.terminalRecoveryProgress.sourceDeficiencyResidualHandoff;
assert.equal(consumedMarker.continuationManifestPath, handoff.continuationManifestPath);
assert.equal(consumedMarker.continuationManifestSha256, handoff.continuationManifestSha256);
const consumedManifest = read(path.join(state.root, handoff.continuationManifestPath));
assert.equal(loadWorkOrderStore({root: state.root, episode, jobId: "supervisor-fixture"}).orders[consumedManifest.workOrders.ids[0]].status, "completed");
const restartedConsumed = supervisor.consumeS15CurrentBatchContinuation({
  dir: jobDir,
  job: read(path.join(jobDir, "job.json")),
  manifestPath: legacyHandoff.continuationManifestPath,
});
assert.equal(restartedConsumed.handled, true);
assert.equal(restartedConsumed.idempotent, true, "restart must not repeat continuation work");
assert.equal(restartedConsumed.orderId, consumed.orderId);
assert.equal(restartedConsumed.summarySha256, consumed.summarySha256);
assert.equal(restartedConsumed.providerCalls, 0);
assert.equal(restartedConsumed.networkRequests, 0);
assert.equal(restartedConsumed.transmissionOpened, false);
const restartedSupervisorJob = read(path.join(jobDir, "job.json"));
const priorDataDir2 = process.env.WASSUP_DOC_DATA_DIR;
process.env.WASSUP_DOC_DATA_DIR = path.join(state.root, ".fixture-data");
let restartedHandoff;
try {
  restartedHandoff = supervisor.handoffS15SourceSolverCompleteToRestoredResidual({dir: jobDir, job: restartedSupervisorJob, manifestPath: sourcePath});
} finally {
  if (priorDataDir2 == null) delete process.env.WASSUP_DOC_DATA_DIR;
  else process.env.WASSUP_DOC_DATA_DIR = priorDataDir2;
}
assert.equal(restartedHandoff.handled, true);
assert.equal(restartedHandoff.idempotent, true);
assert.equal(restartedHandoff.summarySha256, handoff.summarySha256);
assert.equal(restartedHandoff.providerCalls, 0);
assert.equal(restartedHandoff.networkRequests, 0);

assert.equal(read(path.join(jobDir, "work_orders.json")).orders[consumed.orderId].result.value.orderId, consumed.orderId);

// A completed continuation is still an exact identity boundary.  Mutating any
// sealed result identity must fail closed on restart, without claiming or calling
// a provider.  The work-order immutable hash intentionally excludes the result
// payload, so these checks exercise the completed-order path itself.
const completedStoreFile = path.join(jobDir, "work_orders.json");
const completedStoreBytes = fs.readFileSync(completedStoreFile);
const completedIdentityCases = [
  ["recoveryId", `S15R-${episode}-foreign-generation`],
  ["recoveryToken", "foreign-continuation-token"],
  ["frontierDigest", sha("foreign-frontier")],
  ["batchHash", sha("foreign-batch")],
  ["exactCurrentBatch", false],
  ["planIdentity", sha("foreign-plan")],
  ["orderId", `WO-${episode}-S15-FOREIGN`],
  ["continuationManifestPath", "assets/history/_review/foreign-continuation.json"],
  ["summaryPath", "build/runtime/maintenance/foreign-summary.json"],
];
for (const [field, value] of completedIdentityCases) {
  const mutatedStore = read(completedStoreFile);
  mutatedStore.orders[consumed.orderId].result.value[field] = value;
  fs.writeFileSync(completedStoreFile, `${JSON.stringify(mutatedStore, null, 2)}\n`);
  const invalid = supervisor.consumeS15CurrentBatchContinuation({
    dir: jobDir,
    job: read(path.join(jobDir, "job.json")),
    manifestPath: handoff.continuationManifestPath,
  });
  assert.equal(invalid.handled, false, `completed ${field} drift must fail closed`);
  assert.equal(invalid.classification, "continuation-completed-result-invalid", `completed ${field} must be typed`);
  assert.equal(invalid.providerCalls, 0);
  assert.equal(invalid.networkRequests, 0);
  assert.equal(invalid.transmissionOpened, false);
  fs.writeFileSync(completedStoreFile, completedStoreBytes);
}

// The immutable source successor must independently agree with the fresh
// continuation's current candidate batch.  Update the sealed source/manifest
// hashes only to reach this consumer boundary; the changed source identity must
// still be rejected before work-order inspection or any external execution.
const continuationFile = path.join(state.root, handoff.continuationManifestPath);
const sourceBaselineBytes = fs.readFileSync(state.sourceFile);
const continuationBaselineBytes = fs.readFileSync(continuationFile);
const jobFile = path.join(jobDir, "job.json");
const jobBaselineBytes = fs.readFileSync(jobFile);
function sourceIdentityTamper(mutator) {
  const mutatedSource = read(state.sourceFile);
  mutator(mutatedSource);
  fs.writeFileSync(state.sourceFile, `${JSON.stringify(mutatedSource, null, 2)}\n`);
  const mutatedContinuation = read(continuationFile);
  mutatedContinuation.source.manifestSha256 = fileSha(state.sourceFile);
  fs.writeFileSync(continuationFile, `${JSON.stringify(mutatedContinuation, null, 2)}\n`);
  const mutatedJob = read(jobFile);
  mutatedJob.state.terminalRecoveryProgress.sourceDeficiencyResidualHandoff.continuationManifestSha256 = fileSha(continuationFile);
  fs.writeFileSync(jobFile, `${JSON.stringify(mutatedJob, null, 2)}\n`);
  const invalid = supervisor.consumeS15CurrentBatchContinuation({dir: jobDir, job: read(jobFile), manifestPath: handoff.continuationManifestPath});
  fs.writeFileSync(state.sourceFile, sourceBaselineBytes);
  fs.writeFileSync(continuationFile, continuationBaselineBytes);
  fs.writeFileSync(jobFile, jobBaselineBytes);
  return invalid;
}
const sourceCurrentBatchInvalid = sourceIdentityTamper(sourceDoc => { sourceDoc.current.batchHash = sha("foreign-source-current-batch"); });
assert.equal(sourceCurrentBatchInvalid.handled, false);
assert.equal(sourceCurrentBatchInvalid.classification, "source-successor-current-batch-mismatch");
assert.equal(sourceCurrentBatchInvalid.providerCalls, 0);
assert.equal(sourceCurrentBatchInvalid.networkRequests, 0);
assert.equal(sourceCurrentBatchInvalid.transmissionOpened, false);
const sourceResultingBatchInvalid = sourceIdentityTamper(sourceDoc => { sourceDoc.execution.resultingBatchHash = sha("foreign-source-resulting-batch"); });
assert.equal(sourceResultingBatchInvalid.handled, false);
assert.equal(sourceResultingBatchInvalid.classification, "source-successor-current-batch-mismatch");
assert.equal(sourceResultingBatchInvalid.providerCalls, 0);
assert.equal(sourceResultingBatchInvalid.networkRequests, 0);
assert.equal(sourceResultingBatchInvalid.transmissionOpened, false);

// A continuation manifest or work-order identity drift fails closed before any claim.
const driftState = fixture();
try {
  const driftJobDir = path.join(driftState.root, "production", "jobs", "drift-fixture");
  fs.mkdirSync(driftJobDir, {recursive: true});
  const driftJob = {
    episode,
    jobId: "drift-fixture",
    state: {terminalRecoveryProgress: {sourceDeficiencySuccessorManifestPath: sourcePath, sourceDeficiencySuccessorManifestSha256: fileSha(driftState.sourceFile)}},
  };
  fs.writeFileSync(path.join(driftJobDir, "job.json"), `${JSON.stringify(driftJob, null, 2)}\n`);
  const driftSupervisor = Object.create(AutopilotSupervisor.prototype);
  driftSupervisor.root = driftState.root;
  driftSupervisor.processId = 9912;
  driftSupervisor.timestamp = () => "2026-08-27T00:00:00.000Z";
  driftSupervisor.persist = (_dir, persistedJob, patch) => {
    persistedJob.state = {...(persistedJob.state || {}), ...patch};
    fs.writeFileSync(path.join(driftJobDir, "job.json"), `${JSON.stringify(persistedJob, null, 2)}\n`);
  };
  const driftHandoff = driftSupervisor.handoffS15SourceSolverCompleteToRestoredResidual({dir: driftJobDir, job: driftJob, manifestPath: sourcePath});
  assert.ok(driftHandoff.continuationManifestPath);
  const driftManifestFile = path.join(driftState.root, driftHandoff.continuationManifestPath);
  fs.appendFileSync(driftManifestFile, "\n");
  const driftResult = driftSupervisor.consumeS15CurrentBatchContinuation({dir: driftJobDir, job: read(path.join(driftJobDir, "job.json")), manifestPath: driftHandoff.continuationManifestPath});
  assert.equal(driftResult.handled, false);
  assert.equal(driftResult.classification, "continuation-manifest-drift");
  assert.equal(driftResult.providerCalls, 0);
  assert.equal(driftResult.networkRequests, 0);
  assert.equal(driftResult.transmissionOpened, false);
  const foreignResult = driftSupervisor.consumeS15CurrentBatchContinuation({dir: driftJobDir, job: read(path.join(driftJobDir, "job.json")), manifestPath: sourcePath});
  assert.equal(foreignResult.handled, false);
  assert.equal(foreignResult.classification, "continuation-identity-invalid");
} finally { try { fs.rmSync(driftState.root, {recursive: true, force: true, maxRetries: 3, retryDelay: 25}); } catch {} }

// A foreign completed generation cannot be rebound into this continuation.
const foreignRoot = fs.mkdtempSync(path.join(os.tmpdir(), "s15-current-batch-foreign-"));
const foreignSource = JSON.parse(fs.readFileSync(state.sourceFile, "utf8"));
foreignSource.recoveryId = `S15R-${episode}-foreign-generation`;
const foreignSourceFile = write(foreignRoot, sourcePath, foreignSource);
assert.throws(() => prepareS15CurrentBatchContinuation({root: foreignRoot, sourceManifestPath: sourcePath, candidatesPath, selectionsPath, snapshotPath}), /current candidates|completed source successor|missing/);
void foreignSourceFile;

try { fs.rmSync(state.root, {recursive: true, force: true, maxRetries: 3, retryDelay: 25}); } catch {}
try { fs.rmSync(missingSelectionEpisode.root, {recursive: true, force: true, maxRetries: 3, retryDelay: 25}); } catch {}
try { fs.rmSync(missingTopLevelBatchBinding.root, {recursive: true, force: true, maxRetries: 3, retryDelay: 25}); } catch {}
try { fs.rmSync(missingAssignmentBatchBinding.root, {recursive: true, force: true, maxRetries: 3, retryDelay: 25}); } catch {}
try { fs.rmSync(foreignSelectionEpisode.root, {recursive: true, force: true, maxRetries: 3, retryDelay: 25}); } catch {}
try { fs.rmSync(foreignRoot, {recursive: true, force: true, maxRetries: 3, retryDelay: 25}); } catch {}
console.log("test_s15_current_batch_continuation: PASS");
