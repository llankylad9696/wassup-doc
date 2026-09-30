// TERMINAL ASSIGNMENT RECONCILIATION
// Removing a documented terminal miss can only make the remaining assignment graph easier, but
// the old reducer kept every surviving row provisional after rebinding the batch.  That was safe
// for apply, but it stranded a now-solvable episode at S15.  This helper is deliberately pure:
// it reruns the same exact global solver over the remaining reviewed verdicts and promotes rows
// only when the solver proves feasibility and every chosen row has an evidence-carrying payload.
import {assignGlobally, semanticPassGraph} from "./selection_graph.mjs";
import {dedupeRejectedEvidence} from "./review.mjs";

// A sparse frontier can return a beat-level scored result that contains only newly activated
// candidates. The global solver still sees the complete stored verdict graph and may choose an
// untouched prior winner, so assembly is safe only when this exact chosen id was scored now.
export function partialSelectionNeedsStoredHydration(scored, assetId) {
  return !scored || !Array.isArray(scored.scored) || !scored.scored.some(row => row?.candidate?.id === assetId);
}

// Comparative review is a provider call for every candidate in its payload. Keep exact
// hash-bound checkpoint pairs out of that batch so the per-candidate checkpoint path can reuse
// them without another request, even when the shared ledger's prompt key has since changed.
export function candidatesMissingStoredVerdict({verdictRows = [], candidates = []} = {}) {
  const storedPairs = new Set();
  for (const verdict of Array.isArray(verdictRows) ? verdictRows : []) {
    const id = String(verdict?.id || "");
    const hash = String(verdict?.contentHash || "").toLowerCase();
    if (!id || !/^[a-f0-9]{64}$/.test(hash) || !verdict.selection || typeof verdict.selection !== "object" || String(verdict.selection.pick || "") !== id) continue;
    storedPairs.add(`${id}\0${hash}`);
  }
  return (Array.isArray(candidates) ? candidates : []).filter(candidate => {
    const id = String(candidate?.id || "");
    const hash = String(candidate?.reviewEvidence?.artifactSha256 || "").toLowerCase();
    return !storedPairs.has(`${id}\0${hash}`);
  });
}

// A canonical S12-S14 widening pass changes the whole candidate-batch hash even when it only
// adds candidates to a few allocations. Keep an earlier provisional winner when the exact
// candidate and reviewed bytes still exist in the new batch. The caller revalidates the verdict
// against the current role contract before using it; this helper only carries hash-bound evidence
// and never promotes a partial assignment.
export function preserveWidenedReviewCheckpoint({priorSelectionDoc = {}, candidateItems = {}, activeNames = null} = {}) {
  const prior = priorSelectionDoc?.assignmentState || {};
  const selections = {
    ...(priorSelectionDoc?.items && typeof priorSelectionDoc.items === "object" ? priorSelectionDoc.items : {}),
    ...(prior?.provisionalSelections && typeof prior.provisionalSelections === "object" ? prior.provisionalSelections : {}),
  };
  const allowedNames = activeNames ? new Set(activeNames.map(String)) : null;
  const candidateVerdicts = {}, provisionalSelections = {}, candidateIdsByName = {};
  for (const [name, rows] of Object.entries(priorSelectionDoc?.candidateVerdicts || {})) {
    if (allowedNames && !allowedNames.has(name)) continue;
    const record = candidateItems?.[name];
    if (!record || !Array.isArray(record.candidates)) continue;
    const currentById = new Map();
    for (const candidate of record.candidates) {
      const id = String(candidate?.id || "");
      if (!id) continue;
      currentById.set(id, [...(currentById.get(id) || []), candidate]);
    }
    const retained = new Map();
    for (const verdict of Array.isArray(rows) ? rows : []) {
      const id = String(verdict?.id || "");
      const artifactHash = String(verdict?.contentHash || "").toLowerCase();
      const candidate = (currentById.get(id) || []).find(row => String(row?.reviewEvidence?.artifactSha256 || "").toLowerCase() === artifactHash);
      if (!id || !candidate || !/^[a-f0-9]{64}$/.test(artifactHash)) continue;
      if (!verdict.selection || typeof verdict.selection !== "object" || String(verdict.selection.pick || "") !== id) continue;
      retained.set(`${id}\0${artifactHash}`, verdict);
    }
    if (retained.size) candidateVerdicts[name] = [...retained.values()];
    const selection = selections[name];
    if (record.outcome !== "selected" || !selection?.pick) continue;
    const winnerRows = [...retained.values()].filter(row => String(row?.id || "") === String(selection.pick));
    const identityFields = ["sourceWorkId", "reviewAdmissibilityContractSha256", "reviewExecutionContractSha256", "selectionProjectionSha256"];
    const matchingWinnerRows = winnerRows.filter(row => identityFields.every(field =>
      selection[field] === undefined || row.selection?.[field] === undefined || selection[field] === row.selection[field],
    ));
    const winner = matchingWinnerRows.length === 1 ? matchingWinnerRows[0] : winnerRows.length === 1 ? winnerRows[0] : null;
    if (!winner) continue;
    provisionalSelections[name] = {...selection, selectionState: "PROVISIONALLY_SELECTED"};
    candidateIdsByName[name] = String(selection.pick);
  }
  return {candidateVerdicts, provisionalSelections, candidateIdsByName};
}

// A partial assignment is safe to hand to S15 recovery only when all unresolved rows are completed
// quality gaps. The reviewer marks a result needsResourcing only for a completed local shortage;
// provider, transport, authorization, and execution failures keep their own typed result.
export function partialReviewHandoffAllowed({unresolvedDetails = {}, failures = [], transportPending = false} = {}) {
  if (transportPending) return false;
  const rows = Object.values(unresolvedDetails || {});
  if (!rows.length) return false;
  const qualityReasons = new Set(["semantic_exhausted", "global_assignment_conflict", "reuse_conflict", "terminal_miss_candidate"]);
  if (!rows.every(row => qualityReasons.has(String(row?.reason || "")))) return false;
  return failures.every(failure => failure?.needsResourcing === true);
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

export function reconcileTerminalAssignment({candidateVerdicts = {}, provisionalSelections = {}, orderedNames = [], verifierExclusions = null, defaultReviewContract = "", reviewContractByName = {}} = {}) {
  const names = [...new Set(orderedNames.map(String))];
  if (!names.length) return {promoted: true, items: {}, solverStatus: "SEMANTIC_PASS_GRAPH_FEASIBLE"};
  const graph = semanticPassGraph(candidateVerdicts, names, {verifierExclusions, defaultReviewContract, reviewContractByName});
  const solved = assignGlobally(graph);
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
