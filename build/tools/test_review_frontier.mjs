#!/usr/bin/env node
// ADAPTIVE REVIEW FRONTIER. Semantic review costs money per candidate/beat pair, so the budget is
// fixed at K candidates per beat -- a guess made before anything is known about the whole-video
// assignment. Live, that guess was wrong in the expensive direction: nine beats' reviewed candidates
// collapsed onto three content identities, the reuse cap refused the video, and seven eligible
// candidates per beat sat unreviewed in a pool already fetched and materialized.
//
// These checks are network-free and model-free. They pin the two properties that make bounded
// expansion safe to run unattended: it spends ONLY on beats the solver genuinely dead-ended on, and
// it never lets an unreviewed candidate act like a reviewed one.
import assert from "node:assert/strict";
import { semanticPassGraph, assignGlobally } from "./lib/selection_graph.mjs";
import {
  classifyCandidates, planExpansion, resolveByExpansion,
  CANDIDATE_STATE, FRONTIER_STATUS,
  MAX_EXPANSION_ROUNDS, MAX_REVIEWED_PER_BEAT, MAX_NEW_JUDGMENTS,
} from "./lib/review_frontier.mjs";

let failures = 0;
const check = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); }
  catch (error) { failures++; console.log(`  FAIL ${name}\n       ${error.message.split("\n")[0]}`); }
};
const checkAsync = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); }
  catch (error) { failures++; console.log(`  FAIL ${name}\n       ${error.message.split("\n")[0]}`); }
};

console.log("ADAPTIVE REVIEW FRONTIER");

// A miniature episode. Each beat carries its full candidate pool and whichever verdicts already
// exist; `oracle` decides what a newly reviewed candidate scores, so a test can make expansion
// succeed or fail on purpose without a model.
const world = (beats, oracle = () => true) => {
  const verdicts = {};
  const pools = new Map();
  const calls = [];
  for (const beat of beats) {
    pools.set(beat.name, beat.pool);
    verdicts[beat.name] = beat.pool
      .filter((c) => c.verdict)
      .map((c) => ({ id: c.id, contentHash: c.hash, weighted: c.verdict === "pass" ? 90 : 20, passesFloor: c.verdict === "pass", passesTolerance: c.verdict === "pass", scorecard: { semantic: c.verdict === "pass" ? 9 : 2 } }));
  }
  const names = beats.map((b) => b.name);
  return {
    calls,
    verdicts,
    solve: () => {
      const graph = semanticPassGraph(verdicts, names);
      const schedulable = graph.filter((b) => b.eligible.length);
      return { graph, schedulable, assignment: assignGlobally(schedulable) };
    },
    poolOf: (name) => classifyCandidates({
      pool: (pools.get(name) || []).map((c) => ({ id: c.id, relevanceScore: c.relevance })),
      verdicts: verdicts[name] || [],
      ineligible: new Map((pools.get(name) || []).filter((c) => c.ineligible).map((c) => [c.id, c.ineligible])),
      isMaterialized: (c) => !(pools.get(name) || []).find((x) => x.id === c.id)?.unmaterialized,
    }),
    reviewedCountOf: (name) => (verdicts[name] || []).length,
    reviewPair: (exposure) => {
      const c = (pools.get(exposure.beat) || []).find((x) => x.id === exposure.candidateId);
      // Mirrors the driver: a pair with no review material is REQUESTED, not judged. No verdict is
      // produced and no remote call is made.
      if (exposure.materializationRequired) { calls.push(`materialize:${exposure.beat}<-${exposure.candidateId}`); return; }
      calls.push(`${exposure.beat}<-${exposure.candidateId}`);
      const passed = oracle(exposure);
      verdicts[exposure.beat] = [...(verdicts[exposure.beat] || []), {
        id: c.id, contentHash: c.hash, weighted: passed ? 88 : 15,
        passesFloor: passed, passesTolerance: passed, scorecard: { semantic: passed ? 9 : 2 },
      }];
    },
  };
};

// ---------------------------------------------------------------- candidate states

check("a candidate nobody judged is UNREVIEWED_ELIGIBLE, never a pass", () => {
  const states = classifyCandidates({
    pool: [{ id: "passed", relevanceScore: 40 }, { id: "failed", relevanceScore: 40 }, { id: "fresh", relevanceScore: 40 }, { id: "unusable", relevanceScore: 40 }],
    verdicts: [
      { id: "passed", contentHash: "sha256:a", weighted: 90, passesFloor: true, passesTolerance: true },
      { id: "failed", contentHash: "sha256:b", weighted: 20, passesFloor: false, passesTolerance: false },
    ],
    ineligible: new Map([["unusable", "rights not usable: none recorded"]]),
  });
  const by = Object.fromEntries(states.map((s) => [s.id, s.state]));
  assert.equal(by.passed, CANDIDATE_STATE.REVIEWED_PASS);
  assert.equal(by.failed, CANDIDATE_STATE.REVIEWED_FAIL);
  assert.equal(by.fresh, CANDIDATE_STATE.UNREVIEWED_ELIGIBLE);
  assert.equal(by.unusable, CANDIDATE_STATE.DETERMINISTICALLY_INELIGIBLE);
});

check("a candidate with no review artifact is unmaterialized, NOT deterministically ineligible", () => {
  // The circularity this pins: strips are only made for shortlisted candidates, so treating a
  // missing strip as ineligibility made everything outside the initial K permanently unreachable
  // by the very frontier that exists to look past the initial K.
  const states = classifyCandidates({
    pool: [{ id: "nostrip", relevanceScore: 50 }, { id: "hasstrip", relevanceScore: 50 }],
    verdicts: [],
    isMaterialized: (c) => c.id === "hasstrip",
  });
  const by = Object.fromEntries(states.map((s) => [s.id, s]));
  assert.equal(by.nostrip.state, CANDIDATE_STATE.UNMATERIALIZED_ELIGIBLE);
  assert.equal(by.nostrip.materializationRequired, true);
  assert.equal(by.hasstrip.state, CANDIDATE_STATE.UNREVIEWED_ELIGIBLE);
  assert.equal(by.hasstrip.materializationRequired, false);
});

check("a candidate strips genuinely REFUSED stays deterministically ineligible", () => {
  // The other half: "never offered a strip" and "we tried and the media is unusable" are different
  // facts, and only the first is a state the frontier may resolve by spending.
  const [state] = classifyCandidates({
    pool: [{ id: "dead", relevanceScore: 90 }],
    ineligible: new Map([["dead", "download failed: 404"]]),
    isMaterialized: () => false,
  });
  assert.equal(state.state, CANDIDATE_STATE.DETERMINISTICALLY_INELIGIBLE);
});

check("an unmaterialized candidate is selectable by the frontier and flagged for materialization", () => {
  const plan = planExpansion({
    bindingBeats: [{ beat: "b1", deadEndCount: 1, contestedHashes: [] }],
    pools: new Map([["b1", [
      { id: "fresh", state: CANDIDATE_STATE.UNMATERIALIZED_ELIGIBLE, relevance: 50, materializationRequired: true },
    ]]]),
    reviewedCounts: new Map([["b1", 3]]),
  });
  assert.equal(plan.status, FRONTIER_STATUS.EXPANDABLE);
  assert.equal(plan.exposures[0].candidateId, "fresh");
  assert.equal(plan.exposures[0].materializationRequired, true);
});

check("a tolerant-tier verdict counts as reviewed and passing", () => {
  const [state] = classifyCandidates({
    pool: [{ id: "ok", relevanceScore: 10 }],
    verdicts: [{ id: "ok", contentHash: "sha256:t", weighted: 60, passesFloor: false, passesTolerance: true }],
  });
  assert.equal(state.state, CANDIDATE_STATE.REVIEWED_PASS);
});

// ---------------------------------------------------------------- solver conflict evidence

check("only the beat that could place nothing is named binding", () => {
  // Two beats, one content identity between them. At MIN_REUSE_GAP 4 they are 1 apart, so exactly
  // one of them can have it. The beat that DID place a candidate was failed by its neighbour, and
  // blaming it would send the frontier shopping on somebody else's behalf.
  const verdicts = {
    b0: [{ id: "a", contentHash: "sha256:A", weighted: 90, passesFloor: true, passesTolerance: true }],
    b1: [{ id: "a", contentHash: "sha256:A", weighted: 90, passesFloor: true, passesTolerance: true }],
  };
  const result = assignGlobally(semanticPassGraph(verdicts, ["b0", "b1"]));
  assert.equal(result.status, "SEMANTIC_PASS_GRAPH_INFEASIBLE");
  assert.deepEqual(result.bindingBeats.map((b) => b.beat), ["b1"]);
  assert.equal(result.bindingBeats[0].contestedHashes[0].contentHash, "sha256:A");
});

// ---------------------------------------------------------------- expansion planning

check("a zero-relevance candidate is not promoted while in positive-relevance mode", () => {
  const plan = planExpansion({
    bindingBeats: [{ beat: "b1", deadEndCount: 1, contestedHashes: [{ contentHash: "sha256:A", refusals: 1 }] }],
    pools: new Map([["b1", [
      { id: "zero", state: CANDIDATE_STATE.UNREVIEWED_ELIGIBLE, relevance: 0 },
      { id: "some", state: CANDIDATE_STATE.UNREVIEWED_ELIGIBLE, relevance: 30 },
    ]]]),
    reviewedCounts: new Map([["b1", 1]]),
  });
  assert.equal(plan.status, FRONTIER_STATUS.EXPANDABLE);
  assert.deepEqual(plan.exposures.map((e) => e.candidateId), ["some"]);
});

check("only zero-relevance candidates left reports RELEVANCE_FILTER_BLOCKING_EXPANSION and spends nothing", () => {
  const plan = planExpansion({
    bindingBeats: [{ beat: "b1", deadEndCount: 1, contestedHashes: [] }],
    pools: new Map([["b1", [{ id: "zero", state: CANDIDATE_STATE.UNREVIEWED_ELIGIBLE, relevance: 0 }]]]),
    reviewedCounts: new Map([["b1", 3]]),
  });
  assert.equal(plan.status, FRONTIER_STATUS.RELEVANCE_BLOCKED);
  assert.equal(plan.exposures.length, 0);
  assert.equal(plan.suppressedByRelevance, 1);
});

check("nothing unreviewed left at all reports REVIEW_FRONTIER_EXHAUSTED, not a relevance block", () => {
  const plan = planExpansion({
    bindingBeats: [{ beat: "b1", deadEndCount: 1, contestedHashes: [] }],
    pools: new Map([["b1", [{ id: "done", state: CANDIDATE_STATE.REVIEWED_FAIL, relevance: 90 }]]]),
    reviewedCounts: new Map([["b1", 3]]),
  });
  assert.equal(plan.status, FRONTIER_STATUS.EXHAUSTED);
  assert.equal(plan.exposures.length, 0);
});

check("a beat already at the per-beat review cap is not expanded further", () => {
  const plan = planExpansion({
    bindingBeats: [{ beat: "b1", deadEndCount: 1, contestedHashes: [] }],
    pools: new Map([["b1", [{ id: "fresh", state: CANDIDATE_STATE.UNREVIEWED_ELIGIBLE, relevance: 90 }]]]),
    reviewedCounts: new Map([["b1", MAX_REVIEWED_PER_BEAT]]),
  });
  assert.equal(plan.status, FRONTIER_STATUS.BOUNDS_EXHAUSTED);
  assert.match(plan.bound, /per beat/);
});

check("the per-run judgement budget caps how many pairs one round may expose", () => {
  const many = Array.from({ length: MAX_NEW_JUDGMENTS + 4 }, (_, i) => ({
    beat: `b${i}`, deadEndCount: 1, contestedHashes: [],
  }));
  const plan = planExpansion({
    bindingBeats: many,
    pools: new Map(many.map((b) => [b.beat, [{ id: `${b.beat}-fresh`, state: CANDIDATE_STATE.UNREVIEWED_ELIGIBLE, relevance: 50 }]])),
    reviewedCounts: new Map(many.map((b) => [b.beat, 3])),
    spent: MAX_NEW_JUDGMENTS - 2,
  });
  assert.equal(plan.status, FRONTIER_STATUS.EXPANDABLE);
  assert.equal(plan.exposures.length, 2);
});

// ---------------------------------------------------------------- the bounded loop

await checkAsync("a feasible initial frontier triggers zero expansion and zero spend", async () => {
  const w = world([
    { name: "b0", pool: [{ id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" }, { id: "spare", hash: "sha256:S", relevance: 80 }] },
    { name: "b1", pool: [{ id: "b", hash: "sha256:B", relevance: 90, verdict: "pass" }, { id: "spare", hash: "sha256:S", relevance: 80 }] },
  ]);
  const out = await resolveByExpansion(w);
  assert.equal(out.assignment.status, "SEMANTIC_PASS_GRAPH_FEASIBLE");
  assert.equal(out.rounds, 0);
  assert.equal(out.judgments, 0);
  assert.deepEqual(w.calls, []);
});

await checkAsync("an infeasible frontier expands only the implicated beat, leaving the rest at the initial budget", async () => {
  const w = world([
    // b0 placed its candidate and was failed by its neighbour; it must not be expanded.
    { name: "b0", pool: [{ id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" }, { id: "u1", hash: "sha256:U", relevance: 50 }] },
    { name: "b1", pool: [
      { id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" },
      // Highest relevance in the pool, and already judged and failed: it must never be bought again.
      { id: "f1", hash: "sha256:F", relevance: 100, verdict: "fail" },
      { id: "u1", hash: "sha256:U", relevance: 50 },
      { id: "z1", hash: "sha256:Z", relevance: 0 },
    ] },
  ]);
  const out = await resolveByExpansion(w);
  assert.equal(out.assignment.status, "SEMANTIC_PASS_GRAPH_FEASIBLE");
  assert.deepEqual(w.calls, ["b1<-u1"], "exactly one new candidate/beat pair may be bought");
  assert.deepEqual([...out.beatsExpanded], ["b1"]);
  assert.equal(out.judgments, 1);
});

await checkAsync("expansion stops the instant the graph becomes feasible", async () => {
  const w = world([
    { name: "b0", pool: [{ id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" }] },
    { name: "b1", pool: [
      { id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" },
      { id: "u1", hash: "sha256:U", relevance: 50 },
      { id: "u2", hash: "sha256:V", relevance: 40 },
      { id: "u3", hash: "sha256:W", relevance: 30 },
    ] },
  ]);
  const out = await resolveByExpansion(w);
  assert.equal(out.rounds, 1, "u2 and u3 were still available and must not have been bought");
  assert.deepEqual(w.calls, ["b1<-u1"]);
});

await checkAsync("already-reviewed verdicts are reused across rounds, never re-bought", async () => {
  // Every newly reviewed candidate fails, so the loop keeps going until a bound stops it. The
  // candidates judged in earlier rounds must not reappear in a later one.
  const w = world([
    { name: "b0", pool: [{ id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" }] },
    { name: "b1", pool: [
      { id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" },
      { id: "u1", hash: "sha256:U", relevance: 50 },
      { id: "u2", hash: "sha256:V", relevance: 40 },
      { id: "u3", hash: "sha256:W", relevance: 30 },
      { id: "u4", hash: "sha256:X", relevance: 20 },
      { id: "u5", hash: "sha256:Y", relevance: 10 },
    ] },
  ], () => false);
  const out = await resolveByExpansion(w);
  assert.equal(new Set(w.calls).size, w.calls.length, `a pair was bought twice: ${w.calls.join(", ")}`);
  assert.equal(out.assignment.status, "SEMANTIC_PASS_GRAPH_INFEASIBLE");
});

await checkAsync("an unrelievable conflict exhausts its bounds and stops with an explicit blocked status", async () => {
  const w = world([
    { name: "b0", pool: [{ id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" }] },
    { name: "b1", pool: [
      { id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" },
      ...Array.from({ length: 8 }, (_, i) => ({ id: `u${i}`, hash: `sha256:U${i}`, relevance: 50 - i })),
    ] },
  ], () => false);
  const out = await resolveByExpansion(w);
  assert.equal(out.rounds, MAX_EXPANSION_ROUNDS);
  assert.equal(out.frontier.status, FRONTIER_STATUS.BOUNDS_EXHAUSTED);
  assert.ok(out.judgments <= MAX_NEW_JUDGMENTS, `spent ${out.judgments}, bound ${MAX_NEW_JUDGMENTS}`);
  assert.notEqual(out.assignment.status, "SEMANTIC_PASS_GRAPH_FEASIBLE", "a blocked frontier must never report a schedulable video");
});

await checkAsync("a conflict whose only remaining candidates score zero relevance stops for diagnosis, unexpanded", async () => {
  const w = world([
    { name: "b0", pool: [{ id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" }] },
    { name: "b1", pool: [
      { id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" },
      { id: "z1", hash: "sha256:Z", relevance: 0 },
      { id: "z2", hash: "sha256:Y", relevance: 0 },
    ] },
  ]);
  const out = await resolveByExpansion(w);
  assert.equal(out.frontier.status, FRONTIER_STATUS.RELEVANCE_BLOCKED);
  assert.deepEqual(w.calls, [], "zero-relevance candidates must not be bought without a deliberate decision");
  assert.notEqual(out.assignment.status, "SEMANTIC_PASS_GRAPH_FEASIBLE");
});

await checkAsync("a materialization-only round hands back instead of spinning, and materializes only the selected pair", async () => {
  const w = world([
    { name: "b0", pool: [{ id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" }] },
    { name: "b1", pool: [
      { id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" },
      { id: "u1", hash: "sha256:U", relevance: 50, unmaterialized: true },
      { id: "u2", hash: "sha256:V", relevance: 40, unmaterialized: true },
      { id: "u3", hash: "sha256:W", relevance: 30, unmaterialized: true },
    ] },
  ]);
  const out = await resolveByExpansion(w);
  assert.deepEqual(w.calls, ["materialize:b1<-u1"], "only the conflict-selected pair may be materialized");
  assert.equal(out.rounds, 1, "asking for media twice for the same unchanged conflict is wasted work");
  assert.equal(out.judgments, 1);
});

await checkAsync("a deterministically ineligible candidate is never offered, however relevant it looks", async () => {
  const w = world([
    { name: "b0", pool: [{ id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" }] },
    { name: "b1", pool: [
      { id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" },
      { id: "norights", hash: "sha256:N", relevance: 100, ineligible: "rights not usable: none recorded" },
      { id: "u1", hash: "sha256:U", relevance: 50 },
    ] },
  ]);
  const out = await resolveByExpansion(w);
  assert.deepEqual(w.calls, ["b1<-u1"]);
  assert.equal(out.assignment.status, "SEMANTIC_PASS_GRAPH_FEASIBLE");
});

console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
