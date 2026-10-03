import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

import {buildS15ParentAssignmentSnapshot, persistS15ParentAssignmentSnapshot, reconstructCanonicalS15ParentAssignment, S15_PARENT_ASSIGNMENT_SNAPSHOT_KIND} from "./lib/s15_parent_assignment_snapshot.mjs";
import {validateSelection} from "./lib/review.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`); };
const shaFile = file => hash(fs.readFileSync(file));

const root = makeTestTempDir("s15-parent-snapshot-");
const fixtureEpisode = ["EP", "900"].join("");
try {
  const liveToolSource = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "llm_review_media.mjs"), "utf8");
  const restoreBoundary = liveToolSource.indexOf("if (PARENT_ASSIGNMENT_RESTORE_ARG)");
  const transmissionBoundary = liveToolSource.indexOf("const standingGeminiTransmissionAuthority");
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
  const currentCandidates = {batchHash: currentBatch, producerRunId: "fixture-producer-run", items: {}};
  const candidateRow = (id, artifactSha256) => ({id, provider: "fixture", providerId: id, mediaType: "image", license: "cc0", width: 1920, height: 1080, reviewEvidence: {artifactSha256}});
  const fullSelection = id => ({pick: id, scorecard: {semantic: 9, tone: 9, audienceFit: 9, editability: 9, quality: 9}, reason: "This exact current artifact provides a strong and truthful fit for the required visual beat.", verifiedContent: "The reviewed image visibly contains the exact scene described by the current requirement.", contextFit: {fit: true, subjectEvidence: "The fixture shows the required visual subject.", placeTypeEvidence: "The fixture shows the place type required by the beat.", eraEvidence: "The fixture evidence matches the beat's stated era.", activityEvidence: "The fixture shows activity consistent with the beat."}, mustShowEvidence: [], mustAvoidEvidence: [], rightsVerdict: "cc0", rightsEvidence: "Fixture CC0 provenance was checked against the exact source record.", rejected: [], authoredBy: {provider: "fixture", model: "fixture-reviewer"}});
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
    currentCandidates.items[allocationId] = {outcome: "selected", mustShow: [], mustAvoid: [], candidates: index === 165 ? [] : [candidateRow(candidateId, index === 164 ? hash("drift") : evidenceSha256)]};
  }
  const assignmentConflict = Array.from({length: 14}, (_, index) => ({allocationId: `residual_${String(index).padStart(3, "0")}`}));
  const actionWindow = [{allocationId: "residual_014"}];
  const ambiguousReview = Array.from({length: 13}, (_, index) => ({allocationId: `residual_${String(index + 15).padStart(3, "0")}`}));
  const manifest = {
    schemaVersion: 1,
    episode: fixtureEpisode,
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
  for (const row of [...assignmentConflict, ...actionWindow, ...ambiguousReview]) currentCandidates.items[row.allocationId] = {outcome: "selected", mustShow: [], mustAvoid: [], candidates: []};
  currentCandidates.items.residual_000 = {outcome: "selected", mustShow: [], mustAvoid: [], candidates: [candidateRow("openverse:new", deltaHash)]};
  const deltaSelection = fullSelection("openverse:new");
  const delta = {allocationId: "residual_000", candidateId: "openverse:new", artifactHash: deltaHash, reviewContract: "s15-image-semantic-v1", selection: deltaSelection};
  const inputsBefore = {manifest: shaFile(manifestFile), job: shaFile(jobFile)};
  const built = buildS15ParentAssignmentSnapshot({root, episode: fixtureEpisode, manifestPath, manifestSha256: inputsBefore.manifest, jobPath, currentCandidates, deltaEdges: [delta, delta]});
  assert.equal(built.snapshot.kind, S15_PARENT_ASSIGNMENT_SNAPSHOT_KIND);
  assert.equal(built.summary.historicalProvisional, 166);
  assert.equal(built.summary.parentResidual, 28);
  assert.equal(built.summary.currentCompatible, 164);
  assert.equal(built.summary.dependencyDrift, 2);
  assert.equal(built.summary.admittedDelta, 1);
  assert.equal(built.summary.restoredProvisional, 165);
  assert.equal(built.summary.unresolved, 29);
  assert.equal(built.sparseProjection.provisionalSelections.residual_000.selectionState, "PROVISIONALLY_SELECTED");
  assert.equal(built.summary.providerCalls, 0);
  assert.equal(built.summary.networkRequests, 0);
  assert.equal(built.summary.transmissionOpened, false);
  assert.deepEqual(inputsBefore, {manifest: shaFile(manifestFile), job: shaFile(jobFile)});

  const first = persistS15ParentAssignmentSnapshot({root, snapshotPath, snapshot: built.snapshot});
  const secondBuilt = buildS15ParentAssignmentSnapshot({root, episode: fixtureEpisode, manifestPath, manifestSha256: inputsBefore.manifest, jobPath, currentCandidates, deltaEdges: [delta]});
  const second = persistS15ParentAssignmentSnapshot({root, snapshotPath, snapshot: secondBuilt.snapshot});
  assert.equal(first.sha256, second.sha256);
  assert.equal(second.reused, true);
  assert.equal(built.snapshot.parentAssignmentSha256, secondBuilt.snapshot.parentAssignmentSha256);
  assert.throws(() => persistS15ParentAssignmentSnapshot({root, snapshotPath, snapshot: {...built.snapshot, currentBatchHash: hash("foreign")}}), /different immutable bytes/);

  assert.throws(() => buildS15ParentAssignmentSnapshot({root, episode: fixtureEpisode, manifestPath, manifestSha256: inputsBefore.manifest, jobPath, currentCandidates, deltaEdges: [delta], verifierExclusions: {entries: [{allocationId: delta.allocationId, candidateId: delta.candidateId, artifactHash: delta.artifactHash, reviewContract: delta.reviewContract}]}}), /canonically excluded/);
  assert.throws(() => buildS15ParentAssignmentSnapshot({root, episode: fixtureEpisode, manifestPath, manifestSha256: inputsBefore.manifest, jobPath, currentCandidates, deltaEdges: [{...delta, allocationId: "foreign"}]}), /outside the restored residual/);

  const deltaVerdict = {id: "openverse:new", contentHash: deltaHash, weighted: 90, passesFloor: true, passesTolerance: true, scorecard: deltaSelection.scorecard, reason: deltaSelection.reason, selection: deltaSelection, authoredBy: deltaSelection.authoredBy};
  const currentSelections = {episode: fixtureEpisode, batchHash: currentBatch, verifierExclusions: {entries: []}, candidateVerdicts: {residual_000: [deltaVerdict]}, assignmentState: {provisionalSelections: {residual_000: deltaSelection}}};
  const ledgerSelections = new Map(provisionalResults.slice(0, 164).map(row => [row.evidence.sha256, fullSelection(row.candidateId)]));
  const canonical = reconstructCanonicalS15ParentAssignment({
    snapshot: built.snapshot,
    currentCandidates,
    currentSelections,
    reviewerRunId: "fixture-reviewer-run",
    historyManifestRows: [],
    lookupVerdictsByContent: ({contentSha256}) => {
      const selection = ledgerSelections.get(contentSha256);
      return selection ? [{reviewInputSha256: hash("historical-review-contract"), verdict: {selection, weighted: 90, passesFloor: true, passesTolerance: true}, authoredBy: selection.authoredBy}] : [];
    },
  });
  assert.equal(canonical.summary.provisional, 165);
  assert.equal(canonical.summary.unresolved, 29);
  assert.deepEqual(canonical.selectionDoc.items, {});
  assert.equal(canonical.selectionDoc.assignmentState.status, "INCOMPLETE");
  const allowedReasons = new Set(["global_assignment_conflict", "review_not_completed"]);
  assert.ok(Object.values(canonical.selectionDoc.assignmentState.unresolvedDetails).every(row => allowedReasons.has(row.reason) && row.detail.length >= 8));
  for (const [name, selection] of Object.entries(canonical.selectionDoc.assignmentState.provisionalSelections)) {
    const candidate = currentCandidates.items[name].candidates.find(row => row.id === selection.pick);
    assert.deepEqual(validateSelection(selection, candidate, currentCandidates.items[name].candidates, {...currentCandidates.items[name], semanticallyReviewedCount: 1}), []);
  }

  const excludedParent = provisionalResults[0];
  const exclusionState = {entries: [{status: "active", allocationId: excludedParent.allocationId, candidateId: excludedParent.candidateId, artifactHash: excludedParent.evidence.sha256, reviewContract: "historical-contract-v1"}]};
  const exclusionBuilt = buildS15ParentAssignmentSnapshot({root, episode: fixtureEpisode, manifestPath, manifestSha256: inputsBefore.manifest, jobPath, currentCandidates, deltaEdges: [delta], verifierExclusions: exclusionState});
  assert.equal(exclusionBuilt.summary.currentCompatible, 163);
  assert.equal(exclusionBuilt.summary.dependencyDrift, 3);
  assert.equal(exclusionBuilt.snapshot.driftedDependencies.find(row => row.allocationId === excludedParent.allocationId)?.dependencyState, "canonical-exclusion");
  const exclusionCanonical = reconstructCanonicalS15ParentAssignment({
    snapshot: exclusionBuilt.snapshot,
    currentCandidates,
    currentSelections: {...currentSelections, verifierExclusions: exclusionState},
    reviewerRunId: "fixture-reviewer-run",
    historyManifestRows: [],
    lookupVerdictsByContent: ({contentSha256}) => {
      const selection = ledgerSelections.get(contentSha256);
      return selection ? [{reviewInputSha256: hash("historical-review-contract"), verdict: {selection, weighted: 90, passesFloor: true, passesTolerance: true}, authoredBy: selection.authoredBy}] : [];
    },
  });
  assert.equal(exclusionCanonical.selectionDoc.assignmentState.provisionalSelections[excludedParent.allocationId], undefined);
  assert.equal(exclusionCanonical.selectionDoc.assignmentState.unresolvedDetails[excludedParent.allocationId].reason, "review_not_completed");

  const supersededExclusionState = {entries: exclusionState.entries.map(row => ({...row, status: "superseded"}))};
  const supersededBuilt = buildS15ParentAssignmentSnapshot({root, episode: fixtureEpisode, manifestPath, manifestSha256: inputsBefore.manifest, jobPath, currentCandidates, deltaEdges: [delta], verifierExclusions: supersededExclusionState});
  assert.equal(supersededBuilt.summary.currentCompatible, 164);
  assert.equal(supersededBuilt.summary.dependencyDrift, 2);
  const supersededCanonical = reconstructCanonicalS15ParentAssignment({
    snapshot: supersededBuilt.snapshot,
    currentCandidates,
    currentSelections: {...currentSelections, verifierExclusions: supersededExclusionState},
    reviewerRunId: "fixture-reviewer-run",
    historyManifestRows: [],
    lookupVerdictsByContent: ({contentSha256}) => {
      const selection = ledgerSelections.get(contentSha256);
      return selection ? [{reviewInputSha256: hash("historical-review-contract"), verdict: {selection, weighted: 90, passesFloor: true, passesTolerance: true}, authoredBy: selection.authoredBy}] : [];
    },
  });
  assert.equal(supersededCanonical.selectionDoc.assignmentState.provisionalSelections[excludedParent.allocationId]?.pick, excludedParent.candidateId);

  const badJob = structuredClone(job);
  badJob.state.failureHistory[0].gapTaxonomy.total = 29;
  writeJson(jobFile, badJob);
  assert.throws(() => buildS15ParentAssignmentSnapshot({root, episode: fixtureEpisode, manifestPath, manifestSha256: inputsBefore.manifest, jobPath, currentCandidates}), /lacks corroborating/);
  writeJson(jobFile, job);

  const artifactFile = path.join(root, provisionalResults[0].evidence.path);
  fs.appendFileSync(artifactFile, "drift");
  assert.throws(() => buildS15ParentAssignmentSnapshot({root, episode: fixtureEpisode, manifestPath, manifestSha256: inputsBefore.manifest, jobPath, currentCandidates}), /evidence SHA mismatch/);

  console.log("test_s15_parent_assignment_snapshot: ok");
} finally {
  removeTempDirSafe(root);
}
