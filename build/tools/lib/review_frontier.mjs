// BOUNDED CONFLICT-DIRECTED REVIEW FRONTIER (2026-08-08).
//
// WHAT PROBLEM THIS SOLVES. Semantic review costs real money per candidate/beat pair, so the
// pipeline reviews a fixed K candidates per beat. That budget is a guess made BEFORE anything is
// known about the whole-video assignment, and it was proven wrong live: with K=3 the reviewed
// candidates for nine beats all collapsed onto three content identities, MAX_ASSET_REUSE refused the
// video, and seven perfectly eligible candidates per beat sat unreviewed in a candidate pool that
// had already been fetched and materialized. The corpus was fine. The review budget was in the
// wrong place. Raising K globally would fix it by paying for ~26 x 2 extra judgements, almost all
// of them on beats that were never in conflict.
//
// THE FIX. Keep K as the INITIAL budget, then let the solver's own contradiction say where more
// information is worth buying. Expand only the beats the assignment search genuinely dead-ended on,
// one candidate at a time, recompute, and stop the instant the graph goes feasible.
//
// WHAT THIS FILE IS NOT. It does not decide the edit and it does not judge media. It decides only
// what is worth paying to review next. The winner among reviewed candidates remains the global
// selector's call (lib/selection_graph.mjs), which alone enforces reuse and gap on content identity.
//
// UNREVIEWED IS NOT A PASS. A candidate nobody has judged is not an edge in the semantic-pass graph;
// it is a place review budget could be spent. Conflating those two would let an unjudged candidate
// into a finished video, which is the entire failure this pipeline's review stage exists to prevent.

/** Every state a candidate can be in with respect to the review frontier. Kept explicit rather than
 *  implied by the presence of a verdict, because "no verdict" has two very different meanings --
 *  never offered, and offered but deterministically unusable -- and only one of them is buyable. */
export const CANDIDATE_STATE = {
  REVIEWED_PASS: "REVIEWED_PASS",
  REVIEWED_FAIL: "REVIEWED_FAIL",
  REVIEW_ATTEMPTED_NO_VERDICT: "REVIEW_ATTEMPTED_NO_VERDICT",
  UNREVIEWED_ELIGIBLE: "UNREVIEWED_ELIGIBLE",
  // NOT THE SAME AS INELIGIBLE (2026-08-08). "No strip on disk" was classified as deterministic
  // ineligibility, which is circular: strips are only made for shortlisted candidates, so a
  // candidate outside the initial K could never be materialized, therefore never reviewed,
  // therefore permanently invisible to a frontier whose whole purpose is to look past the initial
  // K. Missing review material is a state to resolve, not a verdict on the candidate.
  UNMATERIALIZED_ELIGIBLE: "UNMATERIALIZED_ELIGIBLE",
  DETERMINISTICALLY_INELIGIBLE: "DETERMINISTICALLY_INELIGIBLE",
};

/** The states a review budget can actually be spent on. Both are "eligible and unjudged"; they
 *  differ only in whether the media has been fetched into review form yet. */
export const BUYABLE_STATES = new Set([CANDIDATE_STATE.UNREVIEWED_ELIGIBLE, CANDIDATE_STATE.UNMATERIALIZED_ELIGIBLE]);

/** Outcomes of asking "can more review budget help?". Separated because they demand different human
 *  responses: expandable means keep going, exhausted means buy media, relevance-blocked means the
 *  lexical scorer is hiding candidates and that is a defect to diagnose -- never a licence to widen. */
export const FRONTIER_STATUS = {
  EXPANDABLE: "REVIEWED_FRONTIER_INFEASIBLE_BUT_EXPANDABLE",
  RELEVANCE_BLOCKED: "RELEVANCE_FILTER_BLOCKING_EXPANSION",
  EXHAUSTED: "REVIEW_FRONTIER_EXHAUSTED",
  BOUNDS_EXHAUSTED: "REVIEW_FRONTIER_BOUNDS_EXHAUSTED",
};

export const EXPANSION_REQUEST_STATE = Object.freeze({STALE:"STALE",CURRENT:"CURRENT",INVALID_CURRENT:"INVALID_CURRENT"});

// Exact sparse review runs must not turn untouched beats into semantic failures. They remain
// eligible for a later bounded work order outside the current review frontier.
export function sparseReviewScopeContains(name, {frontierOnly = false, reviewNames = []} = {}) {
  return !frontierOnly || new Set(reviewNames).has(name);
}

// Batch identity is checked first because a request for a superseded batch is inert: none of its
// pairs can be materialized. Episode/schema identity remains mandatory for an exact-current request,
// where accepting a blank or foreign episode could actually cross the production boundary.
export function classifyExpansionRequest({request,batchHash,episode}){
  if(!request||request.batchHash!==batchHash)return {state:EXPANSION_REQUEST_STATE.STALE};
  const requestEpisode=String(request.episode||"").toUpperCase(),batchEpisode=String(episode||"").toUpperCase();
  if(!requestEpisode||(batchEpisode&&requestEpisode!==batchEpisode))return {state:EXPANSION_REQUEST_STATE.INVALID_CURRENT,reason:`episode ${JSON.stringify(request?.episode??"")} does not match ${JSON.stringify(episode??"")}`};
  if(request.schemaVersion!==1||!Array.isArray(request.pairs))return {state:EXPANSION_REQUEST_STATE.INVALID_CURRENT,reason:"schemaVersion 1 with pairs[] is required"};
  return {state:EXPANSION_REQUEST_STATE.CURRENT};
}

// BOUNDS ARE NOT OPTIONAL. An unbounded expansion loop is an unbounded bill, and a search that keeps
// widening until something works is the same failure as a retry loop that keeps trying until the
// error goes away. Each bound is a separate question: how many times may we reconsider, how deep may
// any one beat go, and how much may a single run spend in total.
import fs from "node:fs";
import path from "node:path";
import { MAX_ASSET_REUSE } from "./review.mjs";

// Owned by build/config/media_review_policy.json so every review-cost input sits in one policy file
// rather than as literals spread through reviewer code. Env vars still override for diagnosis.
const POLICY = (() => {
  const fallback = {initialReviewBudgetPerBeat: 3, maxExpansionRounds: 3, maxReviewedPerBeat: 6, maxNewJudgmentsPerRun: 12};
  try {
    const file = path.join(process.cwd(), "build", "config", "media_review_policy.json");
    const loaded = JSON.parse(fs.readFileSync(file, "utf8"));
    // Fail closed on a malformed value rather than silently reverting to an unbounded-feeling default.
    for (const key of Object.keys(fallback)) {
      const value = Number(loaded[key]);
      if (!Number.isFinite(value) || value < 1) throw new Error(`media_review_policy.json: ${key} must be a positive number, got ${JSON.stringify(loaded[key])}`);
    }
    return loaded;
  } catch (error) {
    if (error instanceof Error && /media_review_policy\.json:/.test(error.message)) throw error;
    return fallback;
  }
})();

// THE INITIAL REVIEW BUDGET IS NOT THE RESERVOIR WIDTH (2026-08-08).
//
// It used to be, by omission: llm_review_media.mjs scored every materialized shortlisted candidate
// before the solver had said anything, so "K" was whatever the shortlist happened to be. Measured on
// the accepted fixture run: 170 judgements across 26 beats (6.5/beat) with ZERO adaptive expansions.
// The frontier below cannot control spend when it sits downstream of a stage that has already bought
// everything the frontier could later expand into -- and the narrow-shortlist era only looked
// correct because cross-beat claiming was starving beats down to three candidates by accident.
//
// Four concepts, deliberately independent: the deterministic candidate pool, the review reservoir
// (shortlist), the ACTIVE semantic frontier, and the final selection. This value governs only the
// third.
export const INITIAL_REVIEW_BUDGET_PER_BEAT = Number(process.env.INITIAL_REVIEW_BUDGET || POLICY.initialReviewBudgetPerBeat);
export const MAX_EXPANSION_ROUNDS = Number(process.env.REVIEW_FRONTIER_MAX_ROUNDS || POLICY.maxExpansionRounds);
export const MAX_REVIEWED_PER_BEAT = Number(process.env.REVIEW_FRONTIER_MAX_PER_BEAT || POLICY.maxReviewedPerBeat);
export const MAX_NEW_JUDGMENTS = Number(process.env.REVIEW_FRONTIER_MAX_JUDGMENTS || POLICY.maxNewJudgmentsPerRun);

// FRONTIER MEMBERSHIP IS NOT CACHE AVAILABILITY (2026-08-08).
//
// The verdict ledger persists across runs, so a reservoir candidate the current run never activated
// can still have a perfectly valid historical PASS sitting on disk. Letting that verdict into the
// current semantic-pass graph would honour the new budget in remote calls while quietly restoring
// the old fan-out in DECISIONS -- the selector would again be choosing among all 6-7, just for free.
// A cached verdict makes an ACTIVATED candidate cost nothing. It never activates one.
export function activatedVerdicts(verdicts = [], activatedIds) {
  if (!activatedIds) return verdicts;
  const active = activatedIds instanceof Set ? activatedIds : new Set(activatedIds);
  return verdicts.filter((v) => active.has(v.id));
}

/** Label each candidate in a beat's full deterministic pool. `verdicts` are the reviewer's own
 *  recorded judgements; `ineligible` is the model-free disqualification map (wrong media type, rights,
 *  no artifact, too short to cover the slot). `attemptedNoVerdict` is a run-local paid-attempt set: it
 *  prevents buying the same pair twice in one run without pretending a transport/no-verdict result
 *  was a semantic FAIL. A candidate is only buyable if none of those states applies. */
export function classifyCandidates({ pool = [], verdicts = [], ineligible = new Map(), attemptedNoVerdict = new Set(), isMaterialized = () => true } = {}) {
  const byId = new Map(verdicts.map((v) => [v.id, v]));
  return pool.map((c) => {
    const verdict = byId.get(c.id);
    const relevance = Number(c.relevanceScore || 0);
    if (verdict) {
      const passed = !!(verdict.passesFloor || verdict.passesTolerance);
      return {
        id: c.id,
        state: passed ? CANDIDATE_STATE.REVIEWED_PASS : CANDIDATE_STATE.REVIEWED_FAIL,
        relevance,
        contentHash: verdict.contentHash || null,
        contentIdentity: verdict.contentHash || c.contentIdentity || null,
        planningIdentity: c.planningIdentity || c.id || null,
        weighted: verdict.weighted ?? null,
      };
    }
    if (attemptedNoVerdict?.has?.(c.id)) {
      return { id: c.id, state: CANDIDATE_STATE.REVIEW_ATTEMPTED_NO_VERDICT, relevance, contentHash: null, contentIdentity: c.contentIdentity || null, planningIdentity: c.planningIdentity || c.id || null };
    }
    const reason = ineligible.get(c.id);
    if (reason) {
      return { id: c.id, state: CANDIDATE_STATE.DETERMINISTICALLY_INELIGIBLE, relevance, contentHash: null, contentIdentity: c.contentIdentity || null, planningIdentity: c.planningIdentity || c.id || null, ineligibleReason: reason };
    }
    const materialized = isMaterialized(c);
    return {
      id: c.id,
      state: materialized ? CANDIDATE_STATE.UNREVIEWED_ELIGIBLE : CANDIDATE_STATE.UNMATERIALIZED_ELIGIBLE,
      relevance,
      contentHash: null,
      // A materialized candidate can carry an artifact hash before it has been activated by the
      // review frontier.  Keeping that identity here lets conflict-directed expansion avoid
      // buying a fourth opinion on bytes the global solver already proved unusable.
      contentIdentity: c.contentIdentity || null,
      // Candidate ids are only a within-batch diversification hint, never final content proof.
      // They prevent one shared unmaterialized alias from being exposed for every binding beat in
      // the same round while the real artifact hash is still unknown.
      planningIdentity: c.planningIdentity || c.id || null,
      materializationRequired: !materialized,
    };
  });
}

/** Return whether an unreviewed candidate is already represented by a solver-blocked identity.
 *
 * Exact hashes are the normal path.  The library's stable id is derived from the first 16 hex
 * characters of the immutable file hash, so a materialized library alias can be compared safely
 * against the full artifact hash without treating a provider id or title as proof of equality.
 * Unknown identities deliberately return false: the planner must still be able to buy a candidate
 * whose bytes have not been opened yet.
 */
export function contentIdentityContested(contentIdentity, contestedHashes = []) {
  const identity = String(contentIdentity || "");
  if (!identity) return false;
  const contested = (contestedHashes || []).map((entry) => String(entry?.contentHash ?? (entry || ""))).filter(Boolean);
  if (contested.includes(identity)) return true;
  if (identity.startsWith("library:")) {
    const prefix = identity.slice("library:".length).toLowerCase();
    if (/^[0-9a-f]{8,64}$/.test(prefix)) return contested.some((hash) => /^[0-9a-f]{64}$/i.test(hash) && hash.toLowerCase().startsWith(prefix));
  }
  return false;
}

const planningKeys = (candidate) => [...new Set([candidate?.contentIdentity, candidate?.planningIdentity].map((v) => String(v || "")).filter(Boolean))];

/** Choose the smallest useful set of new candidate/beat pairs to review.
 *
 *  `bindingBeats` comes from the solver's own dead-end record, not from a demand estimate: widening
 *  a beat the search never got stuck on cannot relieve the contradiction, it just costs money.
 *
 *  `mode` is "positive" (only candidates the relevance scorer actually scored above zero) or "any".
 *  The first expansion round is always "positive": a zero relevance score is weak evidence either
 *  way -- this scorer matches whole tokens, so "cans" does not match "canned" -- but responding to
 *  that by treating every zero as reviewable would spend the budget on genuinely irrelevant media.
 *  When positive-relevance candidates run out while zero-scored eligible ones remain, that is
 *  reported as RELEVANCE_FILTER_BLOCKING_EXPANSION and handed back for diagnosis, not auto-widened. */
export function planExpansion({ bindingBeats = [], pools = new Map(), reviewedCounts = new Map(), spent = 0, round = 0, mode = "positive" } = {}) {
  if (round >= MAX_EXPANSION_ROUNDS) {
    return { status: FRONTIER_STATUS.BOUNDS_EXHAUSTED, exposures: [], bound: `expansion rounds (${MAX_EXPANSION_ROUNDS})` };
  }
  const remainingBudget = MAX_NEW_JUDGMENTS - spent;
  if (remainingBudget <= 0) {
    return { status: FRONTIER_STATUS.BOUNDS_EXHAUSTED, exposures: [], bound: `new judgements per run (${MAX_NEW_JUDGMENTS})` };
  }

  const exposures = [];
  const plannedIdentityUses = new Map();
  let suppressedByRelevance = 0;
  let suppressedByPerBeatCap = 0;

  for (const binding of bindingBeats) {
    const name = binding.beat;
    const reviewed = reviewedCounts.get(name) ?? 0;
    const contested = (binding.contestedHashes || []).map((h) => h.contentHash).filter(Boolean);
    const unreviewed = (pools.get(name) || []).filter((c) => BUYABLE_STATES.has(c.state));
    if (!unreviewed.length) continue;
    if (reviewed >= MAX_REVIEWED_PER_BEAT) { suppressedByPerBeatCap += unreviewed.length; continue; }

    const usable = mode === "positive" ? unreviewed.filter((c) => c.relevance > 0) : unreviewed;
    suppressedByRelevance += unreviewed.length - usable.length;
    if (!usable.length) continue;

    // CONFLICT-DIRECTED DIVERSIFICATION (2026-08-16). The old planner sorted only by lexical
    // relevance, so a library alias whose artifact hash was already blocked by MAX_ASSET_REUSE /
    // MIN_REUSE_GAP was repeatedly bought before genuinely distinct candidates. This is wasted
    // model spend and cannot change the assignment. Prefer a known-distinct identity; if every
    // candidate is contested or unknown, retain the old relevance order. Unknown bytes stay
    // buyable because absence of identity is not evidence of a collision.
    const distinct = usable.filter((candidate) => !contentIdentityContested(candidate.contentIdentity, contested));
    const identityPool = distinct.length ? distinct : usable;
    // DIVERSIFY WITHIN THE ROUND (2026-08-16). Under-reviewed beats have no solver conflict hash
    // yet, so a relevance-only pass can expose the same library alias for every beat in the batch.
    // Prefer an identity that has not already been planned up to the reuse cap; this is only a
    // review-budget ordering hint. The final content-hash assignment remains authoritative.
    const belowRoundCap = identityPool.filter((candidate) => planningKeys(candidate).every((key) => (plannedIdentityUses.get(key) || 0) < MAX_ASSET_REUSE));
    const ranked = belowRoundCap.length ? belowRoundCap : identityPool;

    // ONE PER BEAT PER ROUND. The point is the smallest frontier that could relieve the conflict --
    // the graph is recomputed after every round, so a second candidate for a beat already unblocked
    // by its first is money spent on a contradiction that no longer exists.
    const plannedUse = (candidate) => Math.max(0, ...planningKeys(candidate).map((key) => plannedIdentityUses.get(key) || 0));
    const pick = [...ranked].sort((a, b) => plannedUse(a) - plannedUse(b) || b.relevance - a.relevance || String(a.id).localeCompare(String(b.id)))[0];
    for (const key of planningKeys(pick)) plannedIdentityUses.set(key, (plannedIdentityUses.get(key) || 0) + 1);
    exposures.push({
      beat: name,
      candidateId: pick.id,
      relevance: pick.relevance,
      // Honest about what is and is not known: content identity is only established by opening the
      // media during review, so before that this can describe the conflict but not promise relief.
      relief: (contested.size
        ? `the ${contested.size} content ${contested.size === 1 ? "identity" : "identities"} currently eligible here were refused by the reuse cap or the minimum gap; this candidate has not been judged, so it is a distinct source of a possible edge rather than a fourth claim on the same bytes`
        : "every reviewed candidate for this beat failed the semantic floors, so the beat has no edge at all and only a new judgement can give it one")
        + (mode === "positive" ? "" : "; it scores zero lexical relevance, which ranks it last but says nothing about whether it satisfies the beat -- the semantic reviewer decides that"),
      priorVerdict: false,
      remoteCallRequired: true,
      // Materialize ONLY what the conflict selected. Fetching every candidate eagerly would trade
      // one avoidable cost for a larger one, on beats that were never in conflict.
      materializationRequired: !!pick.materializationRequired,
      state: pick.state,
      deadEndCount: binding.deadEndCount ?? null,
      // Which expansion tier bought this judgement. Tier 2 means the lexical signal had nothing left
      // to offer for this beat and the semantic reviewer is being asked the question directly.
      tier: mode === "positive" ? 1 : 2,
    });
    if (exposures.length >= remainingBudget) break;
  }

  if (exposures.length) return { status: FRONTIER_STATUS.EXPANDABLE, exposures, mode, round };
  if (suppressedByRelevance) {
    return {
      status: FRONTIER_STATUS.RELEVANCE_BLOCKED,
      exposures: [],
      suppressedByRelevance,
      reason: `every remaining unreviewed eligible candidate on the binding beats scores zero relevance; ${suppressedByRelevance} candidate/beat pair(s) are being withheld from review by the lexical relevance filter, not by a judgement that they are unsuitable`,
    };
  }
  if (suppressedByPerBeatCap) {
    return { status: FRONTIER_STATUS.BOUNDS_EXHAUSTED, exposures: [], bound: `reviewed candidates per beat (${MAX_REVIEWED_PER_BEAT})` };
  }
  return { status: FRONTIER_STATUS.EXHAUSTED, exposures: [], reason: "no unreviewed deterministically-eligible candidate remains on any binding beat" };
}

/** The bounded loop: solve, and while the whole-video assignment is refused, buy the smallest set of
 *  judgements that could relieve the solver's own dead-ends, then solve again.
 *
 *  The caller supplies the four things that touch the outside world -- `solve` (assignment),
 *  `poolOf` (classified candidates), `reviewedCountOf`, and `reviewPair` (the paid call) -- so the
 *  control flow itself stays deterministic and testable without a model or a network.
 *
 *  It stops the INSTANT the graph is feasible. Continuing to widen a video that can already be cut
 *  is spending on a contradiction that no longer exists. */
// TIER 2: ZERO LEXICAL RELEVANCE IS A RANKING SIGNAL, NOT AN ELIGIBILITY GATE (2026-08-08).
//
// Tier 1 spends on positive-relevance candidates first -- that ordering is sound and unchanged.
// What was not defensible is stopping there. Measured on the accepted fixture assignment: 8 of 24
// selected picks scored lexical relevance 0, and the semantic reviewer graded those 96.3, 86.3 and
// 80.5. A zero score plainly does not predict a semantic refusal on this corpus, so using it as a
// HARD gate withheld six candidate/beat pairs on binding conflict beats that the reviewer would very
// likely have passed -- leaving the frontier unable to relieve the exact conflict it exists for.
//
// Tier 2 changes what may be ASKED, never what may be CONCLUDED. A zero-relevance candidate becomes
// UNREVIEWED_ELIGIBLE -> semantic review -> PASS or FAIL like any other. It never becomes an edge in
// the semantic-pass graph because scheduling needed one. It fires only when tier 1 is exhausted on a
// beat the solver itself named as binding, only for candidates already inside the deterministic
// reservoir that clear every real eligibility gate, and only within the existing round/per-beat/
// per-run bounds. Everything the lexical scorer does elsewhere is untouched.
export async function resolveByExpansion({ solve, poolOf, reviewedCountOf, reviewPair, onRound, mode = "positive" }) {
  let state = await solve();
  let rounds = 0;
  let judgments = 0;
  const beatsExpanded = new Set();
  let frontier = null;

  while (state.assignment.status !== "SEMANTIC_PASS_GRAPH_FEASIBLE") {
    const bindingBeats = state.assignment.bindingBeats || [];
    // No dead-end record means the refusal is not a scheduling conflict this loop can relieve --
    // an unproven search, or a graph with nothing in it. Widening would be guessing.
    if (!bindingBeats.length) break;
    const pools = new Map();
    const reviewedCounts = new Map();
    for (const b of bindingBeats) {
      pools.set(b.beat, await poolOf(b.beat));
      reviewedCounts.set(b.beat, await reviewedCountOf(b.beat));
    }
    frontier = planExpansion({ bindingBeats, pools, reviewedCounts, spent: judgments, round: rounds, mode });
    // Escalate to tier 2 ONLY on the specific refusal that says the lexical filter -- not a
    // judgement, not a bound, not an empty pool -- is what is withholding the remaining candidates.
    // Every other non-expandable status still ends the loop exactly as before.
    if (frontier.status === FRONTIER_STATUS.RELEVANCE_BLOCKED && mode === "positive") {
      frontier = planExpansion({ bindingBeats, pools, reviewedCounts, spent: judgments, round: rounds, mode: "any" });
    }
    if (frontier.status !== FRONTIER_STATUS.EXPANDABLE) break;

    await onRound?.({ round: rounds + 1, frontier, judgmentsSpent: judgments });
    let semanticAttemptsThisRound = 0;
    for (const exposure of frontier.exposures) {
      try {
        await reviewPair(exposure);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`adaptive review pair ${exposure.beat}/${exposure.candidateId} failed: ${detail}`, {cause: error});
      }
      // Materialization is preparation for a later semantic judgement, not a judgement itself.
      // Charging it here consumed both the per-run judgement budget and a completed expansion round,
      // then the exact S14->S15 sparse child froze widening before the newly produced bytes could
      // participate in an ordinary full-graph solve. Transport/no-verdict attempts still count:
      // they crossed the reviewer boundary and deliberately retain the existing accounting.
      if (!exposure.materializationRequired) {
        judgments += 1;
        semanticAttemptsThisRound += 1;
        beatsExpanded.add(exposure.beat);
      }
    }
    if (semanticAttemptsThisRound > 0) rounds += 1;
    // A materialization-only frontier cannot change the graph inside this process. Hand the exact
    // request back to S14 without spending semantic budget; a fresh ordinary S15 invocation may
    // continue the bounded frontier only after the sealed sparse review consumes those bytes.
    if (frontier.exposures.every((e) => e.materializationRequired)) break;
    state = await solve();
  }
  return { ...state, rounds, judgments, beatsExpanded, frontier };
}
