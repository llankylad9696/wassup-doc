import assert from "node:assert/strict";
import {reconcileTerminalAssignment} from "./lib/terminal_assignment.mjs";

const verdict = (id, hash, score, selection = {}) => ({
  id,
  contentHash: hash,
  weighted: score,
  passesFloor: true,
  selection: {pick: id, candidateId: id, verifiedContent: "verified evidence payload", ...selection},
});

{
  const result = reconcileTerminalAssignment({
    orderedNames: ["beat-a", "beat-b"],
    candidateVerdicts: {
      "beat-a": [verdict("asset-a", "hash-a", 90)],
      "beat-b": [verdict("asset-b", "hash-b", 89)],
    },
    provisionalSelections: {
      "beat-a": {pick: "asset-a", candidateId: "asset-a", selectionState: "PROVISIONALLY_SELECTED"},
      "beat-b": {pick: "asset-b", candidateId: "asset-b", selectionState: "PROVISIONALLY_SELECTED"},
    },
  });
  assert.equal(result.promoted, true, "a feasible surviving graph is promoted");
  assert.equal(result.finalSelections, 2);
  assert.equal(result.items["beat-a"].selectionState, undefined, "final rows do not retain provisional state");
}

{
  const result = reconcileTerminalAssignment({
    orderedNames: ["beat-a", "beat-b"],
    candidateVerdicts: {
      "beat-a": [verdict("same", "same-hash", 90)],
      "beat-b": [verdict("same", "same-hash", 89)],
    },
    provisionalSelections: {
      "beat-a": {pick: "same", candidateId: "same"},
      "beat-b": {pick: "same", candidateId: "same"},
    },
  });
  assert.equal(result.promoted, false, "an infeasible surviving graph remains provisional");
  assert.equal(result.solverStatus, "SEMANTIC_PASS_GRAPH_INFEASIBLE");
}

{
  const result = reconcileTerminalAssignment({
    orderedNames: ["beat-a"],
    candidateVerdicts: {"beat-a": [{id: "asset-a", contentHash: "hash-a", weighted: 90, passesFloor: true}]},
    provisionalSelections: {"beat-a": {pick: "different", candidateId: "different"}},
  });
  assert.equal(result.promoted, false, "a solver result without a matching evidence payload is not promoted");
  assert.match(result.reason, /missing evidence payload/);
}

console.log("terminal assignment regressions: PASS");
