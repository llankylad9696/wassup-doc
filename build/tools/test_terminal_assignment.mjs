import assert from "node:assert/strict";
import {candidatesMissingStoredVerdict, hydrateStoredSelectionEvidence, partialSelectionNeedsStoredHydration, partialReviewHandoffAllowed, preserveWidenedReviewCheckpoint, reconcileTerminalAssignment} from "./lib/terminal_assignment.mjs";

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
  const exactHash = "f".repeat(64), changedHash = "e".repeat(64);
  const candidates = [
    {id: "reviewed", reviewEvidence: {artifactSha256: exactHash}},
    {id: "changed-bytes", reviewEvidence: {artifactSha256: exactHash}},
    {id: "unreviewed", reviewEvidence: {artifactSha256: exactHash}},
  ];
  const missing = candidatesMissingStoredVerdict({
    candidates,
    verdictRows: [
      {...verdict("reviewed", exactHash, 90)},
      {...verdict("changed-bytes", changedHash, 80)},
    ],
  });
  assert.deepEqual(missing.map(candidate => candidate.id), ["changed-bytes", "unreviewed"], "comparative provider batches omit exact hash-bound reviewed pairs");
}

{
  const winnerHash = "a".repeat(64), loserHash = "b".repeat(64), changedHash = "c".repeat(64);
  const pick = verdict("winner", winnerHash, 91);
  const loser = verdict("still-reviewed", loserHash, 66);
  const stale = verdict("same-id-changed-bytes", changedHash, 72);
  const duplicateWinner = verdict("duplicate-id", "d".repeat(64), 88, {sourceWorkId: "work-d"});
  const duplicateOther = verdict("duplicate-id", "e".repeat(64), 73, {sourceWorkId: "work-e"});
  const preserved = preserveWidenedReviewCheckpoint({
    priorSelectionDoc: {
      items: {"beat-a": {pick: "winner", scorecard: {semantic: 9}}},
      assignmentState: {provisionalSelections: {"beat-b": {pick: "gone", scorecard: {semantic: 8}}, "beat-c": {pick: "duplicate-id", sourceWorkId: "work-d"}}},
      candidateVerdicts: {"beat-a": [pick, loser, stale], "beat-c": [duplicateWinner, duplicateOther]},
    },
    candidateItems: {
      "beat-a": {outcome: "selected", candidates: [
        {id: "winner", reviewEvidence: {artifactSha256: winnerHash}},
        {id: "still-reviewed", reviewEvidence: {artifactSha256: loserHash}},
        {id: "same-id-changed-bytes", reviewEvidence: {artifactSha256: "d".repeat(64)}},
        {id: "duplicate-id", reviewEvidence: {artifactSha256: "e".repeat(64)}},
        {id: "duplicate-id", reviewEvidence: {artifactSha256: "d".repeat(64)}},
      ]},
      "beat-b": {outcome: "selected", candidates: [{id: "new", reviewEvidence: {artifactSha256: "e".repeat(64)}}]},
      "beat-c": {outcome: "selected", candidates: [
        {id: "duplicate-id", reviewEvidence: {artifactSha256: "e".repeat(64)}},
        {id: "duplicate-id", reviewEvidence: {artifactSha256: "d".repeat(64)}},
      ]},
    },
    activeNames: ["beat-a", "beat-b", "beat-c"],
  });
  assert.deepEqual(preserved.candidateVerdicts["beat-a"].map(row => row.id), ["winner", "still-reviewed"], "widening retains exact current reviewed pairs and drops changed bytes");
  assert.equal(preserved.provisionalSelections["beat-a"].pick, "winner", "widening retains the exact earlier accepted pick as provisional");
  assert.equal(preserved.provisionalSelections["beat-b"], undefined, "a pick without current hash-bound verdict evidence is not retained");
  assert.deepEqual(preserved.candidateVerdicts["beat-c"].map(row => row.contentHash), ["d".repeat(64), "e".repeat(64)], "duplicate candidate IDs retain both exact reviewed byte pairs");
  assert.equal(preserved.provisionalSelections["beat-c"].sourceWorkId, "work-d", "duplicate-ID winner identity stays bound to its selected source-work pair");
}

{
  assert.equal(partialReviewHandoffAllowed({unresolvedDetails: {a: {reason: "global_assignment_conflict"}}, failures: []}), true, "completed assignment conflicts hand off to the bounded S15 ladder");
  assert.equal(partialReviewHandoffAllowed({unresolvedDetails: {a: {reason: "semantic_exhausted"}}, failures: [{needsResourcing: true}]}), true, "completed semantic exhaustion hands off to the bounded S15 ladder");
  assert.equal(partialReviewHandoffAllowed({unresolvedDetails: {a: {reason: "global_assignment_conflict"}}, failures: [{errorClass: "network", needsResourcing: false}]}), false, "transport failures cannot become quality-gap handoffs");
  assert.equal(partialReviewHandoffAllowed({unresolvedDetails: {a: {reason: "provider_coverage_incomplete"}}, failures: []}), false, "incomplete provider coverage is not semantic completion");
  assert.equal(partialReviewHandoffAllowed({unresolvedDetails: {a: {reason: "global_assignment_conflict"}}, failures: [], transportPending: true}), false, "pending transport cannot hand off as completed review");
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
  const result = reconcileTerminalAssignment({
    orderedNames: ["beat-a"],
    candidateVerdicts: {"beat-a": [{id: "asset-a", contentHash: "hash-a", weighted: 90, passesFloor: true}]},
    provisionalSelections: {"beat-a": {pick: "different", candidateId: "different"}},
  });
  assert.equal(result.promoted, false, "a solver result without a matching evidence payload is not promoted");
  assert.match(result.reason, /missing (?:evidence payload|hash-bound stored winner verdict)/);
}

console.log("terminal assignment regressions: PASS");
