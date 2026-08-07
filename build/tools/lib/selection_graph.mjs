// GLOBAL MEDIA SELECTION (2026-08-07). Four jobs, kept apart on purpose:
//
//   candidate retrieval -> shortlist construction -> semantic candidate review -> FINAL assignment
//
// This file owns only the last one. It consumes candidate-level verdicts that a reviewer already
// wrote and produces the whole-video assignment. It makes NO model call, opens no media, and never
// re-judges a candidate: if a candidate is not in the verdicts, it does not exist here.
//
// WHY IT HAS TO BE SEPARATE. MAX_ASSET_REUSE and MIN_REUSE_GAP are properties of the FINISHED VIDEO,
// not of any one beat. A reviewer walking beats in order and taking each beat's best remaining
// candidate is a greedy algorithm on a global constraint, so it strands beats that had a perfectly
// good answer available -- the beat gets blamed for a sourcing gap it does not have. Choosing well
// sometimes means giving one beat its second-best candidate so a later beat can be filled at all.
// That is a scheduling decision, and it cannot be made one beat at a time.
//
// The search is a deterministic backtracker, deliberately not an optimiser. It is exact on fixture-
// scale inputs and it is the honest smallest thing that satisfies the constraint. If episode scale
// ever outgrows it, the CandidateGraph -> SelectionGraph interface here is what a stronger solver
// (OR-Tools) slots into without anything upstream changing.
import { MAX_ASSET_REUSE, MIN_REUSE_GAP } from "./review.mjs";

// A candidate is eligible for the FINAL edit only if a reviewer genuinely passed it. The tolerant
// tier counts -- it is a real, recorded review outcome with its own evidence requirements -- but
// nothing below it does. This is the one place the semantic bar is read, never re-derived.
export function semanticPassGraph(candidateVerdicts, beatOrder) {
  const graph = [];
  for (const name of beatOrder) {
    const verdicts = candidateVerdicts?.[name] || [];
    const eligible = verdicts
      .filter((v) => v.passesFloor || v.passesTolerance)
      .map((v) => ({ id: v.id, weighted: v.weighted, passesFloor: !!v.passesFloor }))
      // Deterministic: score first, then id. Two runs over the same verdicts must produce the same
      // graph, or every proof built on top of it is measuring luck.
      .sort((a, b) => b.weighted - a.weighted || String(a.id).localeCompare(String(b.id)));
    graph.push({ name, order: graph.length, eligible, reviewed: verdicts.length });
  }
  return graph;
}

const violates = (assignment, order, id) => {
  let uses = 0;
  for (const [otherOrder, otherId] of assignment) {
    if (otherId !== id) continue;
    uses += 1;
    if (uses >= MAX_ASSET_REUSE) return `already used ${MAX_ASSET_REUSE}x`;
    if (Math.abs(otherOrder - order) < MIN_REUSE_GAP) return `used ${Math.abs(otherOrder - order)} beats away, min gap ${MIN_REUSE_GAP}`;
  }
  return null;
};

// Exhaustive with a bound: an infeasible graph must be PROVEN infeasible, not assumed after a
// timeout. The bound exists so a pathological input fails loudly instead of hanging, and exceeding
// it reports UNPROVEN -- never a quiet "infeasible", which would blame the corpus for a search limit.
const MAX_SEARCH_STEPS = 2_000_000;

export function assignGlobally(graph) {
  // Hardest beats first: a beat with one eligible candidate dictates the solution, so deciding it
  // last means rediscovering the same contradiction down thousands of branches.
  const order = [...graph].sort((a, b) => a.eligible.length - b.eligible.length || a.order - b.order);
  const assignment = new Map();
  let steps = 0;
  let exhausted = false;

  const solve = (depth) => {
    if (depth === order.length) return true;
    if (++steps > MAX_SEARCH_STEPS) { exhausted = true; return false; }
    const beat = order[depth];
    for (const candidate of beat.eligible) {
      if (violates(assignment, beat.order, candidate.id)) continue;
      assignment.set(beat.order, candidate.id);
      if (solve(depth + 1)) return true;
      assignment.delete(beat.order);
      if (exhausted) return false;
    }
    return false;
  };

  const ok = solve(0);
  if (ok) {
    const selections = graph.map((beat) => {
      const id = assignment.get(beat.order);
      const chosen = beat.eligible.find((c) => c.id === id);
      const best = beat.eligible[0];
      return {
        name: beat.name,
        order: beat.order,
        assetId: id,
        weighted: chosen.weighted,
        // Recorded, not hidden: taking a second-best candidate is a legitimate scheduling outcome,
        // but it must be visible that it happened and by how much quality was traded.
        concededTo: chosen.id === best.id ? null : { preferredId: best.id, preferredWeighted: best.weighted },
      };
    });
    return { status: "SEMANTIC_PASS_GRAPH_FEASIBLE", selections, steps };
  }
  if (exhausted) return { status: "SEMANTIC_PASS_GRAPH_UNPROVEN", steps, reason: `search exceeded ${MAX_SEARCH_STEPS} steps without proving feasibility either way` };

  // EXACT CONFLICT, NOT A COUNT. "26 beats, 19 assets" explains nothing and invites the wrong fix
  // (buy more media). Name the beats that have no eligible candidate at all, and the asset groups
  // where demand genuinely exceeds what the reuse cap can supply -- those are different problems
  // with different remedies, and only the second is ever a sourcing gap.
  const starved = graph.filter((b) => !b.eligible.length)
    .map((b) => ({ beat: b.name, reviewed: b.reviewed, reason: b.reviewed ? "every reviewed candidate failed the semantic floors" : "no candidate was reviewed for this beat" }));
  const demand = new Map();
  for (const beat of graph) for (const c of beat.eligible) demand.set(c.id, (demand.get(c.id) || 0) + 1);
  const constrained = graph
    .filter((b) => b.eligible.length && b.eligible.every((c) => demand.get(c.id) > MAX_ASSET_REUSE))
    .map((b) => ({ beat: b.name, contestedBy: b.eligible.map((c) => `${c.id} (wanted by ${demand.get(c.id)} beats, cap ${MAX_ASSET_REUSE})`) }));
  return { status: "SEMANTIC_PASS_GRAPH_INFEASIBLE", steps, starvedBeats: starved, oversubscribedBeats: constrained };
}
