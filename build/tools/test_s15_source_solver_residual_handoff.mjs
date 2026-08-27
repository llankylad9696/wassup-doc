#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {AutopilotSupervisor} from "./lib/autopilot_supervisor.mjs";
import {s15ExactParentAssignmentSha256} from "./lib/s15_exact_assignment_merge.mjs";

const sourceRoot = process.cwd();
const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const reviewRoot = path.join(sourceRoot, "assets/history/_review");
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const canonicalCandidatesPath = "assets/history/_review/candidates.json";
const canonicalSelectionsPath = "assets/history/_review/selections.json";
const candidateSheet = read(path.join(sourceRoot, canonicalCandidatesPath));
const currentBatchHash = String(candidateSheet.batchHash || "").toLowerCase();
if (!/^[a-f0-9]{64}$/.test(currentBatchHash)) throw new Error("current candidate fixture has no valid batch hash");
const sourceManifests = fs.readdirSync(reviewRoot)
  .filter(name => /^s15_deficiency_successor\..+\.json$/i.test(name))
  .map(name => {
    const file = path.join(reviewRoot, name);
    try {
      const value = read(file);
      return {name, file, value, mtimeMs: fs.statSync(file).mtimeMs};
    } catch { return null; }
  })
  .filter(row => row && row.value?.kind === "s15-exact-deficiency-successor" && row.value.sourceOnly === true
    && row.value.stage === "S15" && row.value.execution?.newOnlyFrontierStatus === "solver-complete"
    && String(row.value.current?.batchHash || "").toLowerCase() === currentBatchHash)
  .sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name));
const sourceManifest = sourceManifests[0];
if (!sourceManifest) throw new Error("no current solver-complete source-successor manifest matches candidates.json");
const sourceEpisode = String(sourceManifest.value.episode || "").trim();
const sourceRecoveryId = String(sourceManifest.value.recoveryId || "").trim();
if (!sourceEpisode || !sourceRecoveryId) throw new Error("current source-successor manifest is missing episode/recovery identity");
const sourceSnapshotCandidates = fs.readdirSync(reviewRoot)
  .filter(name => /^s15_parent_assignment_snapshot\.v\d+\.json$/i.test(name))
  .map(name => {
    const file = path.join(reviewRoot, name);
    try {
      const value = read(file);
      const version = Number(name.match(/\.v(\d+)\.json$/i)?.[1] || 0);
      return {name, file, value, version};
    } catch { return null; }
  })
  .filter(row => row && row.value?.kind === "s15-parent-assignment-snapshot-v1" && Number(row.value.schemaVersion) === 1
    && row.value.episode === sourceEpisode && String(row.value.currentBatchHash || "").toLowerCase() === currentBatchHash)
  .sort((a, b) => b.version - a.version || a.name.localeCompare(b.name));
const sourceSnapshot = sourceSnapshotCandidates[0];
if (!sourceSnapshot) throw new Error("no current-batch parent assignment snapshot matches source successor");
const sourceManifestPath = path.relative(sourceRoot, sourceManifest.file).replaceAll("\\", "/");
const sourceSnapshotPath = path.relative(sourceRoot, sourceSnapshot.file).replaceAll("\\", "/");
const copy = (root, relative) => {
  const source = path.join(sourceRoot, relative);
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), {recursive: true});
  fs.copyFileSync(source, target);
  return target;
};

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-source-solver-residual-handoff-"));
  const manifestPath = sourceManifestPath;
  const copied = [
    canonicalCandidatesPath,
    canonicalSelectionsPath,
    "assets/history/history_manifest.json",
    sourceSnapshotPath,
    "assets/history/media_review_ledger.sqlite3",
    manifestPath,
  ];
  for (const relative of copied) copy(root, relative);
  const manifestFile = path.join(root, manifestPath);
  const candidatesPath = path.join(root, canonicalCandidatesPath);
  const selectionsPath = path.join(root, canonicalSelectionsPath);
  const snapshotPath = sourceSnapshotPath;
  const snapshotFile = path.join(root, snapshotPath);
  const manifest = read(manifestFile);
  const snapshot = read(snapshotFile);
  // The production source manifest predates the current selections checkpoint.  The fixture
  // models the canonical handoff only after its exact current-file and parent-snapshot seals
  // have been published, so the positive path is deterministic and hash-bound.
  manifest.current = {
    ...(manifest.current || {}),
    candidatesSha256: sha(candidatesPath),
    selectionsSha256: sha(selectionsPath),
    parentAssignmentSnapshotPath: snapshotPath,
    parentAssignmentSnapshotSha256: sha(snapshotFile),
    // The source compiler binds this field to the current selections projection.  The
    // snapshot carries a separate canonical parent identity validated independently by the
    // supervisor.
    parentAssignmentSha256: s15ExactParentAssignmentSha256(read(selectionsPath)),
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
  return supervisor.handoffS15SourceSolverCompleteToRestoredResidual({dir: state.jobDir, job: state.job, manifestPath: state.manifestPath});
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
  assert.ok(summary.units.every(unit => unit.reviewContract === "media-review-v4"), "new units must use the stable semantic contract, not legacy fa44 evidence");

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
