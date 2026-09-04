import assert from "node:assert/strict";
import {hydrateStoredSelectionEvidence, partialSelectionNeedsStoredHydration, reconcileTerminalAssignment} from "./lib/terminal_assignment.mjs";
import {assignGlobally, buildReservedReuseOwners, semanticPassGraph} from "./lib/selection_graph.mjs";

const verdict = (id, hash, score, selection = {}) => ({
  id,
  contentHash: hash,
  weighted: score,
  passesFloor: true,
  selection: {pick: id, candidateId: id, verifiedContent: "verified evidence payload", ...selection},
});

{
  const targetedResult = {scored: [{candidate: {id: "new-frontier"}}]};
  assert.equal(partialSelectionNeedsStoredHydration(targetedResult, "new-frontier"), false, "a winner scored in the current subset uses normal assembly");
  assert.equal(partialSelectionNeedsStoredHydration(targetedResult, "stored-winner"), true, "a stored winner absent from the targeted subset hydrates provider-free");
  assert.equal(partialSelectionNeedsStoredHydration(null, "stored-winner"), true, "an untouched beat hydrates provider-free");
}

{
  const result = reconcileTerminalAssignment({
    orderedNames: ["beat-a", "beat-b"],
    candidateVerdicts: {
      "beat-a": [verdict("asset-a", "hash-a", 90), verdict("asset-a-loser", "hash-a-loser", 60)],
      "beat-b": [verdict("asset-b", "hash-b", 89), verdict("asset-b-loser", "hash-b-loser", 59)],
    },
    provisionalSelections: {
      "beat-a": {pick: "asset-a", candidateId: "asset-a", selectionState: "PROVISIONALLY_SELECTED"},
      "beat-b": {pick: "asset-b", candidateId: "asset-b", selectionState: "PROVISIONALLY_SELECTED"},
    },
  });
  assert.equal(result.promoted, true, "a feasible surviving graph is promoted");
  assert.equal(result.finalSelections, 2);
  assert.equal(result.items["beat-a"].selectionState, undefined, "final rows do not retain provisional state");
  assert.equal(Array.isArray(result.items["beat-a"].rejected), true, "re-solved rows carry comparative rejected evidence");
  assert.equal(result.items["beat-a"].reviewTier, "strict", "re-solved rows carry the selected verdict tier");
}

{
  const candidateVerdicts = {
    "beat-a": [
      verdict("winner", "winner-hash", 91, {reason: "winner has the strongest reviewed fit"}),
      verdict("loser-a", "loser-a-hash", 70, {reason: "weaker semantic fit"}),
      verdict("loser-b", "loser-b-hash", 65, {reason: "weaker editability"}),
    ],
  };
  const provisional = {
    pick: "winner",
    scorecard: {semantic: 9, tone: 9, audienceFit: 9, editability: 9, quality: 9},
    selectionState: "PROVISIONALLY_SELECTED",
  };
  const before = JSON.stringify(provisional);
  const hydrated = hydrateStoredSelectionEvidence({
    name: "beat-a",
    pick: "winner",
    provisionalSelection: provisional,
    candidateVerdicts,
  });
  assert.equal(hydrated.ok, true, "stored winner/loser rows hydrate without provider work");
  assert.deepEqual(provisional, JSON.parse(before), "hydration does not mutate the provisional checkpoint");
  assert.equal(hydrated.selection.reviewTier, "strict");
  assert.deepEqual(hydrated.selection.rejected.map(row => row.id), ["loser-a", "loser-b"]);
}

{
  const hydrated = hydrateStoredSelectionEvidence({
    name: "tolerant-beat",
    pick: "adjacent",
    provisionalSelection: {pick: "adjacent"},
    candidateVerdicts: {
      "tolerant-beat": [
        {...verdict("adjacent", "adjacent-hash", 61, {scorecard: {semantic: 6, tone: 7, audienceFit: 7, editability: 7, quality: 7}, reason: "adjacent but truthful category evidence"}), passesFloor: false, passesTolerance: true},
        {...verdict("weak", "weak-hash", 54, {scorecard: {semantic: 5, tone: 5, audienceFit: 5, editability: 6, quality: 6}, reason: "weaker category evidence"}), passesFloor: false, passesTolerance: false},
      ],
    },
  });
  assert.equal(hydrated.ok, true);
  assert.equal(hydrated.selection.reviewTier, "tolerant", "a non-strict selected verdict is explicitly tolerant");
  assert.match(hydrated.selection.honestMissNote, /No candidate among the 2 reviewed/);
  assert.equal(hydrated.selection.rejected.length, 1);
}

{
  const result = hydrateStoredSelectionEvidence({
    name: "missing-beat",
    pick: "missing",
    provisionalSelection: {pick: "missing"},
    candidateVerdicts: {"missing-beat": []},
  });
  assert.equal(result.ok, false, "a stale or foreign provisional pick fails closed");
  assert.match(result.reason, /missing hash-bound stored winner verdict/);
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
  const orderedNames = ["beat-history-reserved"];
  const candidateVerdicts = {
    "beat-history-reserved": [verdict("shared", "sha256:reserved", 94)],
  };
  const historyManifestRows = [
    {name: "old-a", candidateId: "old-a", fileSha256: "sha256:reserved"},
    {name: "old-b", candidateId: "old-b", fileSha256: "sha256:reserved"},
    {name: "old-c", candidateId: "old-c", fileSha256: "sha256:reserved"},
  ];
  const reservedReuseOwners = buildReservedReuseOwners(historyManifestRows, []);
  const normal = assignGlobally(semanticPassGraph(candidateVerdicts, orderedNames), {reservedReuseOwners});
  assert.equal(normal.status, "SEMANTIC_PASS_GRAPH_INFEASIBLE", "normal S15 assignment rejects a candidate whose content hash already has three history owners");
  const terminal = reconcileTerminalAssignment({
    orderedNames,
    candidateVerdicts,
    provisionalSelections: {"beat-history-reserved": {pick: "shared", candidateId: "shared"}},
    historyManifestRows,
  });
  assert.equal(terminal.promoted, false, "terminal reconciliation must honor the same history-backed reserved reuse owners as normal S15");
  assert.equal(terminal.solverStatus, "SEMANTIC_PASS_GRAPH_INFEASIBLE");
}

{
  const result = reconcileTerminalAssignment({
    orderedNames: ["beat-a"],
    candidateVerdicts: {"beat-a": [{id: "asset-a", contentHash: "hash-a", weighted: 90, passesFloor: true}]},
    provisionalSelections: {"beat-a": {pick: "different", candidateId: "different"}},
  });
  assert.equal(result.promoted, false, "a solver result without a matching evidence payload is not promoted");
  assert.match(result.reason, /missing (?:evidence payload|hash-bound stored winner verdict)/);
}

console.log("terminal assignment regressions: PASS");
