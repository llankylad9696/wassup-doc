#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {buildS15RestoredResidualPlan, persistS15RestoredResidualDispatchSummary} from "./lib/s15_restored_residual_plan.mjs";
import {
  buildReviewAdmissibilityManifest,
  buildReviewExecutionManifest,
  buildSelectionProjectionManifest,
  executionContractSha256,
  reviewAdmissibilityContractSha256,
  KNOWN_UNPROVEN_LEGACY_REVIEW_CONTRACT_SHA256,
  selectionProjectionSha256,
} from "./lib/review_contract_identity.mjs";

const hash = value => crypto.createHash("sha256").update(String(value)).digest("hex");
const episode = ["EP", "900"].join("");
const batchHash = hash("current-batch");
const lockedHash = hash("locked-artifact");
const imageHash = hash("image-artifact");
const videoHash = hash("video-artifact");
const candidate = (id, artifactSha256, mediaType = "image") => ({
  id,
  provider: "fixture",
  providerId: id,
  mediaType,
  license: "cc0",
  width: 1920,
  height: 1080,
  relevanceScore: 10,
  reviewContract: "media-review-v4",
  reviewEvidence: {artifactSha256},
});
const selection = id => ({
  pick: id,
  selectionState: "PROVISIONALLY_SELECTED",
  scorecard: {semantic: 9, tone: 9, audienceFit: 9, editability: 9, quality: 9},
  reason: "This exact current artifact provides a strong and truthful fit for the required visual beat.",
  verifiedContent: "The reviewed image visibly contains the exact scene described by the current requirement.",
  mustShowEvidence: [],
  mustAvoidEvidence: [],
  rightsVerdict: "cc0",
  rightsEvidence: "Fixture CC0 provenance was checked against the exact source record.",
  rejected: [],
  authoredBy: {provider: "fixture", model: "fixture-reviewer"},
});

const lockedSelection = selection("fixture:locked");
const candidates = {
  schemaVersion: 2,
  episode,
  batchHash,
  items: {
    locked: {outcome: "selected", mustShow: [], mustAvoid: [], candidates: [candidate("fixture:locked", lockedHash)]},
    image_gap: {outcome: "selected", mustShow: [], mustAvoid: [], candidates: [candidate("fixture:image", imageHash)]},
    video_gap: {outcome: "selected", mustShow: [], mustAvoid: [], candidates: [candidate("fixture:video", videoHash, "video")]},
  },
};
const snapshot = {
  schemaVersion: 1,
  kind: "s15-parent-assignment-snapshot-v1",
  episode,
  currentBatchHash: batchHash,
  historicalBatchHash: hash("historical-batch"),
  parentAssignmentSha256: hash("parent-assignment"),
  parentResidual: {allocationIds: ["image_gap", "video_gap"]},
  currentCompatibleEdges: [{allocationId: "locked", candidateId: "fixture:locked", evidence: {sha256: lockedHash}}],
  admittedDeltaEdges: [],
};
const baseSelections = {
  schemaVersion: 2,
  episode,
  batchHash,
  reviewContractSha256: "media-review-v4",
  candidateVerdicts: {
    locked: [{id: "fixture:locked", contentHash: lockedHash, weighted: 90, passesFloor: true, passesTolerance: true, selection: lockedSelection, reviewContract: "media-review-v4"}],
  },
  verifierExclusions: {entries: []},
  assignmentState: {
    status: "INCOMPLETE",
    candidateBatchHash: batchHash,
    provisionalSelections: {locked: lockedSelection},
    unresolved: ["image_gap", "video_gap"],
    unresolvedDetails: {
      image_gap: {reason: "review_not_completed", detail: "fixture image gap"},
      video_gap: {reason: "review_not_completed", detail: "fixture video gap"},
    },
  },
};

const reviewIdentity = (allocationId, candidateRow, reviewContract = baseSelections.reviewContractSha256) => {
  const item = candidates.items[allocationId];
  const mediaType = candidateRow.mediaType || item.mediaType || "image";
  const capability = mediaType === "video" ? "temporal-video-review" : "image-semantic";
  const manifest = buildReviewAdmissibilityManifest({requirements: item, candidate: candidateRow, mediaType, capability, reviewerCapability: capability});
  const executionManifest = buildReviewExecutionManifest({execution: {episode, stage: "S15", allocationId, candidateId: candidateRow.id, artifactHash: candidateRow.reviewEvidence?.artifactSha256 || ""}, route: {provider: "fixture", model: "fixture-reviewer"}, recovery: {recoveryId: "fixture-recovery", frontierDigest: hash("fixture-frontier")}});
  const projectionManifest = buildSelectionProjectionManifest({selection: {allocationId, candidateId: candidateRow.id, artifactHash: candidateRow.reviewEvidence?.artifactSha256 || ""}, assignment: {batchHash}, planner: {reviewContract}});
  return {
    reviewAdmissibilityManifest: manifest,
    reviewAdmissibilityContractSha256: reviewAdmissibilityContractSha256(manifest),
    reviewExecutionManifest: executionManifest,
    reviewExecutionContractSha256: executionContractSha256(executionManifest),
    selectionProjectionManifest: projectionManifest,
    selectionProjectionSha256: selectionProjectionSha256(projectionManifest),
  };
};

const lookups = [];
const empty = buildS15RestoredResidualPlan({
  snapshot,
  candidates,
  selections: structuredClone(baseSelections),
  historyManifestRows: [],
  lookupVerdictsByContent: input => { lookups.push(input.allocationId); return []; },
});
assert.deepEqual([...new Set(lookups)].sort(), ["image_gap", "video_gap"], "resolved winners are never queried");
assert.deepEqual(empty.summary.lockedWinners.map(row => row.allocationId), ["locked"]);
assert.equal(empty.summary.counts.units, 2);
assert.equal(empty.summary.counts.imageSemantic, 1);
assert.equal(empty.summary.counts.temporalVideoReview, 1);
assert.equal(new Set(empty.summary.units.map(row => [row.allocationId, row.candidateId, row.reviewContract, row.artifactHash].join("\0"))).size, empty.summary.units.length);
for (const unit of empty.summary.units) {
  assert.match(unit.reviewAdmissibilityContractSha256, /^[a-f0-9]{64}$/);
  assert.equal(reviewAdmissibilityContractSha256(unit.reviewAdmissibilityManifest), unit.reviewAdmissibilityContractSha256);
  assert.equal(executionContractSha256(unit.reviewExecutionManifest), unit.reviewExecutionContractSha256);
  assert.equal(selectionProjectionSha256(unit.selectionProjectionManifest), unit.selectionProjectionSha256);
  assert.equal(unit.reviewAdmissibilityContractSha256, unit.reviewAdmissibilityContractSha256.toLowerCase());
}
assert.equal(empty.summary.providerCalls, 0);
assert.equal(empty.summary.networkRequests, 0);
assert.equal(empty.summary.transmissionOpened, false);
assert.equal(empty.summary.adaptiveWidening, false);
assert.equal(empty.summary.broadReplayForbidden, true);
assert.equal(Object.hasOwn(empty.summary, "recoveryId"), false, "no exhausted recovery identity is consumed");
assert.deepEqual(empty.summary.unresolvedAllocationIds, ["image_gap", "video_gap"]);
assert.deepEqual(empty.summary.reviewNotCompletedRows.map(row => row.allocationId), ["image_gap", "video_gap"]);
assert.deepEqual(empty.summary.allocationsWithNoUsableCandidateEdge, ["image_gap", "video_gap"]);
assert.equal(empty.summary.externalActionsGenuinelyRequired.length, 2);
const plannerProjectionOnly = structuredClone(baseSelections);
plannerProjectionOnly.assignmentState.provisionalSelections.locked = structuredClone(lockedSelection);
delete plannerProjectionOnly.candidateVerdicts.locked[0].selection.selectionState;
const projectionOnlyPlan = buildS15RestoredResidualPlan({
  snapshot,
  candidates,
  selections: plannerProjectionOnly,
  historyManifestRows: [],
  lookupVerdictsByContent: () => [],
});
assert.deepEqual(projectionOnlyPlan.summary.lockedWinners.map(row => row.allocationId), ["locked"], "planner ignores only the planner-only provisional state projection");
assert.match(empty.admissibleEvidenceDigest, /^[a-f0-9]{64}$/);
assert.equal(empty.admissibleEvidenceDigest, empty.plan.admissibleEvidenceDigest);
assert.equal(empty.admissibleEvidenceDigest, empty.summary.admissibleEvidenceDigest);

const imageLedgerSelection = selection("fixture:image");
// The exact lineage field is intentionally non-empty for this fixture so foreign source rows can
// be proven inadmissible without relying on a legacy empty-string convention.
candidates.items.image_gap.candidates[0].sourceWorkId = "source-1";
const imageLedgerIdentity = reviewIdentity("image_gap", candidates.items.image_gap.candidates[0]);
const stableImageLedgerVerdict = (patch = {}) => ({
  verdict: {
    id: "fixture:image",
    allocationId: "image_gap",
    candidateId: "fixture:image",
    sourceWorkId: "source-1",
    contentHash: imageHash,
    weighted: 91,
    passesFloor: true,
    passesTolerance: true,
    selection: imageLedgerSelection,
    reviewContract: "media-review-v4",
    ...imageLedgerIdentity,
    ...patch,
  },
});
const withLedger = buildS15RestoredResidualPlan({
  snapshot,
  candidates,
  selections: structuredClone(baseSelections),
  historyManifestRows: [],
  lookupVerdictsByContent: input => input.contentSha256 === imageHash ? [stableImageLedgerVerdict()] : [],
});
assert.equal(withLedger.plan.ledger.hits, 1);
assert.notEqual(withLedger.admissibleEvidenceDigest, empty.admissibleEvidenceDigest, "a new admissible edge changes the evidence digest");
assert.notEqual(withLedger.planIdentity, empty.planIdentity, "a new admissible edge changes the plan identity");
assert.equal(withLedger.identicalOccurrences, 1, "new evidence is a fresh anti-loop occurrence");
assert.deepEqual(withLedger.summary.units.map(row => row.allocationId), ["video_gap"], "admissible ledger evidence removes an image unit provider-free");
assert.deepEqual(withLedger.summary.deterministicAssignmentConflictRows.map(row => row.allocationId), ["image_gap"]);
assert.ok(withLedger.summary.providerFreeActions.some(row => row.allocationId === "image_gap"));
assert.ok(withLedger.summary.providerFreeActions.some(row => row.allocationId === "image_gap"), "new admissible evidence creates a provider-free action");
assert.ok(withLedger.summary.units.length <= empty.summary.units.length, "new evidence never expands the prior frontier");

const driftedExecutionProjection = buildS15RestoredResidualPlan({
  snapshot,
  candidates,
  selections: structuredClone(baseSelections),
  historyManifestRows: [],
  lookupVerdictsByContent: input => input.contentSha256 === imageHash ? [stableImageLedgerVerdict({
    reviewExecutionManifest: {schemaVersion: 1, kind: "s15-review-execution-v1", execution: {runId: "restart-2"}, route: {model: "rotated"}, recovery: {recoveryId: "new-recovery"}},
    reviewExecutionContractSha256: hash("rotated-execution"),
    selectionProjectionManifest: {schemaVersion: 1, kind: "s15-selection-projection-v1", selection: {checkpoint: "new"}, assignment: {residual: 34}, planner: {attempt: 2}},
    selectionProjectionSha256: hash("rotated-projection"),
  })] : [],
});
assert.ok(driftedExecutionProjection.summary.providerFreeActions.some(row => row.allocationId === "image_gap"), "execution/projection/recovery drift does not invalidate semantic evidence");
assert.equal(driftedExecutionProjection.admissibleEvidenceDigest, withLedger.admissibleEvidenceDigest, "execution/projection drift is excluded from semantic digest");

const semanticMismatch = buildS15RestoredResidualPlan({
  snapshot,
  candidates,
  selections: structuredClone(baseSelections),
  historyManifestRows: [],
  lookupVerdictsByContent: input => input.contentSha256 === imageHash ? [stableImageLedgerVerdict({reviewAdmissibilityContractSha256: hash("foreign-semantic")})] : [],
});
assert.equal(semanticMismatch.plan.ledger.hits, 0, "semantic contract mismatch is rejected before solver admission");
assert.ok(semanticMismatch.summary.units.some(row => row.allocationId === "image_gap"));

const newAfterEmpty = buildS15RestoredResidualPlan({
  snapshot,
  candidates,
  selections: structuredClone(baseSelections),
  priorPlan: empty.summary,
  lookupVerdictsByContent: input => input.contentSha256 === imageHash ? [stableImageLedgerVerdict()] : [],
});
assert.equal(newAfterEmpty.status, "read-only-plan", "new evidence after an empty plan remains runnable");
assert.equal(newAfterEmpty.identicalOccurrences, 1, "new evidence does not inherit the empty plan occurrence");
assert.ok(newAfterEmpty.summary.providerFreeActions.some(row => row.allocationId === "image_gap"));
assert.deepEqual(newAfterEmpty.summary.units.map(row => row.allocationId), ["video_gap"]);

const repeatedWithLedger = buildS15RestoredResidualPlan({
  snapshot,
  candidates,
  selections: structuredClone(baseSelections),
  priorPlan: newAfterEmpty.summary,
  lookupVerdictsByContent: input => input.contentSha256 === imageHash ? [stableImageLedgerVerdict()] : [],
});
assert.equal(repeatedWithLedger.status, "strategy-dead", "unchanged admissible evidence circuits on the second occurrence");
assert.equal(repeatedWithLedger.identicalOccurrences, 2);

const activeSelections = structuredClone(baseSelections);
activeSelections.verifierExclusions.entries.push({status: "active", allocationId: "image_gap", candidateId: "fixture:image", sourceWorkId: "source-1", artifactHash: imageHash, reviewContract: "media-review-v4"});
const active = buildS15RestoredResidualPlan({snapshot, candidates, selections: activeSelections, lookupVerdictsByContent: () => []});
assert.deepEqual(active.summary.units.map(row => row.allocationId), ["video_gap"], "active exclusion is absent from provider-bound units");
assert.equal(active.summary.sealCounts.excludedUnits, 1);

const supersededSelections = structuredClone(activeSelections);
supersededSelections.verifierExclusions.entries[0].status = "superseded";
const superseded = buildS15RestoredResidualPlan({snapshot, candidates, selections: supersededSelections, lookupVerdictsByContent: () => []});
assert.equal(superseded.summary.counts.units, 2, "superseded exclusion does not block fresh exact work");

const lineageExcludedSelections = structuredClone(baseSelections);
lineageExcludedSelections.verifierExclusions.entries.push({status: "active", allocationId: "image_gap", candidateId: "fixture:image", sourceWorkId: "source-1", artifactHash: imageHash, reviewContract: "media-review-v4"});
const lineageExcluded = buildS15RestoredResidualPlan({
  snapshot,
  candidates,
  selections: lineageExcludedSelections,
  lookupVerdictsByContent: input => input.contentSha256 === imageHash ? [stableImageLedgerVerdict()] : [],
});
assert.ok(!lineageExcluded.summary.providerFreeActions.some(row => row.allocationId === "image_gap"), "source-lineage exclusion blocks provider-free solver admission");
assert.deepEqual(lineageExcluded.summary.deterministicAssignmentConflictRows, []);

const lineageRows = ["source-1", "source-2"].map(sourceWorkId => ({verdict: stableImageLedgerVerdict({sourceWorkId})}));
const lineageOrder = rows => buildS15RestoredResidualPlan({
  snapshot,
  candidates,
  selections: lineageExcludedSelections,
  lookupVerdictsByContent: input => input.contentSha256 === imageHash ? rows : [],
});
const lineageForward = lineageOrder(lineageRows);
const lineageReverse = lineageOrder([...lineageRows].reverse());
assert.deepEqual(lineageForward.summary.providerFreeActions, [], "foreign source lineage cannot become solver-eligible");
assert.deepEqual(lineageForward.summary.providerFreeActions, lineageReverse.summary.providerFreeActions, "lineage exclusion is independent of ledger row order");
assert.equal(lineageForward.admissibleEvidenceDigest, lineageReverse.admissibleEvidenceDigest, "admissible evidence digest is independent of ledger row order");
assert.equal(lineageForward.planIdentity, lineageReverse.planIdentity, "plan identity is independent of ledger row order");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-restored-residual-plan-"));
try {
  const first = persistS15RestoredResidualDispatchSummary({root, summary: empty.summary});
  const firstBytes = fs.readFileSync(path.join(root, first.path));
  const second = persistS15RestoredResidualDispatchSummary({root, summary: empty.summary});
  assert.deepEqual(fs.readFileSync(path.join(root, second.path)), firstBytes, "restart persistence is byte-identical");
} finally {
  fs.rmSync(root, {recursive: true, force: true});
}

const repeated = buildS15RestoredResidualPlan({snapshot, candidates, selections: structuredClone(baseSelections), priorPlan: empty.summary, lookupVerdictsByContent: () => []});
assert.equal(repeated.status, "strategy-dead", "the second identical state circuits before a third attempt");
assert.equal(repeated.summary.counts.units, 0);

const staleLedger = buildS15RestoredResidualPlan({
  snapshot,
  candidates,
  selections: structuredClone(baseSelections),
  lookupVerdictsByContent: input => input.contentSha256 === imageHash ? [{verdict: {id: "fixture:image", contentHash: imageHash, weighted: 99, passesFloor: true, passesTolerance: true, selection: {pick: "fixture:image"}, reviewContract: "media-review-v4"}}] : [],
});
assert.equal(staleLedger.plan.ledger.hits, 0, "malformed/stale ledger payload cannot enter the solver graph");
assert.ok(staleLedger.summary.units.some(row => row.allocationId === "image_gap"));
assert.equal(staleLedger.admissibleEvidenceDigest, empty.admissibleEvidenceDigest, "malformed/stale evidence has the same digest as empty evidence");
assert.equal(staleLedger.planIdentity, empty.planIdentity, "malformed/stale evidence has the same identity as empty evidence");

const artifactMismatch = buildS15RestoredResidualPlan({
  snapshot,
  candidates,
  selections: structuredClone(baseSelections),
  lookupVerdictsByContent: input => input.contentSha256 === imageHash ? [stableImageLedgerVerdict({contentHash: hash("foreign-artifact")})] : [],
});
assert.equal(artifactMismatch.plan.ledger.hits, 0, "artifact hash mismatch is rejected before solver admission");

const foreignAllocation = buildS15RestoredResidualPlan({
  snapshot,
  candidates,
  selections: structuredClone(baseSelections),
  lookupVerdictsByContent: input => input.contentSha256 === imageHash ? [stableImageLedgerVerdict({allocationId: "foreign-allocation"})] : [],
});
assert.equal(foreignAllocation.plan.ledger.hits, 0, "foreign allocation lineage cannot become provider-free evidence");

const foreignCandidate = buildS15RestoredResidualPlan({
  snapshot,
  candidates,
  selections: structuredClone(baseSelections),
  lookupVerdictsByContent: input => input.contentSha256 === imageHash ? [stableImageLedgerVerdict({candidateId: "foreign-candidate"})] : [],
});
assert.equal(foreignCandidate.plan.ledger.hits, 0, "foreign candidate lineage cannot become provider-free evidence");

const knownLegacy = buildS15RestoredResidualPlan({
  snapshot,
  candidates,
  selections: structuredClone(baseSelections),
  lookupVerdictsByContent: input => input.contentSha256 === imageHash ? [{verdict: {
    id: "fixture:image",
    allocationId: "image_gap",
    candidateId: "fixture:image",
    sourceWorkId: "source-1",
    contentHash: imageHash,
    weighted: 99,
    passesFloor: true,
    passesTolerance: true,
    selection: imageLedgerSelection,
    reviewContract: KNOWN_UNPROVEN_LEGACY_REVIEW_CONTRACT_SHA256,
  }}] : [],
});
assert.equal(knownLegacy.plan.ledger.hits, 0, "known fa44 legacy evidence remains stale and cannot silently rebind");
assert.ok(knownLegacy.summary.units.some(row => row.allocationId === "image_gap"));

console.log("test_s15_restored_residual_plan: PASS (locked parent, unresolved-only ledger, exact sealed zero-egress frontier, anti-loop)");
