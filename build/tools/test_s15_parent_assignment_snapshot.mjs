import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

import {buildS15ParentAssignmentSnapshot, persistS15ParentAssignmentSnapshot, S15_PARENT_ASSIGNMENT_SNAPSHOT_KIND} from "./lib/s15_parent_assignment_snapshot.mjs";

const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`); };
const shaFile = file => hash(fs.readFileSync(file));

const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-parent-snapshot-"));
try {
  const liveToolSource = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "llm_review_media.mjs"), "utf8");
  const restoreBoundary = liveToolSource.indexOf("if (PARENT_ASSIGNMENT_RESTORE_ARG)");
  const transmissionBoundary = liveToolSource.indexOf("const standingQwenTransmissionAuthority");
  assert.ok(restoreBoundary > 0 && transmissionBoundary > restoreBoundary, "restoration must execute before transmission-authority lookup");
  const restoreSource = liveToolSource.slice(restoreBoundary, transmissionBoundary);
  assert.ok(restoreSource.includes("process.exit(0)"));
  assert.ok(!restoreSource.includes("mediaReviewTransmissionAuthority("));

  const manifestPath = "assets/history/_review/typed_review_gap_recovery.json";
  const jobPath = "production/jobs/fixture/job.json";
  const snapshotPath = "assets/history/_review/s15_parent_assignment_snapshot.v1.json";
  const historicalBatch = hash("historical-batch");
  const currentBatch = hash("current-batch");
  const provisionalResults = [];
  const currentCandidates = {batchHash: currentBatch, items: {}};
  for (let index = 0; index < 166; index += 1) {
    const allocationId = `resolved_${String(index).padStart(3, "0")}`;
    const candidateId = `fixture:${index}`;
    const evidencePath = `assets/history/_review/previews/${allocationId}.jpg`;
    const bytes = Buffer.from(`artifact-${index}`);
    const evidenceSha256 = hash(bytes);
    const file = path.join(root, evidencePath);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, bytes);
    provisionalResults.push({allocationId, candidateId, selectionState: "PROVISIONALLY_SELECTED", evidence: {path: evidencePath, sha256: evidenceSha256}, providerRoute: {provider: "fixture", model: "fixture"}, idempotencyKey: `parent:${allocationId}:${candidateId}`});
    currentCandidates.items[allocationId] = {candidates: index === 165 ? [] : [{id: candidateId, reviewEvidence: {artifactSha256: index === 164 ? hash("drift") : evidenceSha256}}]};
  }
  const assignmentConflict = Array.from({length: 14}, (_, index) => ({allocationId: `residual_${String(index).padStart(3, "0")}`}));
  const actionWindow = [{allocationId: "residual_014"}];
  const ambiguousReview = Array.from({length: 13}, (_, index) => ({allocationId: `residual_${String(index + 15).padStart(3, "0")}`}));
  const manifest = {
    schemaVersion: 1,
    episode: "EP900",
    batchHash: historicalBatch,
    gapSha256: hash("gaps"),
    source: "fixture",
    exhaustedAt: "2026-08-24T01:57:26.256Z",
    queues: {assignmentConflict, actionWindow, illustrativeImageTerminal: [], providerCoverage: [], providerDeferred: [], evidenceRequired: [], rightsOrTechnical: [], semantic: [], ambiguousReview},
    provisionalResults,
    workOrders: {path: "production/jobs/fixture/work_orders.json", recoveryId: "fixture-recovery", purpose: "candidate-review", frontierDigest: hash("frontier")},
  };
  const manifestFile = path.join(root, manifestPath);
  writeJson(manifestFile, manifest);
  const job = {state: {failureHistory: [{classification: "review-resourcing-exhausted", stage: "S15", batchHash: historicalBatch, recoveryFile: manifestPath, gapTaxonomy: {total: 28, globalAssignmentConflict: 14, videoActionWindowMissing: 1, reviewNotCompleted: 13}, successorDAG: {recoveryId: "fixture-recovery"}, recordedAt: "2026-08-24T01:57:26.254Z"}]}};
  const jobFile = path.join(root, jobPath);
  writeJson(jobFile, job);
  const deltaBytes = Buffer.from("delta-artifact");
  const deltaHash = hash(deltaBytes);
  currentCandidates.items.residual_000 = {candidates: [{id: "openverse:new", reviewEvidence: {artifactSha256: deltaHash}}]};
  const delta = {allocationId: "residual_000", candidateId: "openverse:new", artifactHash: deltaHash, reviewContract: "s15-image-semantic-v1", selection: {pick: "openverse:new", scorecard: {semantic: 9}}};
  const inputsBefore = {manifest: shaFile(manifestFile), job: shaFile(jobFile)};
  const built = buildS15ParentAssignmentSnapshot({root, episode: "EP900", manifestPath, manifestSha256: inputsBefore.manifest, jobPath, currentCandidates, deltaEdges: [delta, delta]});
  assert.equal(built.snapshot.kind, S15_PARENT_ASSIGNMENT_SNAPSHOT_KIND);
  assert.equal(built.summary.historicalProvisional, 166);
  assert.equal(built.summary.parentResidual, 28);
  assert.equal(built.summary.currentCompatible, 164);
  assert.equal(built.summary.dependencyDrift, 2);
  assert.equal(built.summary.admittedDelta, 1);
  assert.equal(built.summary.restoredProvisional, 165);
  assert.equal(built.summary.unresolved, 29);
  assert.deepEqual(built.selectionDoc.items, {});
  assert.equal(built.selectionDoc.assignmentState.status, "INCOMPLETE");
  assert.equal(built.selectionDoc.assignmentState.provisionalSelections.residual_000.selectionState, "PROVISIONALLY_SELECTED");
  assert.equal(built.summary.providerCalls, 0);
  assert.equal(built.summary.networkRequests, 0);
  assert.equal(built.summary.transmissionOpened, false);
  assert.deepEqual(inputsBefore, {manifest: shaFile(manifestFile), job: shaFile(jobFile)});

  const first = persistS15ParentAssignmentSnapshot({root, snapshotPath, snapshot: built.snapshot});
  const secondBuilt = buildS15ParentAssignmentSnapshot({root, episode: "EP900", manifestPath, manifestSha256: inputsBefore.manifest, jobPath, currentCandidates, deltaEdges: [delta]});
  const second = persistS15ParentAssignmentSnapshot({root, snapshotPath, snapshot: secondBuilt.snapshot});
  assert.equal(first.sha256, second.sha256);
  assert.equal(second.reused, true);
  assert.equal(built.snapshot.parentAssignmentSha256, secondBuilt.snapshot.parentAssignmentSha256);
  assert.throws(() => persistS15ParentAssignmentSnapshot({root, snapshotPath, snapshot: {...built.snapshot, currentBatchHash: hash("foreign")}}), /different immutable bytes/);

  assert.throws(() => buildS15ParentAssignmentSnapshot({root, episode: "EP900", manifestPath, manifestSha256: inputsBefore.manifest, jobPath, currentCandidates, deltaEdges: [delta], verifierExclusions: {entries: [{allocationId: delta.allocationId, candidateId: delta.candidateId, artifactHash: delta.artifactHash, reviewContract: delta.reviewContract}]}}), /canonically excluded/);
  assert.throws(() => buildS15ParentAssignmentSnapshot({root, episode: "EP900", manifestPath, manifestSha256: inputsBefore.manifest, jobPath, currentCandidates, deltaEdges: [{...delta, allocationId: "foreign"}]}), /outside the restored residual/);

  const badJob = structuredClone(job);
  badJob.state.failureHistory[0].gapTaxonomy.total = 29;
  writeJson(jobFile, badJob);
  assert.throws(() => buildS15ParentAssignmentSnapshot({root, episode: "EP900", manifestPath, manifestSha256: inputsBefore.manifest, jobPath, currentCandidates}), /lacks corroborating/);
  writeJson(jobFile, job);

  const artifactFile = path.join(root, provisionalResults[0].evidence.path);
  fs.appendFileSync(artifactFile, "drift");
  assert.throws(() => buildS15ParentAssignmentSnapshot({root, episode: "EP900", manifestPath, manifestSha256: inputsBefore.manifest, jobPath, currentCandidates}), /evidence SHA mismatch/);

  console.log("test_s15_parent_assignment_snapshot: ok");
} finally {
  fs.rmSync(root, {recursive: true, force: true});
}
