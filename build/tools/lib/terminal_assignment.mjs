// TERMINAL ASSIGNMENT RECONCILIATION
// Removing a documented terminal miss can only make the remaining assignment graph easier, but
// the old reducer kept every surviving row provisional after rebinding the batch.  That was safe
// for apply, but it stranded a now-solvable episode at S15.  This helper is deliberately pure:
// it reruns the same exact global solver over the remaining reviewed verdicts and promotes rows
// only when the solver proves feasibility and every chosen row has an evidence-carrying payload.
import {assignGlobally, buildReservedReuseOwners, semanticPassGraph} from "./selection_graph.mjs";
import {dedupeRejectedEvidence} from "./review.mjs";

// A sparse frontier can return a beat-level scored result that contains only newly activated
// candidates. The global solver still sees the complete stored verdict graph and may choose an
// untouched prior winner, so assembly is safe only when this exact chosen id was scored now.
export function partialSelectionNeedsStoredHydration(scored, assetId) {
  return !scored || !Array.isArray(scored.scored) || !scored.scored.some(row => row?.candidate?.id === assetId);
}

// Reassemble a previously scored selection without reopening media or asking a provider. Older
// partial checkpoints persisted the winner payload and candidateVerdicts separately, before the
// comparative rejected[]/reviewTier fields were attached by assembleSelection().  The verdict rows
// are the durable, hash-bound evidence for both the winner and its scored losers, so the missing
// assembly fields can be reconstructed deterministically. Existing provisional fields are retained
// verbatim; only absent/insufficient comparative fields are completed. A missing exact winner row
// fails closed rather than inventing a payload from the provisional summary.
export function hydrateStoredSelectionEvidence({name, pick, provisionalSelection = null, candidateVerdicts = {}, verdictRows = null} = {}) {
  const allocation = String(name || "");
  const winnerId = String(pick || "");
  if (!allocation || !winnerId) return {ok: false, reason: "missing allocation name or selected candidate id"};
  const rows = Array.isArray(verdictRows)
    ? verdictRows
    : (Array.isArray(candidateVerdicts?.[allocation]) ? candidateVerdicts[allocation] : []);
  const winner = rows.find(row => String(row?.id || "") === winnerId && row?.selection && typeof row.selection === "object");
  if (!winner || !String(winner.contentHash || "").trim() || !Number.isFinite(Number(winner.weighted))) {
    return {ok: false, reason: `missing hash-bound stored winner verdict for ${allocation}/${winnerId}`};
  }
  const selection = {
    ...winner.selection,
    ...(provisionalSelection && typeof provisionalSelection === "object" ? provisionalSelection : {}),
    pick: winnerId,
  };

  // The comparative floor is measured against scored rows. Fill only enough missing entries to
  // cover that exact denominator; never label an unjudged reservoir candidate as rejected here.
  const minimumRejected = Math.min(Math.max(rows.length - 1, 0), 3);
  const existingRejected = Array.isArray(selection.rejected) ? selection.rejected : [];
  if (existingRejected.length < minimumRejected) {
    const derived = rows
      .filter(row => String(row?.id || "") !== winnerId && row?.selection && typeof row.selection === "object")
      .map(row => {
        const dims = Object.entries(row.selection?.scorecard || row.scorecard || {});
        const failedDimension = dims.length
          ? dims.reduce((worst, entry) => Number(entry[1]) < Number(worst[1]) ? entry : worst, dims[0])[0]
          : "semantic";
        const loserId = String(row.id || "");
        const loserWeighted = Number(row.weighted);
        const winnerWeighted = Number(winner.weighted);
        return {
          id: loserId,
          failedDimension,
          note: `weighted ${loserWeighted.toFixed(1)}/100 vs winner ${winnerWeighted.toFixed(1)}/100: ${(row.selection?.reason || row.reason || "").slice(0, 160)}`,
        };
      });
    selection.rejected = dedupeRejectedEvidence([...existingRejected, ...derived]);
  }

  // Tier is a property of the selected verdict, not something inferred from the provisional
  // summary. A tolerant winner gets the same honest note assembleSelection() would have written.
  if (selection.reviewTier === undefined) {
    if (winner.passesFloor === true) selection.reviewTier = "strict";
    else if (winner.passesTolerance === true) selection.reviewTier = "tolerant";
    else return {ok: false, reason: `stored winner verdict for ${allocation}/${winnerId} clears neither review tier`};
  }
  if (selection.reviewTier === "tolerant" && String(selection.honestMissNote || "").trim().length < 20) {
    const semantic = selection.scorecard?.semantic ?? winner.scorecard?.semantic ?? "?";
    selection.honestMissNote = `No candidate among the ${rows.length} reviewed for "${allocation}" cleared the strict 75/8 floor; picked the best genuinely on-topic candidate (weighted ${Number(winner.weighted).toFixed(1)}/100, semantic ${semantic}/10) instead of failing the beat outright.`;
  }
  return {ok: true, selection, winner, derivedRejected: selection.rejected?.length || 0};
}

export function reconcileTerminalAssignment({candidateVerdicts = {}, provisionalSelections = {}, orderedNames = [], verifierExclusions = null, defaultReviewContract = "", reviewContractByName = {}, historyManifestRows = []} = {}) {
  const names = [...new Set(orderedNames.map(String))];
  if (!names.length) return {promoted: true, items: {}, solverStatus: "SEMANTIC_PASS_GRAPH_FEASIBLE"};
  const graph = semanticPassGraph(candidateVerdicts, names, {verifierExclusions, defaultReviewContract, reviewContractByName});
  // Terminal conversion must solve against the same cross-batch reservation context as normal
  // S15. At this point provisionalSelections is the rebased current checkpoint, so replacing those
  // exact names mirrors llm_review_media's reviewedItemsForReuse semantics and preserves the frozen
  // MAX_ASSET_REUSE/MIN_REUSE_GAP contract.
  const reservedReuseOwners = buildReservedReuseOwners(historyManifestRows, Object.keys(provisionalSelections || {}));
  const solved = assignGlobally(graph, {reservedReuseOwners});
  if (solved.status !== "SEMANTIC_PASS_GRAPH_FEASIBLE" || solved.selections.length !== names.length) {
    return {promoted: false, solverStatus: solved.status, reason: solved.reason || "remaining assignment is not proven feasible"};
  }
  const items = {};
  for (const chosen of solved.selections) {
    const prior = provisionalSelections?.[chosen.name];
    const verdict = (candidateVerdicts?.[chosen.name] || []).find(row => row?.id === chosen.assetId && row.selection && typeof row.selection === "object");
    const hydrated = hydrateStoredSelectionEvidence({
      name: chosen.name,
      pick: chosen.assetId,
      provisionalSelection: prior && prior.pick === chosen.assetId ? prior : (verdict?.selection || null),
      candidateVerdicts,
    });
    if (!hydrated.ok) return {promoted: false, solverStatus: solved.status, reason: hydrated.reason || `missing evidence payload for ${chosen.name}/${chosen.assetId}`};
    const selection = hydrated.selection;
    delete selection.selectionState;
    items[chosen.name] = selection;
  }
  return {
    promoted: true,
    items,
    solverStatus: solved.status,
    steps: solved.steps,
    finalSelections: solved.selections.length,
  };
}
