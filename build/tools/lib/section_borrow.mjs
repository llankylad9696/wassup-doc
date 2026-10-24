// W711 item 2 / W712 (EP001 P06 2026-10-23: real share 0.3955 vs 0.55; 94 context beats designed-only although 91 sat in sections
// holding accepted real footage). A context beat is covered by its section, but never blindly: each beat keeps its own pair
// judgement. P05 judges a pair against the beat's literal shot plan (mustShow), which is right for an anchor and wrong for a context
// beat, whose footage only has to be admissible for the span. Admissibility is separated from the literal shot:
//   - the shot is fully accepted (ELIGIBLE, every usable check row PASS) for another beat in the SAME section, so its identity,
//     place, rights and media were proven once (asset understanding);
//   - this beat's own judgement raised no hard flag (wrong place, must-avoid, fabricated, overlay, watermark, graphic) and its
//     protected-context assessment violated no entity, place, era or exclusion (placement admissibility);
//   - rights and capability passed for this pair.
// The borrowed record keeps the literal verdict for audit and takes candidate-level facts (technical probe, approved source moments)
// from the home acceptance, so P10 holds stay inside footage the judge approved (W711 round 2). Anchor and designed beats never borrow.
// W713 (EP001 shadow 2026-10-23: 51 borrowed beats, 0.135 of narration, would have needed a still shown twice in its section): a shot
// is not a beat either. Inside one section (at most 45 s) a still can neither repeat (V10: a second use of an asset needs
// retention.callbackMinSpacingSec, 60 s) nor hold across beats (editorial_hold_policy.json holds video only), so a still covers one
// beat and a video as many beats as it has distinct approved moments. A borrow is granted only where a maximum matching of the
// section's beats to distinct shot slots needs it; P05 counts a context beat section-met by the same matching, so an unmatched beat
// keeps searching for a shot of its own.
import {buildCoverageSections, coverageClassOf} from "./coverage_sections.mjs";

export const SECTION_BORROW_RULE = "W712-section-context-admissible";
export const BORROW_HARD_FLAGS = Object.freeze(new Set(["wrong-place", "must-avoid", "ai-or-fabricated", "clickbait-overlay", "watermark", "graphic-content", "graphic-content-focal"]));
const PROTECTED_TERMS = Object.freeze(["entities", "places", "eras", "exclusions"]);
const GRADE_RANK = Object.freeze({IDEAL: 3, SUBSTITUTE: 2, GENERIC: 1});
const ELIGIBLE = "ELIGIBLE_FOR_EDITORIAL_REVIEW";
const rowOf = (check, type) => (check?.checks || []).find(row => row.type === type) || null;
const statusOf = (check, type) => rowOf(check, type)?.status;

/** A fully accepted home pair: the same usable-row rule P06 applies (rights/technical/relevance/capability PASS, valid observation). */
export function homeUsable(check) {
  if (check?.decision !== ELIGIBLE) return false;
  if (!["rights", "technical", "relevance", "capability"].every(type => statusOf(check, type) === "PASS")) return false;
  const gemini = rowOf(check, "gemini"), adjudication = rowOf(check, "adjudication");
  const observation = gemini?.status === "PASS" || gemini?.status === "NOT_APPLICABLE" && gemini.reason === "no mandatory observation route applies";
  const adjudicated = adjudication?.status === "PASS" || adjudication?.status === "NOT_APPLICABLE" && adjudication.reason === "no ambiguity requires editorial adjudication";
  return observation && adjudicated;
}

/** Why a rejected pair is or is not admissible for its context beat ({ok, reason}); fails closed when the evidence is missing. */
export function borrowAdmissible(check) {
  if (check?.decision !== "REJECT") return {ok: false, reason: "not-a-literal-reject"};
  if (statusOf(check, "rights") !== "PASS" || statusOf(check, "capability") !== "PASS") return {ok: false, reason: "rights-or-capability"};
  const assessment = check.visualAssessment;
  if (!assessment) return {ok: false, reason: "no-visual-assessment"};
  const hard = (assessment.flags || []).find(flag => BORROW_HARD_FLAGS.has(flag));
  if (hard) return {ok: false, reason: `hard-flag:${hard}`};
  const protectedContext = assessment.protectedContextAssessment;
  if (!protectedContext) return {ok: false, reason: "no-protected-context-assessment"};
  const violated = PROTECTED_TERMS.find(key => (protectedContext[key] || []).some(term => term?.verdict === "VIOLATED"));
  return violated ? {ok: false, reason: `violated:${violated}`} : {ok: true, reason: "admissible"};
}

/** Beats one accepted shot can cover inside a section: its distinct (non-overlapping) approved moments, else 1 (a still). */
export function shotCapacity(check) {
  const moments = (Array.isArray(check?.moments) ? check.moments : []).filter(row => Number.isSafeInteger(row?.startMs) && Number.isSafeInteger(row?.endMs) && row.endMs > row.startMs)
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const selected = [];
  for (const moment of moments) if (selected.every(prior => moment.startMs >= prior.endMs || moment.endMs <= prior.startMs)) selected.push(moment);
  return Math.max(1, selected.length);
}

/**
 * Maximum matching of beats to distinct shot slots (beats [{id, edges: [{shot, capacity, own}]}], edges in preference order). Own
 * acceptances are matched first, then borrows extend the matching. Returns Map(beatId -> edge).
 */
export function matchSectionShots(beats) {
  const capacity = new Map(), holders = new Map(), assigned = new Map(), edgesOf = new Map(beats.map(beat => [beat.id, beat.edges]));
  for (const beat of beats) for (const edge of beat.edges) capacity.set(edge.shot, Math.max(capacity.get(edge.shot) || 0, Math.max(1, Math.trunc(Number(edge.capacity)) || 1)));
  const place = (id, seen, ownOnly) => {
    for (const edge of edgesOf.get(id)) {
      if ((ownOnly && !edge.own) || seen.has(edge.shot)) continue;
      seen.add(edge.shot);
      const list = holders.get(edge.shot) || [];
      if (list.length < capacity.get(edge.shot)) { holders.set(edge.shot, [...list, id]); assigned.set(id, edge); return true; }
      for (const other of list) if (place(other, seen, ownOnly)) { holders.set(edge.shot, [...list.filter(row => row !== other), id]); assigned.set(id, edge); return true; }
    }
    return false;
  };
  for (const ownOnly of [true, false]) for (const beat of beats) if (!assigned.has(beat.id)) place(beat.id, new Set(), ownOnly);
  return assigned;
}

/**
 * W715 (EP001 P05 2026-10-24: 142 beats held real candidates but only 29 distinct shots, one still accepted for 22 beats, so P06
 * counted 0.37 of narration real while P07 could place about 0.16): episode-wide placement. A max flow beats -> (shot, section) ->
 * shot -> sink gives each beat at most one slot; per section a shot covers `capacity` beats (its distinct approved moments; a still
 * 1, so never twice in a section) and over the episode capacity + reuseMax - 1 (V10 VARIETY_ASSET_OVERUSE: distinct moments +
 * retention.exactAssetReuseMax - 1 uses; the 60 s callback spacing stays P07's check, so this is an upper bound). Own acceptances are
 * placed first, borrows only extend the flow. beats [{id, edges: [{shot, capacity, own}]}]; returns Map(beatId -> edge).
 */
export function placeShots(beats, {sectionOf = () => null, reuseMax = 2} = {}) {
  const ids = new Map(), node = key => ids.has(key) ? ids.get(key) : (ids.set(key, ids.size), ids.size - 1);
  const S = node("S"), T = node("T"), to = [], cap = [], next = [], head = [], meta = [];
  const add = (u, v, c, m = null) => { for (const [a, b, k] of [[u, v, c], [v, u, 0]]) { to.push(b); cap.push(k); next.push(head[a] ?? -1); head[a] = to.length - 1; meta.push(m); } };
  const shotCap = new Map();
  for (const beat of beats) for (const edge of beat.edges) shotCap.set(edge.shot, Math.max(shotCap.get(edge.shot) || 0, Math.max(1, Math.trunc(Number(edge.capacity)) || 1)));
  const shotNode = new Map(), sectionNode = new Map(), beatEdges = [];
  for (const [shot, capacity] of shotCap) { const n = node(`shot\0${shot}`); shotNode.set(shot, n); add(n, T, capacity + Math.max(0, Math.trunc(reuseMax) - 1)); }
  for (const beat of beats) {
    const b = node(`beat\0${beat.id}`), section = sectionOf(beat.id) ?? `solo\0${beat.id}`, seen = new Set();
    add(S, b, 1);
    for (const edge of beat.edges) {
      if (seen.has(edge.shot)) continue;
      seen.add(edge.shot);
      const key = `${edge.shot}\0${section}`;
      if (!sectionNode.has(key)) { sectionNode.set(key, node(`section\0${key}`)); add(sectionNode.get(key), shotNode.get(edge.shot), shotCap.get(edge.shot)); }
      add(b, sectionNode.get(key), 1, {beat: beat.id, edge});
      beatEdges.push(to.length - 2);
    }
  }
  const augment = () => {
    for (;;) {
      const prev = new Array(ids.size).fill(-1), queue = [S];
      prev[S] = -2;
      for (let i = 0; i < queue.length && prev[T] === -1; i++) for (let e = head[queue[i]] ?? -1; e !== -1; e = next[e]) if (cap[e] > 0 && prev[to[e]] === -1) { prev[to[e]] = e; queue.push(to[e]); }
      if (prev[T] === -1) return;
      for (let v = T; v !== S; v = to[prev[v] ^ 1]) { cap[prev[v]]--; cap[prev[v] ^ 1]++; }
    }
  };
  const borrows = beatEdges.filter(e => !meta[e].edge.own);
  for (const e of borrows) cap[e] = 0;
  augment();
  for (const e of borrows) cap[e] = 1;
  augment();
  const placed = new Map();
  for (const e of beatEdges) if (cap[e] === 0) placed.set(meta[e].beat, meta[e].edge);
  return placed;
}

function borrowedRecord(check, home) {
  const technical = rowOf(home, "technical");
  const literal = check.visualAssessment;
  // The literal judgement is often made on the preview record; the home acceptance carries the measured record of the same asset
  // (EP001 shadow: 44 of 56 borrowed pairs held the preview hash), so the candidate hash travels with the other candidate facts.
  return {
    ...check,
    candidateHash: home.candidateHash,
    checks: check.checks.map(row => row.type === "technical" ? technical
      : row.type === "relevance" ? {type: "relevance", status: "PASS", reason: `section context admissible (${SECTION_BORROW_RULE}); shot accepted for ${home.requirementId}`, ...(row.evidenceRef ? {evidenceRef: row.evidenceRef} : {})}
      : row),
    visualAssessment: {...literal, verdict: "PARTIAL", grade: "GENERIC", score: Math.max(60, Math.min(69, Number(literal.score) || 60)), flags: [], violated: [],
      judgeReason: `section context: ${String(literal.caption || "").slice(0, 300)}`.slice(0, 400)},
    ...(Array.isArray(home.moments) ? {moments: home.moments} : {}),
    ...(home.momentIndex ? {momentIndex: home.momentIndex} : {}),
    decision: ELIGIBLE,
    sectionBorrow: {rule: SECTION_BORROW_RULE, homeRequirementId: home.requirementId, literalGrade: literal.grade ?? null,
      literalFlags: [...(literal.flags || [])], literalCaption: String(literal.caption || "").slice(0, 160)},
  };
}

/**
 * Replace each admissible rejected pair of a context beat with a borrowed ELIGIBLE record. Returns {checks, borrowed, refused}; the
 * input array is not mutated. Requirements are the P03 opportunities (coverage class, timing, chapter).
 */
export function applySectionBorrows({checks, requirements, coverage = null, reuseMax = 2}) {
  if (!Array.isArray(checks) || !Array.isArray(requirements)) throw new TypeError("applySectionBorrows needs checks and requirements arrays");
  const {sectionOf} = coverage || buildCoverageSections(requirements);
  const byId = new Map(requirements.map(row => [row.opportunityId || row.requirementId, row]));
  const homes = new Map();
  for (const check of checks) {
    if (!homeUsable(check)) continue;
    const section = sectionOf.get(check.requirementId)?.sectionId;
    if (!section) continue;
    const key = `${section}\0${check.candidateId}`, prior = homes.get(key);
    if (!prior || (GRADE_RANK[check.visualAssessment?.grade] || 0) > (GRADE_RANK[prior.visualAssessment?.grade] || 0)) homes.set(key, check);
  }
  const borrowed = [], refused = {}, refuse = reason => { refused[reason] = (refused[reason] || 0) + 1; };
  // Admissible borrow edges, then one matching per section over every beat holding an accepted shot or an admissible borrow.
  const borrowEdges = new Map(), sections = new Map();
  const beatOf = (section, id) => { const beats = sections.get(section) || sections.set(section, new Map()).get(section); return beats.get(id) || beats.set(id, {id, own: [], borrow: []}).get(id); };
  checks.forEach((check, index) => {
    const section = sectionOf.get(check.requirementId)?.sectionId;
    if (!section) return;
    if (homeUsable(check)) { beatOf(section, check.requirementId).own.push({shot: check.candidateId, capacity: shotCapacity(check), own: true, grade: GRADE_RANK[check.visualAssessment?.grade] || 0}); return; }
    const requirement = byId.get(check.requirementId);
    if (check.decision !== "REJECT" || !requirement || coverageClassOf(requirement) !== "context") return;
    const home = homes.get(`${section} ${check.candidateId}`);
    if (!home || home.requirementId === check.requirementId) return;
    const verdict = borrowAdmissible(check);
    if (!verdict.ok) { refuse(verdict.reason); return; }
    borrowEdges.set(index, home);
    beatOf(section, check.requirementId).borrow.push({shot: check.candidateId, capacity: shotCapacity(home), own: false, grade: 0, index});
  });
  // W715: one episode-wide placement, so a still used in another section counts toward its V10 reuse limit too.
  const granted = new Set(), sectionIdOf = new Map();
  for (const [section, beats] of sections) for (const id of beats.keys()) sectionIdOf.set(id, section);
  const ordered = [...sections.values()].flatMap(beats => [...beats.values()])
    .sort((a, b) => (byId.get(a.id)?.timing?.startMs ?? 0) - (byId.get(b.id)?.timing?.startMs ?? 0) || a.id.localeCompare(b.id))
    .map(beat => ({id: beat.id, edges: [...beat.own.sort((a, b) => b.grade - a.grade || a.shot.localeCompare(b.shot)), ...beat.borrow]}));
  for (const edge of placeShots(ordered, {sectionOf: id => sectionIdOf.get(id), reuseMax}).values()) if (!edge.own) granted.add(edge.index);
  const out = checks.map((check, index) => {
    const home = borrowEdges.get(index);
    if (!home) return check;
    if (!granted.has(index)) { refuse("no-distinct-shot"); return check; }
    borrowed.push({requirementId: check.requirementId, candidateId: check.candidateId, homeRequirementId: home.requirementId});
    return borrowedRecord(check, home);
  });
  return {checks: out, borrowed, refused};
}
