// TERMINAL ASSIGNMENT RECONCILIATION
// Removing a documented terminal miss can only make the remaining assignment graph easier, but
// the old reducer kept every surviving row provisional after rebinding the batch.  That was safe
// for apply, but it stranded a now-solvable episode at S15.  This helper is deliberately pure:
// it reruns the same exact global solver over the remaining reviewed verdicts and promotes rows
// only when the solver proves feasibility and every chosen row has an evidence-carrying payload.
import {assignGlobally, semanticPassGraph} from "./selection_graph.mjs";

export function reconcileTerminalAssignment({candidateVerdicts = {}, provisionalSelections = {}, orderedNames = []} = {}) {
  const names = [...new Set(orderedNames.map(String))];
  if (!names.length) return {promoted: true, items: {}, solverStatus: "SEMANTIC_PASS_GRAPH_FEASIBLE"};
  const graph = semanticPassGraph(candidateVerdicts, names);
  const solved = assignGlobally(graph);
  if (solved.status !== "SEMANTIC_PASS_GRAPH_FEASIBLE" || solved.selections.length !== names.length) {
    return {promoted: false, solverStatus: solved.status, reason: solved.reason || "remaining assignment is not proven feasible"};
  }
  const items = {};
  for (const chosen of solved.selections) {
    const prior = provisionalSelections?.[chosen.name];
    const verdict = (candidateVerdicts?.[chosen.name] || []).find(row => row?.id === chosen.assetId && row.selection && typeof row.selection === "object");
    let selection = null;
    if (prior && prior.pick === chosen.assetId) selection = {...prior};
    else if (verdict?.selection) selection = {...verdict.selection, pick: chosen.assetId};
    if (!selection || selection.pick !== chosen.assetId) {
      return {promoted: false, solverStatus: solved.status, reason: `missing evidence payload for ${chosen.name}/${chosen.assetId}`};
    }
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
