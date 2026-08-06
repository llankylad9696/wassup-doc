// SCRIPT SHAPE (2026-08-06). Step 2 of STRUCTURE_INTELLIGENCE.md: measure where THIS story
// actually turns, so plan_structure.mjs has a real proposal to reconcile against the envelope.
//
// WHAT CHANGED AND WHY. plan_structure.mjs shipped with an inline regex scan over narration: a
// beat was a "turn" if it contained the word "but", or a question mark, or three claims. That is a
// keyword count wearing the costume of narrative analysis. It cannot see a question being ANSWERED
// three beats later, it cannot see a stat contradicting an earlier stat, and its fixed "3 claims"
// threshold marks every beat in a claim-dense episode and none in a sparse one.
//
// TWO CLASSES OF SIGNAL, NEVER CONFLATED. Every signal this module emits carries a `method`:
//
//   method: "structured"  -- derived from the typed `claims` block. These are DATA. A stat that
//                            contradicts an earlier stat on the same label is a fact about the
//                            script, not an opinion about it.
//   method: "lexical"     -- derived from the narration prose. These are HEURISTICS. Useful, and
//                            wrong often enough that they must never be presented as measurement.
//
// Downstream weighting leans on `structured`; the artifact reports the split so a plan built
// entirely out of lexical guesses is visible as such rather than passing as evidence.
//
// WHAT THIS WILL NOT DO: invent a turn. A script with two genuine turns yields two. The envelope
// layer is what notices an unfilled position, and it reports it (see structure_envelope.mjs).

import { CLAIM_SPECS } from "./claims_schema.mjs";

/** Words carrying no topical signal — excluded before any overlap comparison. */
const STOPWORDS = new Set(("a an the and or but if then than that this these those of in on at to for with from by as is are was were be been being it its" +
  " they them their we our you your he she his her i not no do does did have has had will would can could should may might must" +
  " about into over under after before while when where what which who whom how why so such just only also very more most other some any").split(" "));

/** Narration reversal markers. Lexical: a heuristic, and labelled as one. */
const REVERSAL = /\b(but|however|except|turns out|in fact|actually|the problem is|here'?s the catch|despite|although|instead|yet again|on the contrary)\b/i;

/** Deliberately small and deliberately blunt. A bigger lexicon would not make this measurement. */
const POLARITY = {
  positive: new Set("best safe clean healthy fresh good great excellent trusted recommended improved wins winner passed approved reliable".split(" ")),
  negative: new Set("worst unsafe dirty unhealthy stale bad terrible poor recalled banned warning failed rejected contaminated risk danger avoid".split(" ")),
};

const tokens = (text) => String(text || "").toLowerCase().match(/[a-z][a-z'-]+/g) || [];
const contentTerms = (text) => new Set(tokens(text).filter((w) => w.length > 3 && !STOPWORDS.has(w)));

/** Jaccard overlap of content terms. Used only to PAIR beats, never to score quality. */
function termOverlap(a, b) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  return shared / (a.size + b.size - shared);
}

/**
 * Count claims on a beat, separating cited from uncited.
 * SCRIPT_RESEARCH_CONTRACT.md: "An uncited structured claim is invalid and must be rejected."
 * This module does not reject it — audit_crossref.mjs owns that — but it must not COUNT it as
 * evidence either. An uncited claim inflating a turn's weight would let unsourced assertion move
 * the episode's structure, which is exactly the route the contract forbids.
 */
const hasSourceId = (v) => typeof v?.sourceId === "string" && v.sourceId.trim() !== "";

export function countClaims(claims) {
  const fields = Object.entries(claims || {})
    // `partsSumToWhole`, `attribution` and `sourceId` are companions/qualifiers, not claims in
    // their own right; counting them would double-count the claim they belong to.
    .filter(([key]) => !["partsSumToWhole", "attribution", "sourceId"].includes(key))
    .filter(([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && !v.length));
  let cited = 0;
  const uncitedFields = [];
  for (const [field, value] of fields) {
    // Citation requirement comes from CLAIM_SPECS, not from a second opinion held here. Fields with
    // no `cited` marker (processSteps, brands, place) are covered by the beat's own sourceIds.
    const requirement = CLAIM_SPECS[field]?.cited;
    if (!requirement) { cited++; continue; }
    const ok = requirement === "each"
      ? (Array.isArray(value) && value.length > 0 && value.every(hasSourceId))
      : (hasSourceId(value) || hasSourceId(claims));
    if (ok) cited++; else uncitedFields.push(field);
  }
  return { total: fields.length, cited, uncitedFields };
}

/**
 * Labelled numbers across the claims block, for contradiction detection.
 * The set of fields is derived from CLAIM_SPECS — any future claim field carrying a numeric `value`
 * participates automatically rather than needing to be remembered here.
 */
const NUMERIC_CLAIM_FIELDS = Object.entries(CLAIM_SPECS)
  .filter(([, spec]) => typeof spec.fields?.value === "function")
  .map(([field, spec]) => ({ field, isArray: spec.kind === "array", labelKey: spec.fields.region ? "region" : "label" }));

function labelledValues(claims) {
  const out = [];
  for (const { field, isArray, labelKey } of NUMERIC_CLAIM_FIELDS) {
    const value = claims?.[field];
    if (!value) continue;
    for (const row of isArray ? (Array.isArray(value) ? value : []) : [value]) {
      const n = Number(row?.value);
      const label = row?.[labelKey];
      if (label && Number.isFinite(n)) out.push({ label: String(label).toLowerCase().trim(), value: n });
    }
  }
  return out;
}

/**
 * Measure the script's shape.
 *
 * @param {object[]} beats               beats.json, in order
 * @param {object}   [options]
 * @param {number}   [options.unitTurnWeight=2]  weight at which a turn also starts a new narrative unit
 * @returns {object} the shape artifact — timeline, turn candidates, units, density, payoff
 * @throws {Error}   when a beat has no positive duration; every position after it would be wrong
 */
export function measureScriptShape(beats, { unitTurnWeight = 2 } = {}) {
  if (!Array.isArray(beats) || !beats.length) throw new Error("measureScriptShape: no beats");

  // ---- timeline -------------------------------------------------------------------------------
  let runtime = 0;
  const timeline = [];
  for (const beat of beats) {
    const durationSec = Number(beat.approxDurationSec ?? beat.durationSec);
    if (!(durationSec > 0)) {
      throw new Error(`beat ${beat.id ?? "(unnamed)"} has no positive duration; every position after it would be wrong`);
    }
    const claimCounts = countClaims(beat.claims);
    timeline.push({
      id: beat.id,
      startSec: runtime,
      durationSec,
      words: tokens(beat.narration).length,
      terms: contentTerms(beat.narration),
      claims: claimCounts,
      values: labelledValues(beat.claims),
      beat,
    });
    runtime += durationSec;
  }
  for (const e of timeline) e.at = Number((e.startSec / runtime).toFixed(4));

  // ---- claim density, as a distribution rather than a fixed threshold -------------------------
  // A flat ">= 3 claims" rule marks every beat of a dense episode and none of a sparse one, which
  // makes the threshold, not the script, decide where the turns are. Density is judged against
  // this episode's own mean instead.
  const perMinute = timeline.map((e) => (e.claims.cited / e.durationSec) * 60);
  const meanDensity = perMinute.reduce((a, b) => a + b, 0) / perMinute.length;
  const variance = perMinute.reduce((a, b) => a + (b - meanDensity) ** 2, 0) / perMinute.length;
  const sd = Math.sqrt(variance);
  timeline.forEach((e, i) => {
    e.claimsPerMinute = Number(perMinute[i].toFixed(2));
    e.densityZ = sd > 0 ? Number(((perMinute[i] - meanDensity) / sd).toFixed(2)) : 0;
  });

  // ---- open questions, and where they close ---------------------------------------------------
  // The retention device the profiles name is the open loop. A question is only half of one; the
  // turn is where it is ANSWERED. Pairing is by content-term overlap, which is a heuristic, so
  // both halves are labelled lexical.
  const openQuestions = [];
  for (const e of timeline) {
    const sentences = String(e.beat.narration || "").split(/(?<=[.?!])\s+/);
    for (const s of sentences) {
      if (!s.includes("?")) continue;
      const terms = contentTerms(s);
      if (terms.size >= 2) openQuestions.push({ askedBy: e.id, askedAt: e.at, terms, text: s.trim() });
    }
  }
  const closures = [];
  for (const q of openQuestions) {
    let best = null;
    for (const e of timeline) {
      if (e.at <= q.askedAt) continue;
      if (String(e.beat.narration || "").includes("?")) continue; // restating is not answering
      const overlap = termOverlap(q.terms, e.terms);
      if (overlap >= 0.2 && (!best || overlap > best.overlap)) best = { entry: e, overlap };
    }
    if (best) closures.push({ question: q, closedBy: best.entry, overlap: Number(best.overlap.toFixed(3)) });
  }

  // ---- contradictions across the typed claims block -------------------------------------------
  // STRUCTURED. A later value that materially disagrees with an earlier value on the same label is
  // the strongest turn signal available, because it is a fact about the data rather than a reading
  // of the prose.
  const contradictions = [];
  const seenValues = new Map();
  for (const e of timeline) {
    for (const { label, value } of e.values) {
      const prior = seenValues.get(label);
      if (prior && prior.value !== 0) {
        const delta = Math.abs(value - prior.value) / Math.abs(prior.value);
        if (delta >= 0.25) {
          contradictions.push({ at: e.at, beatId: e.id, label, from: prior.value, to: value, priorBeatId: prior.beatId, delta: Number(delta.toFixed(3)) });
        }
      }
      if (!prior) seenValues.set(label, { value, beatId: e.id });
    }
  }

  // ---- turn candidates ------------------------------------------------------------------------
  const candidates = [];
  for (let i = 0; i < timeline.length; i++) {
    const e = timeline[i];
    const signals = [];

    if (REVERSAL.test(e.beat.narration || "")) {
      signals.push({ kind: "reversal", method: "lexical", because: "narration reverses direction" });
    }
    for (const q of openQuestions) {
      if (q.askedBy === e.id) { signals.push({ kind: "question-open", method: "lexical", because: `opens a loop: "${q.text.slice(0, 70)}"` }); break; }
    }
    for (const c of closures) {
      if (c.closedBy.id === e.id) { signals.push({ kind: "question-closed", method: "lexical", because: `answers the loop opened at ${c.question.askedBy} (term overlap ${c.overlap})` }); break; }
    }
    if (e.densityZ >= 1 && e.claims.cited > 0) {
      signals.push({ kind: "claim-cluster", method: "structured", because: `${e.claims.cited} cited claims, ${e.densityZ} SD above this episode's mean density` });
    }
    for (const c of contradictions) {
      if (c.beatId === e.id) { signals.push({ kind: "contradiction", method: "structured", because: `"${c.label}" moves ${c.from} → ${c.to} against ${c.priorBeatId} (${(c.delta * 100).toFixed(0)}% change)` }); break; }
    }
    // Sentiment inversion between consecutive beats. Blunt lexicon, labelled accordingly.
    if (i > 0) {
      const polarity = (entry) => {
        let p = 0;
        for (const w of tokens(entry.beat.narration)) { if (POLARITY.positive.has(w)) p++; else if (POLARITY.negative.has(w)) p--; }
        return p;
      };
      const prev = polarity(timeline[i - 1]), cur = polarity(e);
      if (prev !== 0 && cur !== 0 && Math.sign(prev) !== Math.sign(cur)) {
        signals.push({ kind: "sentiment-inversion", method: "lexical", because: `tone flips ${prev > 0 ? "positive→negative" : "negative→positive"} against ${timeline[i - 1].id}` });
      }
    }

    if (!signals.length) continue;
    // Structured signals count double. Not a tuning knob — it encodes that a contradiction in the
    // cited data is better evidence of a turn than the word "but".
    const weight = signals.reduce((sum, s) => sum + (s.method === "structured" ? 2 : 1), 0);
    candidates.push({
      at: e.at, beatId: e.id, weight, signals,
      structured: signals.some((s) => s.method === "structured"),
      because: signals.map((s) => s.because).join("; "),
    });
  }

  // ---- narrative units ------------------------------------------------------------------------
  // Sections come from where the story turns hard, not from a section count. A script with four
  // natural sections gets four.
  const boundaries = new Set([0]);
  for (const c of candidates) if (c.weight >= unitTurnWeight) boundaries.add(timeline.findIndex((e) => e.id === c.beatId));
  const starts = [...boundaries].filter((i) => i >= 0).sort((a, b) => a - b);
  const units = starts.map((start, n) => {
    const end = n + 1 < starts.length ? starts[n + 1] : timeline.length;
    const slice = timeline.slice(start, end);
    const durationSec = slice.reduce((a, e) => a + e.durationSec, 0);
    const cited = slice.reduce((a, e) => a + e.claims.cited, 0);
    return {
      index: n,
      startsAtBeat: slice[0].id,
      startsAt: slice[0].at,
      beats: slice.length,
      durationSec: Number(durationSec.toFixed(2)),
      citedClaims: cited,
      // The density figure STRUCTURE_INTELLIGENCE.md asks for: dense sections need slower cuts and
      // more visual support; thin ones need either compression or a reason to exist.
      citedClaimsPer30Sec: Number(((cited / durationSec) * 30).toFixed(2)),
      because: n === 0 ? "episode opens here" : (candidates.find((c) => c.beatId === slice[0].id)?.because || "turn boundary"),
    };
  });

  // ---- payoff ---------------------------------------------------------------------------------
  // Where the promise made in the opening is actually delivered: the later beat with the strongest
  // term overlap against the opening, preferring one that also carries cited claims. Lexical, and
  // reported as null rather than guessed when nothing overlaps.
  const openingTerms = new Set();
  let openingSec = 0;
  for (const e of timeline) { if (openingSec >= 20) break; for (const t of e.terms) openingTerms.add(t); openingSec += e.durationSec; }
  const PAYOFF_MIN_OVERLAP = 0.15;
  let payoff = null, bestSeen = null;
  for (const e of timeline) {
    if (e.startSec < openingSec) continue;
    const overlap = termOverlap(openingTerms, e.terms);
    if (!bestSeen || overlap > bestSeen.overlap) bestSeen = { beatId: e.id, at: e.at, overlap: Number(overlap.toFixed(3)) };
    const score = overlap * (e.claims.cited > 0 ? 1.25 : 1);
    if (overlap >= PAYOFF_MIN_OVERLAP && (!payoff || score > payoff.score)) {
      payoff = { beatId: e.id, at: e.at, overlap: Number(overlap.toFixed(3)), citedClaims: e.claims.cited, score, method: "lexical" };
    }
  }
  if (payoff) delete payoff.score;
  // When nothing clears the threshold, record how close the best candidate came. "Not located" and
  // "located at 0.14, just under the line" are different findings about the script, and collapsing
  // them to a bare null hides which one happened. The threshold is NOT lowered to manufacture a hit.
  const payoffSearch = payoff ? null : { threshold: PAYOFF_MIN_OVERLAP, best: bestSeen };

  const uncited = timeline.filter((e) => e.claims.uncitedFields.length)
    .map((e) => ({ beatId: e.id, fields: e.claims.uncitedFields }));

  return {
    runtimeSec: Number(runtime.toFixed(2)),
    beats: timeline.length,
    timeline: timeline.map(({ terms, beat, values, ...rest }) => rest),
    turnCandidates: candidates,
    structuredTurnShare: candidates.length
      ? Number((candidates.filter((c) => c.structured).length / candidates.length).toFixed(3))
      : 0,
    units,
    openQuestions: openQuestions.map((q) => ({ askedBy: q.askedBy, askedAt: q.askedAt, text: q.text })),
    questionClosures: closures.map((c) => ({ askedBy: c.question.askedBy, closedBy: c.closedBy.id, closedAt: c.closedBy.at, overlap: c.overlap })),
    contradictions,
    payoff,
    payoffSearch,
    // A single unit spanning the whole episode is a finding, not a measurement: it means no turn
    // anywhere was strong enough to start a section. Named here so downstream reads it as the
    // diagnosis it is rather than as a one-section script.
    unitsCollapsed: units.length === 1 && timeline.length > 3
      ? `all ${timeline.length} beats fell into one narrative unit: no turn reached weight ${unitTurnWeight}. ` +
        (candidates.length
          ? `${candidates.length} weight-1 turn(s) exist, all lexical — a single "but" is not a section boundary. Authoring the typed claims block is what produces weight-2 structured turns.`
          : `no turn candidates at all.`)
      : null,
    // Surfaced, not enforced: audit_crossref.mjs rejects these. Recorded here because an uncited
    // claim was deliberately excluded from the turn weighting above, and that exclusion should be
    // visible rather than silent.
    uncitedClaimFields: uncited,
    citedClaimsPerMinute: Number(meanDensity.toFixed(2)),
  };
}

/**
 * Nearest genuine turn to a target position, within a window.
 * Absent means absent. Never the closest thing at any distance — that is how a template gets
 * filled with a beat that happens to be nearby.
 */
export function nearestTurn(candidates, target, windowFraction = 0.12) {
  const inWindow = (candidates || []).filter((c) => Math.abs(c.at - target) <= windowFraction);
  if (!inWindow.length) return null;
  return inWindow.sort((a, b) =>
    b.weight - a.weight ||
    Math.abs(a.at - target) - Math.abs(b.at - target))[0];
}
