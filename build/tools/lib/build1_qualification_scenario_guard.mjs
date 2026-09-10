// Pure structural guard for the reserved Build-1 qualification scenario contract.
//
// This boundary validates only the authored scenario media rows that the fixture generator and
// qualification seed consume. It deliberately does not infer a media or visible-action
// requirement from narration, role, identifier, order, visual anchors, query text, or the
// planner's compatibility actionRequirement. Those are creative/planner decisions and belong to
// their existing owners. A hook or any other beat without an authored media row is therefore valid
// here unless the scenario contract itself later gains an explicit marker (which this guard must
// not invent).

const MEDIA_KINDS = Object.freeze(new Set(["image", "video"]));
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const text = value => typeof value === "string" ? value.trim() : "";

/**
 * Validate authored scenario media rows without making semantic/action inferences.
 *
 * @param {{narration?: Array<object>, media?: Array<object>|undefined}} input
 * @returns {{ok: boolean, errors: string[], checkedRows: number, checkedBeatIds: number}}
 */
export function validateBuild1QualificationScenarioMedia({narration = [], media = undefined} = {}) {
  const errors = [];
  const beats = Array.isArray(narration) ? narration : [];
  const beatIds = new Set();

  for (const [index, beat] of beats.entries()) {
    const beatId = text(beat?.id);
    if (beatId) beatIds.add(beatId);
    // Beat identity validation remains owned by the existing script/entity validators. This guard
    // only needs the authored ids as a closed reference set for media-row `for` relationships.
    if (!isRecord(beat) && beat !== undefined) errors.push(`narration[${index}] must be an object`);
  }

  if (media !== undefined && !Array.isArray(media)) {
    errors.push("media must be an array when present");
    return {ok: false, errors, checkedRows: 0, checkedBeatIds: beatIds.size};
  }
  const rows = Array.isArray(media) ? media : [];
  const ids = new Set();

  for (const [index, row] of rows.entries()) {
    const label = `media[${index}]`;
    if (!isRecord(row)) {
      errors.push(`${label} must be an object`);
      continue;
    }

    const id = text(row.id);
    if (!id || !ID_PATTERN.test(id)) errors.push(`${label}.id must be a unique deterministic identifier`);
    else if (ids.has(id)) errors.push(`${label}.id duplicates ${id}`);
    else ids.add(id);

    const kind = text(row.kind);
    if (!MEDIA_KINDS.has(kind)) errors.push(`${label}.kind must be one of image or video`);

    const target = text(row.for);
    if (!target) errors.push(`${label}.for must name an authored scenario beat`);
    else if (!beatIds.has(target)) errors.push(`${label}.for references unknown scenario beat ${target}`);

    // Subject is a typed row field when supplied. Do not score or compare its words to narration;
    // semantic fidelity remains the existing media-review contract's responsibility.
    if (Object.prototype.hasOwnProperty.call(row, "subject") && !text(row.subject)) {
      errors.push(`${label}.subject must be a non-empty string when present`);
    }
  }

  return {ok: errors.length === 0, errors, checkedRows: rows.length, checkedBeatIds: beatIds.size};
}

export const BUILD1_SCENARIO_MEDIA_KINDS = MEDIA_KINDS;
