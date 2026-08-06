// STRUCTURE ENVELOPE (2026-08-06). The reconciliation core described in STRUCTURE_INTELLIGENCE.md.
//
// WHAT THIS REPLACES. production/FORMAT_DNA.json prescribes structural POSITIONS -- re-hook-one at
// 38-43% of runtime, re-hook-two at 72-78% -- so every episode of every length puts its turning
// points at the same fractions regardless of where its story actually turns. A script whose real
// reversal lands at 55% either gets a manufactured re-hook at 40% that the narration cannot
// support, or buries its real reversal under a section boundary that belongs somewhere else.
//
// THE INVERSION. An envelope CONSTRAINS; the script DECIDES. A proposed turn that falls inside the
// tolerated range is accepted exactly where the script put it -- never snapped to the middle of the
// range. Snapping to a median is how you produce the median video, and it is the same templating
// with extra steps.
//
// THE RULE THAT MATTERS MOST: an envelope position with no script turn near it is reported as a
// SCRIPT NOTE, never filled. A re-hook with no narrative event behind it is exactly the filler this
// module exists to remove. Nothing here may invent a beat.

/** A position is expressed as a fraction of total runtime, 0..1. */
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const isNum = (v) => Number.isFinite(v);

/**
 * Build an envelope from a distribution of observed positions.
 * Distributions, not single values: the useful question is what range this audience tolerates,
 * not what one good video happened to do.
 *
 * @param {number[]} samples observed positions (fractions of runtime)
 * @param {object}   [options]
 * @param {number}   [options.minSample=8] below this the distribution is not trustworthy
 * @returns {{p25:number,p50:number,p75:number,n:number,confidence:"high"|"low"}|null}
 */
export function envelopeFrom(samples, { minSample = 8 } = {}) {
  const values = (samples || []).filter(isNum).map(clamp01).sort((a, b) => a - b);
  if (!values.length) return null;
  const at = (q) => {
    const idx = (values.length - 1) * q;
    const lo = Math.floor(idx), hi = Math.ceil(idx);
    return lo === hi ? values[lo] : values[lo] + (values[hi] - values[lo]) * (idx - lo);
  };
  return {
    p25: Number(at(0.25).toFixed(4)),
    p50: Number(at(0.5).toFixed(4)),
    p75: Number(at(0.75).toFixed(4)),
    n: values.length,
    // Below the minimum sample the numbers still compute but must not be presented as measured.
    // Every decision made against a low-confidence envelope carries that label downstream, so a
    // thin sample shows up in the run summary instead of passing silently as evidence.
    confidence: values.length >= minSample ? "high" : "low",
  };
}

/**
 * Reconcile one section: the script proposes, the envelope constrains.
 *
 * @param {object} section
 * @param {string} section.id
 * @param {number} [section.proposedAt]  the script's own turn position, if it has one here
 * @param {string} [section.proposedBecause] the narrative evidence behind that position
 * @param {object} [section.envelope]    envelopeFrom() result, or null when unmeasured
 * @param {object} [section.constraint]  hard floor/ceiling that protects the format
 * @returns {object} a resolved section carrying its position AND why it is there
 */
export function reconcileSection({ id, proposedAt, proposedBecause, envelope, constraint }) {
  const floor = isNum(constraint?.minFraction) ? constraint.minFraction : 0;
  const ceiling = isNum(constraint?.maxFraction) ? constraint.maxFraction : 1;

  // No script proposal. This is the case the old model got wrong: it filled the slot. We report it.
  if (!isNum(proposedAt)) {
    return {
      id,
      position: null,
      status: "unfilled",
      because: envelope
        ? `the niche sustains this section around ${(envelope.p50 * 100).toFixed(0)}% (n=${envelope.n}, ${envelope.confidence} confidence), but the script offers no narrative turn there`
        : "no script turn here and no measured envelope to compare against",
      scriptNote: `${id}: consider whether the script wants a genuine turn here. Do not manufacture one — a beat with no narrative event behind it is filler.`,
      evidenceConfidence: envelope?.confidence ?? "none",
    };
  }

  const at = clamp01(proposedAt);

  // Hard constraints protect the format itself (a cold open cannot be 90 seconds). These are the
  // only positions that ever move, and moving one is reported, not silent.
  if (at < floor || at > ceiling) {
    const clamped = Math.min(ceiling, Math.max(floor, at));
    return {
      id,
      position: Number(clamped.toFixed(4)),
      status: "clamped",
      because: `script proposed ${(at * 100).toFixed(1)}% (${proposedBecause || "no reason recorded"}), outside the format's hard ${(floor * 100).toFixed(0)}-${(ceiling * 100).toFixed(0)}% bound; moved to ${(clamped * 100).toFixed(1)}%`,
      movedFrom: Number(at.toFixed(4)),
      evidenceConfidence: envelope?.confidence ?? "none",
    };
  }

  // No envelope to check against: the script's position stands on its own. Unmeasured is not a
  // reason to override a real narrative turn.
  if (!envelope) {
    return {
      id,
      position: Number(at.toFixed(4)),
      status: "accepted",
      because: `${proposedBecause || "script turn"}; no measured envelope for this niche yet, so the script's own position stands`,
      evidenceConfidence: "none",
    };
  }

  // Inside the tolerated range: accept AS PROPOSED. Not nudged, not averaged.
  if (at >= envelope.p25 && at <= envelope.p75) {
    return {
      id,
      position: Number(at.toFixed(4)),
      status: "accepted",
      because: `${proposedBecause || "script turn"}; sits inside the niche's p25-p75 (${(envelope.p25 * 100).toFixed(0)}-${(envelope.p75 * 100).toFixed(0)}%, n=${envelope.n})`,
      evidenceConfidence: envelope.confidence,
    };
  }

  // Outside the envelope but inside the format bounds. Kept, and flagged with the size of the
  // deviation. Being unusual is not being wrong -- an outlier position is how a channel stops
  // looking like its own back catalogue -- but it should be a visible choice, not an accident.
  const edge = at < envelope.p25 ? envelope.p25 : envelope.p75;
  return {
    id,
    position: Number(at.toFixed(4)),
    status: "outside-envelope",
    because: `${proposedBecause || "script turn"}; ${(Math.abs(at - edge) * 100).toFixed(1)} points ${at < envelope.p25 ? "earlier" : "later"} than the niche's p${at < envelope.p25 ? "25" : "75"} (n=${envelope.n}, ${envelope.confidence} confidence). Kept — the script's turn is real.`,
    deviation: Number((at - edge).toFixed(4)),
    evidenceConfidence: envelope.confidence,
  };
}

/**
 * Reconcile a whole episode's sections and report on the result as a set.
 * Ordering is checked here rather than per-section: two individually-valid positions can still be
 * out of order, which no single-section check can see.
 */
export function reconcileStructure(sections) {
  const resolved = (sections || []).map(reconcileSection);
  const placed = resolved.filter((s) => isNum(s.position));
  const problems = [];

  for (let i = 1; i < placed.length; i++) {
    if (placed[i].position < placed[i - 1].position) {
      problems.push(`${placed[i].id} resolves to ${(placed[i].position * 100).toFixed(1)}%, before ${placed[i - 1].id} at ${(placed[i - 1].position * 100).toFixed(1)}% — sections may not overlap or invert`);
    }
  }
  return {
    sections: resolved,
    problems,
    unfilled: resolved.filter((s) => s.status === "unfilled").map((s) => s.id),
    scriptNotes: resolved.filter((s) => s.scriptNote).map((s) => s.scriptNote),
    lowConfidence: resolved.filter((s) => s.evidenceConfidence === "low").map((s) => s.id),
  };
}
