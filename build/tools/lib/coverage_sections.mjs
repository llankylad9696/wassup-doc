// W710 Editorial Coverage Planner, part A (user approved 2026-10-23): a script beat is not necessarily a visual shot. Requirements
// are grouped into narrative sections and each gets a coverage class, derived deterministically from the frozen P03 output (no new
// model call, so P03 never reruns for it):
//   anchor   - needs its own exact media (a person, document, evidence or object the narration introduces; signature shots).
//   context  - any accepted shot of its section may cover it (archival, process, location, establishing, texture, metaphor).
//   designed - the information is a designed treatment (data or map role; data opportunities); footage behind it comes from the
//              section, so P05 never searches literal footage of a chart.
// Sections break at a chapter change, an era change (before 1990 / from 2000), a gap in narration, or a maximum span, so context
// footage never crosses a change of subject period. Hard constraints (identity, place, era, rights) stay with the pair judge.

export const COVERAGE_CLASSES = Object.freeze(["anchor", "context", "designed"]);
export const COVERAGE_SECTION_LIMITS = Object.freeze({maxSectionMs: 45000, maxGapMs: 3000});
const ANCHOR_ROLES = new Set(["person", "document", "evidence", "object"]);
const DESIGNED_ROLES = new Set(["data", "map"]);

const roleOf = requirement => requirement?.visualPlan?.visualRole || null;
const normalized = value => typeof value === "string" ? value.normalize("NFKC").trim().toLocaleLowerCase("en") : "";
/** The named entities and places a requirement is about (one definition, shared with P05 shared offers). */
export const requirementAnchorNames = requirement => new Set([
  ...(requirement?.context?.entities || []).map(row => normalized(row?.name)),
  ...(requirement?.context?.places || []).map(row => normalized(row?.label)),
].filter(Boolean));
const idOf = requirement => requirement?.opportunityId || requirement?.requirementId || requirement?.id || null;
const startOf = requirement => Number(requirement?.timing?.startMs ?? requirement?.sourceSpan?.startMs);
const endOf = requirement => Number(requirement?.timing?.endMs ?? requirement?.sourceSpan?.endMs);
/** Narration span of a requirement, or null when its timing is missing or empty (one definition for P05 and P06). */
export function requirementSpanMs(requirement) {
  const startMs = startOf(requirement), endMs = endOf(requirement);
  return Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs ? {startMs, endMs} : null;
}

export function coverageClassOf(requirement) {
  if (requirement?.kind === "data" || DESIGNED_ROLES.has(roleOf(requirement))) return "designed";
  if (requirement?.kind === "signature" || ANCHOR_ROLES.has(roleOf(requirement))) return "anchor";
  return "context";
}

/** Era bucket of the shot plan: "old" (< 1990), "modern" (>= 2000), "mid", or null when the plan names no era. */
export function eraBucketOf(requirement) {
  const from = Number(requirement?.visualPlan?.era?.fromYear);
  if (!Number.isFinite(from)) return null;
  return from < 1990 ? "old" : from >= 2000 ? "modern" : "mid";
}

/**
 * Sections over the requirements in narration order. Returns {sections, sectionOf} where sectionOf maps requirementId -> section.
 * Requirements without valid timing each form their own section (they can never be covered by a neighbour).
 */
export function buildCoverageSections(requirements = [], {maxSectionMs = COVERAGE_SECTION_LIMITS.maxSectionMs, maxGapMs = COVERAGE_SECTION_LIMITS.maxGapMs} = {}) {
  const rows = requirements.filter(row => idOf(row)).map(row => ({row, id: idOf(row), start: startOf(row), end: endOf(row)}));
  const timed = rows.filter(row => Number.isFinite(row.start) && Number.isFinite(row.end) && row.end > row.start)
    .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  const untimed = rows.filter(row => !timed.includes(row));
  const sections = [];
  let current = null;
  let names = new Set();
  const open = item => { names = new Set(); current = {sectionId: `section-${String(sections.length + 1).padStart(3, "0")}`, chapterId: item.row.chapterId || null, startMs: item.start, endMs: item.end, eraBucket: eraBucketOf(item.row), requirementIds: [], anchors: [], context: [], designed: []}; sections.push(current); };
  for (const item of timed) {
    const era = eraBucketOf(item.row), own = requirementAnchorNames(item.row);
    // A new subject breaks the section: context footage of one place never covers a beat about another.
    const sharesSubject = !own.size || !names.size || [...own].some(name => names.has(name));
    const breaks = !current || (item.row.chapterId || null) !== current.chapterId || (era && current.eraBucket && era !== current.eraBucket) || !sharesSubject
      || item.start - current.endMs > maxGapMs || item.end - current.startMs > maxSectionMs;
    if (breaks) open(item);
    if (!current.eraBucket && era) current.eraBucket = era;
    for (const name of own) names.add(name);
    current.endMs = Math.max(current.endMs, item.end);
    current.requirementIds.push(item.id);
    ({anchor: current.anchors, context: current.context, designed: current.designed})[coverageClassOf(item.row)].push(item.id);
  }
  for (const item of untimed) { open({...item, start: null, end: null}); current.requirementIds.push(item.id); ({anchor: current.anchors, context: current.context, designed: current.designed})[coverageClassOf(item.row)].push(item.id); }
  const sectionOf = new Map(sections.flatMap(section => section.requirementIds.map(id => [id, section])));
  return {sections, sectionOf};
}
