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
import { filterS15VerifierInadmissibleVerdicts } from "./s15_verifier_exclusions.mjs";

// Cross-batch reuse is part of the same authoritative cap as current-episode assignment. The
// verifier seeds these owner lists from history_manifest.json while replacing current rows; keep the
// reducer on the same deterministic owner identity (candidate id and byte hash) so it cannot select
// a verdict that history:review will reject immediately afterward. Owner positions are optional:
// legacy manifest rows have none and therefore participate in the cap but not adjacency spacing.
export function buildReservedReuseOwners(manifestRows = [], replacedNames = []) {
  const replaced = new Set((Array.isArray(replacedNames) ? replacedNames : []).map(String));
  const candidateIds = new Map();
  const contentHashes = new Map();
  for (const row of Array.isArray(manifestRows) ? manifestRows : []) {
    const owner = String(row?.name || "");
    if (!owner || replaced.has(owner)) continue;
    const candidateId = String(row?.candidateId || "");
    const contentHash = String(row?.fileSha256 || "");
    if (candidateId) candidateIds.set(candidateId, [...(candidateIds.get(candidateId) || []), owner]);
    if (contentHash) contentHashes.set(contentHash, [...(contentHashes.get(contentHash) || []), owner]);
  }
  return {candidateIds, contentHashes};
}

// A candidate is eligible for the FINAL edit only if a reviewer genuinely passed it. The tolerant
// tier counts -- it is a real, recorded review outcome with its own evidence requirements -- but
// nothing below it does. This is the one place the semantic bar is read, never re-derived.
export function semanticPassGraph(candidateVerdicts, beatOrder, {verifierExclusions = null, defaultReviewContract = "", reviewContractByName = {}} = {}) {
  // The independent verifier's exact-edge rejection state is a solver input, not a post-solve
  // patch.  Keep the original verdict object untouched so raw/current evidence remains available
  // for audit and explicit same-unit supersession, while every solver flavor sees the same filtered
  // graph on restart and in sparse recovery.
  const admissibleVerdicts = filterS15VerifierInadmissibleVerdicts(candidateVerdicts, beatOrder, {
    verifierExclusions,
    defaultReviewContract,
    reviewContractByName,
  });
  const graph = [];
  for (const name of beatOrder) {
    const verdicts = admissibleVerdicts?.[name] || [];
    const eligible = verdicts
      .filter((v) => v.passesFloor || v.passesTolerance)
      .map((v) => {
        // FAIL CLOSED ON MISSING CONTENT IDENTITY. Falling back to the id here would silently
        // restore the exact bug this key exists to prevent -- an alias slipping past the reuse cap.
        if (!v.contentHash) throw new Error(`selection_graph: candidate "${v.id}" for "${name}" carries no reviewed content hash -- reuse and gap cannot be enforced on provenance identity alone`);
        return { id: v.id, contentHash: v.contentHash, weighted: v.weighted, mediaType: v.mediaType || null, passesFloor: !!v.passesFloor, passesTolerance: !!v.passesTolerance };
      })
      // Preserve the fill ladder: moving footage, reviewed still, then a reviewed 3D source.
      // The exact global assignment still enforces reuse; score breaks ties within each class.
      .sort((a, b) => {
        const rank = type => type === "video" ? 0 : type === "image" || type === "document" ? 1 : type === "model3d" ? 2 : 3;
        return rank(a.mediaType) - rank(b.mediaType) || b.weighted - a.weighted || String(a.id).localeCompare(String(b.id));
      });
    graph.push({ name, order: graph.length, eligible, reviewed: verdicts.length });
  }
  return graph;
}

// KEYED ON CONTENT, NOT ON ID. A viewer sees the same shot twice regardless of which fixture or
// provider id it arrived under, so repetition is a property of the bytes. Proven live: this corpus
// holds one video under two ids, and an id-keyed cap represented six uses as two lawful groups of
// three. The independent verifier already counted by hash and refused the batch, correctly.
const ownerLabel = (owner) => typeof owner === "string" ? owner : owner?.name;
const ownerPosition = (owner) => typeof owner === "object" && Number.isFinite(owner?.position) ? owner.position : null;
const violatesResource = (assignment, order, field, value, reservedOwners = []) => {
  let uses = reservedOwners.length;
  for (const owner of reservedOwners) {
    const position = ownerPosition(owner);
    if (position != null && Math.abs(position - order) < MIN_REUSE_GAP) return `used ${Math.abs(position - order)} beats away, min gap ${MIN_REUSE_GAP}`;
  }
  for (const [otherOrder, other] of assignment) {
    if (other[field] !== value) continue;
    uses += 1;
    if (Math.abs(otherOrder - order) < MIN_REUSE_GAP) return `used ${Math.abs(otherOrder - order)} beats away, min gap ${MIN_REUSE_GAP}`;
  }
  if (uses >= MAX_ASSET_REUSE) return `already used ${MAX_ASSET_REUSE}x${reservedOwners.length ? ` (${ownerLabel(reservedOwners[0]) || "reserved owner"})` : ""}`;
  return null;
};

const violates = (assignment, order, candidate, reservedReuseOwners = {}) => {
  const reservedIds = reservedReuseOwners.candidateIds?.get(candidate.id) || [];
  const idConflict = violatesResource(assignment, order, "id", candidate.id, reservedIds);
  if (idConflict) return idConflict;
  const reservedHashes = reservedReuseOwners.contentHashes?.get(candidate.contentHash) || [];
  return violatesResource(assignment, order, "contentHash", candidate.contentHash, reservedHashes);
};

// Exhaustive with a bound: an infeasible graph must be PROVEN infeasible, not assumed after a
// timeout. The bound exists so a pathological input fails loudly instead of hanging, and exceeding
// it reports UNPROVEN -- never a quiet "infeasible", which would blame the corpus for a search limit.
const MAX_SEARCH_STEPS = 2_000_000;

export function assignGlobally(graph, {reservedReuseOwners = {}} = {}) {
  // Hardest beats first: a beat with one eligible candidate dictates the solution, so deciding it
  // last means rediscovering the same contradiction down thousands of branches.
  const order = [...graph].sort((a, b) => a.eligible.length - b.eligible.length || a.order - b.order);
  const assignment = new Map();
  let steps = 0;
  let exhausted = false;
  // CONFLICT EVIDENCE FROM THE SEARCH ITSELF (2026-08-08). "Which beats are binding" was previously
  // inferred after the fact, from a demand count. That is a proxy: it names beats whose candidates
  // look oversubscribed, not beats the solver actually got stuck on. The frontier spends real money
  // on whatever this reports, so it has to be the genuine article -- record, per beat, how often the
  // search exhausted every candidate, and which content identities did the blocking.
  const deadEnds = new Map();     // beat name -> times every candidate was refused
  const blockedBy = new Map();    // beat name -> content hash -> times that hash blocked it

  const solve = (depth) => {
    if (depth === order.length) return true;
    if (++steps > MAX_SEARCH_STEPS) { exhausted = true; return false; }
    const beat = order[depth];
    let placedAny = false;
    for (const candidate of beat.eligible) {
      if (violates(assignment, beat.order, candidate, reservedReuseOwners)) {
        const hashes = blockedBy.get(beat.name) || new Map();
        hashes.set(candidate.contentHash, (hashes.get(candidate.contentHash) || 0) + 1);
        blockedBy.set(beat.name, hashes);
        continue;
      }
      placedAny = true;
      assignment.set(beat.order, candidate);
      if (solve(depth + 1)) return true;
      assignment.delete(beat.order);
      if (exhausted) return false;
    }
    // Only a beat that could place NOTHING is stuck in its own right. A beat that placed a candidate
    // and still failed was failed by a later beat, and blaming it would send the frontier shopping
    // for media on behalf of somebody else's conflict.
    if (!placedAny) deadEnds.set(beat.name, (deadEnds.get(beat.name) || 0) + 1);
    return false;
  };

  const ok = solve(0);
  if (ok) {
    const selections = graph.map((beat) => {
      const chosen = assignment.get(beat.order);
      const best = beat.eligible[0];
      return {
        name: beat.name,
        order: beat.order,
        assetId: chosen.id,
        contentHash: chosen.contentHash,
        // The tier the SELECTED candidate earned, not the tier its beat pool could have reached.
        reviewTier: chosen.passesFloor ? "strict" : "tolerant",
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
  for (const beat of graph) for (const c of beat.eligible) demand.set(c.contentHash, (demand.get(c.contentHash) || 0) + 1);
  const constrained = graph
    .filter((b) => b.eligible.length && b.eligible.every((c) => demand.get(c.contentHash) > MAX_ASSET_REUSE))
    .map((b) => ({ beat: b.name, contestedBy: b.eligible.map((c) => `${c.id} (wanted by ${demand.get(c.contentHash)} beats, cap ${MAX_ASSET_REUSE})`) }));
  // The beats the search genuinely could not place, hardest first, each carrying the content
  // identities that refused it. This is what a review-frontier expansion must target: widening any
  // other beat spends money without touching the contradiction.
  const bindingBeats = [...deadEnds.entries()]
    .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
    .map(([name, deadEndCount]) => ({
      beat: name,
      deadEndCount,
      contestedHashes: [...(blockedBy.get(name) || new Map()).entries()]
        .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
        .map(([contentHash, refusals]) => ({ contentHash, refusals })),
    }));
  return { status: "SEMANTIC_PASS_GRAPH_INFEASIBLE", steps, starvedBeats: starved, oversubscribedBeats: constrained, bindingBeats };
}

// A partial assignment is an evidence checkpoint, never a final edit decision.  It is useful when
// the exact solver has proved that the whole graph is currently infeasible: reviewed candidates for
// the beats that can be placed still have value, but an unresolved beat may later force one of these
// choices to move.  Keep this reducer deterministic and use the same content-identity spacing rule
// as the final solver; callers must persist the result outside the final `items` map and mark it
// PROVISIONALLY_SELECTED so apply/attestation cannot mistake it for a complete assignment.
export function assignPartial(graph, {reservedReuseOwners = {}} = {}) {
  const ordered = [...graph].sort((a, b) => a.order - b.order || String(a.name).localeCompare(String(b.name)));
  const assignment = new Map();
  const selections = [];
  const unresolved = [];
  for (const beat of ordered) {
    const chosen = beat.eligible.find(candidate => !violates(assignment, beat.order, candidate, reservedReuseOwners));
    if (!chosen) {
      unresolved.push(beat.name);
      continue;
    }
    assignment.set(beat.order, chosen);
    selections.push({
      name: beat.name,
      order: beat.order,
      assetId: chosen.id,
      contentHash: chosen.contentHash,
      reviewTier: chosen.passesFloor ? "strict" : "tolerant",
      weighted: chosen.weighted,
      selectionState: "PROVISIONALLY_SELECTED",
    });
  }
  return {
    status: "SEMANTIC_PASS_GRAPH_PARTIAL",
    selections,
    unresolved,
    steps: ordered.length,
  };
}
