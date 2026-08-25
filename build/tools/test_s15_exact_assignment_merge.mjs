#!/usr/bin/env node
import assert from "node:assert/strict";
import {mergeS15ExactAssignment, s15ExactParentAssignmentSha256} from "./lib/s15_exact_assignment_merge.mjs";

const batchHash = "b".repeat(64);
const fixtureEpisode = ["EP", "900"].join("");
const parentItems = {
  "resolved-allocation": {pick: "library:resolved", selectionState: "FINAL_SELECTED"},
};
const parentProvisional = {
  "existing-provisional": {pick: "library:existing", selectionState: "PROVISIONALLY_SELECTED"},
};
const unresolved = ["new-allocation", ...Array.from({length: 27}, (_, index) => `residual-${String(index + 1).padStart(2, "0")}`)];
const parentSelectionDoc = {
  schemaVersion: 2,
  episode: fixtureEpisode,
  batchHash,
  items: parentItems,
  assignmentState: {
    status: "INCOMPLETE",
    candidateBatchHash: batchHash,
    finalSelections: 1,
    provisionalSelections: parentProvisional,
    unresolved,
    unresolvedDetails: Object.fromEntries(unresolved.map(name => [name, {reason: "review_not_completed", detail: "parent residual"}])),
    coverage: {total: 30, resolved: 2, unresolved: 28},
    solverStatus: "SEMANTIC_PASS_GRAPH_INFEASIBLE",
  },
  verifierExclusions: {
    schemaVersion: 1,
    episode: fixtureEpisode,
    batchHash,
    entries: [{allocationId: "excluded-allocation", candidateId: "bad:candidate", artifactHash: "e".repeat(64), reviewContract: "media-review-v4", reason: "verifier-rejected"}],
  },
};
const currentSelectionDoc = {
  ...parentSelectionDoc,
  candidateVerdicts: {"new-allocation": [{id: "fresh:candidate", contentHash: "a".repeat(64), passesFloor: true, weighted: 92}]},
};
const parentHash = s15ExactParentAssignmentSha256(parentSelectionDoc);
const merged = mergeS15ExactAssignment({
  parentSelectionDoc,
  currentSelectionDoc,
  expectedParentAssignmentSha256: parentHash,
  batchHash,
  selectedEdges: [{
    allocationId: "new-allocation",
    candidateId: "fresh:candidate",
    artifactHash: "a".repeat(64),
    reviewContract: "media-review-v4",
    sourceWorkId: "source-work-new",
    selection: {pick: "fresh:candidate", scorecard: {semantic: 9}, reviewTier: "strict"},
  }],
});

assert.deepEqual(merged.selectionDoc.items, parentItems, "parent final selections remain intact");
assert.equal(merged.selectionDoc.assignmentState.provisionalSelections["existing-provisional"].pick, "library:existing");
assert.equal(merged.selectionDoc.assignmentState.provisionalSelections["new-allocation"].pick, "fresh:candidate");
assert.equal(merged.selectionDoc.assignmentState.unresolved.length, 27, "28-row parent residual reduces by only the merged allocation");
assert.ok(!merged.selectionDoc.assignmentState.unresolved.includes("new-allocation"), "new edge removes only its allocation from residual");
assert.deepEqual(merged.selectionDoc.verifierExclusions, parentSelectionDoc.verifierExclusions, "typed exclusions survive the merge");
assert.equal(merged.admittedEdges.length, 1);

assert.throws(() => mergeS15ExactAssignment({
  parentSelectionDoc,
  currentSelectionDoc,
  expectedParentAssignmentSha256: "f".repeat(64),
  batchHash,
  selectedEdges: [],
}), /parent assignment hash mismatch/);
assert.throws(() => mergeS15ExactAssignment({
  parentSelectionDoc,
  currentSelectionDoc,
  expectedParentAssignmentSha256: parentHash,
  batchHash,
  selectedEdges: [{allocationId: "excluded-allocation", candidateId: "bad:candidate", artifactHash: "e".repeat(64), reviewContract: "media-review-v4", selection: {pick: "bad:candidate"}}],
}), /canonically excluded/);
const supersededExclusionDoc = structuredClone(parentSelectionDoc);
supersededExclusionDoc.verifierExclusions.entries[0].status = "superseded";
supersededExclusionDoc.assignmentState.unresolved.push("excluded-allocation");
supersededExclusionDoc.assignmentState.unresolvedDetails["excluded-allocation"] = {reason: "review_not_completed", detail: "superseded exclusion may be replaced"};
const supersededMerge = mergeS15ExactAssignment({
  parentSelectionDoc: supersededExclusionDoc,
  currentSelectionDoc: {...currentSelectionDoc, assignmentState: supersededExclusionDoc.assignmentState, verifierExclusions: supersededExclusionDoc.verifierExclusions},
  expectedParentAssignmentSha256: s15ExactParentAssignmentSha256(supersededExclusionDoc),
  batchHash,
  selectedEdges: [{allocationId: "excluded-allocation", candidateId: "bad:candidate", artifactHash: "e".repeat(64), reviewContract: "media-review-v4", selection: {pick: "bad:candidate"}}],
});
assert.equal(supersededMerge.selectionDoc.assignmentState.provisionalSelections["excluded-allocation"].pick, "bad:candidate");
assert.throws(() => mergeS15ExactAssignment({
  parentSelectionDoc,
  currentSelectionDoc,
  expectedParentAssignmentSha256: parentHash,
  batchHash,
  selectedEdges: [{allocationId: "resolved-allocation", candidateId: "fresh:candidate", artifactHash: "a".repeat(64), reviewContract: "media-review-v4", selection: {pick: "fresh:candidate"}}],
}), /overlaps parent final selection/);
assert.throws(() => mergeS15ExactAssignment({
  parentSelectionDoc,
  currentSelectionDoc,
  expectedParentAssignmentSha256: parentHash,
  batchHash,
  selectedEdges: [{allocationId: "outside-allocation", candidateId: "fresh:candidate", artifactHash: "a".repeat(64), reviewContract: "media-review-v4", selection: {pick: "fresh:candidate"}}],
}), /outside the parent unresolved set/);
const conflictingParent = {...parentSelectionDoc, assignmentState: {...parentSelectionDoc.assignmentState, provisionalSelections: {...parentProvisional, "new-allocation": {pick: "other:candidate"}}}};
assert.throws(() => mergeS15ExactAssignment({
  parentSelectionDoc: conflictingParent,
  currentSelectionDoc: {...currentSelectionDoc, assignmentState: conflictingParent.assignmentState},
  expectedParentAssignmentSha256: s15ExactParentAssignmentSha256(conflictingParent),
  batchHash,
  selectedEdges: [{allocationId: "new-allocation", candidateId: "fresh:candidate", artifactHash: "a".repeat(64), reviewContract: "media-review-v4", selection: {pick: "fresh:candidate"}}],
}), /parent provisional selection conflicts/);

console.log("test_s15_exact_assignment_merge: PASS (provider-free parent hydration/merge; 28-row residual reduced to 27)");
