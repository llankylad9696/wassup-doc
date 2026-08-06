// CLAIMS + AUDIO-MOMENT SCHEMA (2026-08-06). Validates the `anchors`, `claims` and `audioMoments`
// blocks that SCRIPT_RESEARCH_CONTRACT.md now requires beats.json to be able to carry.
//
// Imported by validate_script_package.mjs (the gate) rather than implemented inside it, because
// lib/scene_bindings.mjs READS these same fields: two independently-drifting definitions of "what a
// claim looks like" is this repo's most repeated failure mode (build/tools/CLAUDE.md). The producer
// side and the checking side share this file or they will disagree.
//
// WHY UNKNOWN KEYS ARE AN ERROR: a misspelled claim key is invisible otherwise -- the kind that
// needed it simply never becomes eligible, and the beat quietly renders a text card. That is exactly
// the failure this whole subsystem exists to remove, and I hit the same class of bug while writing
// the scene-kind config ("relational", a class name, used where a kind id belonged). Typos must be
// loud.
//
// CITATION IS NOT OPTIONAL: every structured claim resolves a sourceId into sources.json. An uncited
// number rendered as an authoritative-looking scene is strictly worse than the text card it
// replaced. This block must never become a way around audit_crossref.mjs.

export const ANCHOR_KEYS = ["orgs", "people", "places", "dates", "objects", "documents", "actions"];
export const AUDIO_KINDS = ["archival-ad", "interview", "newsreel", "ambient"];

// Event sounds may only be used where the event is established in narration or a cited source --
// laying one under footage where it did not happen fabricates evidence
// (SCRIPT_RESEARCH_CONTRACT.md "Editorial integrity"). Ambience is unrestricted.
export const EVENT_SOUND_TERMS = ["gunshot", "gunfire", "shot", "explosion", "blast", "scream", "crash", "impact", "siren", "alarm"];

const isStr = (v) => typeof v === "string" && v.trim() !== "";
const isNum = (v) => Number.isFinite(v);

// One row per claim field. `min`/`max` are ARRAY LENGTH bounds and mirror the table in
// SCRIPT_RESEARCH_CONTRACT.md exactly -- if they drift, the contract and the gate disagree.
// Exported so lib/script_shape.mjs can ask which fields require citation and which carry labelled
// numbers, instead of keeping a second list of claim field names. Same reason as the header above:
// a private copy of "what a claim looks like" is the drift this file exists to prevent.
export const CLAIM_SPECS = {
  stat:         { kind: "object", fields: { value: isNum, unit: isStr, label: isStr }, cited: "self" },
  series:       { kind: "array", min: 2, max: 8, fields: { label: isStr, value: isNum }, cited: "each" },
  parts:        { kind: "array", min: 2, max: 6, fields: { label: isStr, value: isNum }, cited: "each", companion: "partsSumToWhole" },
  datedEvents:  { kind: "array", min: 3, max: 8, fields: { date: isStr, label: isStr }, cited: "each" },
  processSteps: { kind: "stringArray", min: 3, max: 6 },
  processChain: { kind: "stringArray", min: 3, max: 7 },
  regionalData: { kind: "array", min: 3, max: 60, fields: { region: isStr, value: isNum }, cited: "each" },
  geoPoints:    { kind: "array", min: 1, max: 40, fields: { lat: isNum, lon: isNum, label: isStr } },
  brands:       { kind: "stringArray", min: 3, max: 12 },
  place:        { kind: "string" },
  from:         { kind: "string" },
  to:           { kind: "string" },
  quote:        { kind: "string", companion: "attribution", cited: "self" },
  attribution:  { kind: "string" },
  callout:      { kind: "string" },
  labelRegion:  { kind: "object", fields: { x: isNum, y: isNum, w: isNum, h: isNum } },
  partsSumToWhole: { kind: "boolean" },
  sourceId:     { kind: "string" },
};

function checkFields(value, fields, label, errors) {
  for (const [key, test] of Object.entries(fields)) {
    if (!test(value?.[key])) errors.push(`${label}.${key} is missing or the wrong type`);
  }
}

/**
 * Validate one beat's claims block.
 * @param {object} claims        the beat's `claims` object (may be undefined -- that is valid)
 * @param {Set<string>} sourceIds ids present in sources.json
 * @param {string} beatId
 * @returns {string[]} errors; empty means valid
 */
export function validateClaims(claims, sourceIds, beatId) {
  const errors = [];
  if (claims === undefined || claims === null) return errors;   // claims are optional per beat
  if (typeof claims !== "object" || Array.isArray(claims)) return [`beat ${beatId}: claims must be an object`];

  for (const [key, value] of Object.entries(claims)) {
    const spec = CLAIM_SPECS[key];
    if (!spec) { errors.push(`beat ${beatId}: unknown claims key ${JSON.stringify(key)} -- a misspelled key silently disables the scene kind that needed it`); continue; }
    const at = `beat ${beatId}: claims.${key}`;

    if (spec.kind === "string") { if (!isStr(value)) errors.push(`${at} must be a non-empty string`); }
    else if (spec.kind === "boolean") { if (typeof value !== "boolean") errors.push(`${at} must be true or false`); }
    else if (spec.kind === "object") {
      if (typeof value !== "object" || value === null || Array.isArray(value)) errors.push(`${at} must be an object`);
      else checkFields(value, spec.fields, at, errors);
    }
    else if (spec.kind === "stringArray") {
      if (!Array.isArray(value) || !value.every(isStr)) errors.push(`${at} must be an array of non-empty strings`);
      else if (value.length < spec.min || value.length > spec.max) errors.push(`${at} needs ${spec.min}-${spec.max} entries, got ${value.length}`);
    }
    else if (spec.kind === "array") {
      if (!Array.isArray(value)) { errors.push(`${at} must be an array`); continue; }
      if (value.length < spec.min || value.length > spec.max) errors.push(`${at} needs ${spec.min}-${spec.max} entries, got ${value.length}`);
      value.forEach((entry, i) => checkFields(entry, spec.fields, `${at}[${i}]`, errors));
    }

    // Citation. "self" = the claim object itself carries sourceId; "each" = every row does.
    if (spec.cited === "self") {
      const id = key === "stat" ? value?.sourceId : claims.sourceId;
      if (!isStr(id)) errors.push(`${at} has no sourceId -- an uncited structured claim may not render as a scene`);
      else if (!sourceIds.has(id)) errors.push(`${at} sourceId ${JSON.stringify(id)} does not resolve in sources.json`);
    }
    if (spec.cited === "each" && Array.isArray(value)) {
      value.forEach((entry, i) => {
        const id = entry?.sourceId;
        if (!isStr(id)) errors.push(`${at}[${i}] has no sourceId -- an uncited structured claim may not render as a scene`);
        else if (!sourceIds.has(id)) errors.push(`${at}[${i}] sourceId ${JSON.stringify(id)} does not resolve in sources.json`);
      });
    }
    if (spec.companion && claims[spec.companion] === undefined) {
      errors.push(`${at} requires companion field claims.${spec.companion}`);
    }
  }

  // A donut whose parts do not sum to the whole misrepresents the data; the author must assert it
  // deliberately rather than have the renderer assume it.
  if (claims.parts && claims.partsSumToWhole !== true) {
    errors.push(`beat ${beatId}: claims.parts is only renderable as a share when partsSumToWhole is true`);
  }
  return errors;
}

/** Validate a beat's typed anchors block. Optional; unknown keys are rejected for the same reason. */
export function validateAnchors(anchors, beatId) {
  const errors = [];
  if (anchors === undefined || anchors === null) return errors;
  if (typeof anchors !== "object" || Array.isArray(anchors)) return [`beat ${beatId}: anchors must be an object`];
  for (const [key, value] of Object.entries(anchors)) {
    if (!ANCHOR_KEYS.includes(key)) { errors.push(`beat ${beatId}: unknown anchors key ${JSON.stringify(key)} (expected one of ${ANCHOR_KEYS.join(", ")})`); continue; }
    if (!Array.isArray(value) || !value.every(isStr)) errors.push(`beat ${beatId}: anchors.${key} must be an array of non-empty strings`);
  }
  return errors;
}

/**
 * Validate a beat's audioMoments, including the editorial-integrity rule on event sounds.
 * @param {Array}  moments
 * @param {object} beat       needs `narration` so an event sound can be checked against what is said
 * @param {Set<string>} sourceIds
 */
export function validateAudioMoments(moments, beat, sourceIds) {
  const errors = [];
  const beatId = beat?.id ?? "(unknown)";
  if (moments === undefined || moments === null) return errors;
  if (!Array.isArray(moments)) return [`beat ${beatId}: audioMoments must be an array`];

  const narration = String(beat?.narration || "").toLowerCase();
  const citedText = [...(beat?.sourceIds || [])].join(" ").toLowerCase();

  moments.forEach((moment, i) => {
    const at = `beat ${beatId}: audioMoments[${i}]`;
    if (!AUDIO_KINDS.includes(moment?.kind)) errors.push(`${at}.kind must be one of ${AUDIO_KINDS.join(", ")}`);
    if (!isStr(moment?.intent)) errors.push(`${at}.intent must say why this recording lands here`);
    if (!isNum(moment?.reserveSec) || moment.reserveSec <= 0) errors.push(`${at}.reserveSec must be a positive number of seconds`);
    if (!isStr(moment?.mustHear)) errors.push(`${at}.mustHear must state what has to be audible for the moment to work`);
    if (moment?.required !== undefined && typeof moment.required !== "boolean") errors.push(`${at}.required must be true or false`);
    if (moment?.sourceId !== undefined && !sourceIds.has(moment.sourceId)) errors.push(`${at}.sourceId ${JSON.stringify(moment.sourceId)} does not resolve in sources.json`);

    // EDITORIAL INTEGRITY. An event sound asserts that something happened. It is allowed only where
    // the narration or a cited source already establishes the event -- otherwise the audio invents
    // it. Ambience (machinery, crowd, room tone) is inherent to a depicted scene and unrestricted.
    const text = `${moment?.mustHear || ""} ${moment?.intent || ""}`.toLowerCase();
    const hit = EVENT_SOUND_TERMS.find((term) => new RegExp(`\\b${term}\\b`).test(text));
    if (hit && moment?.kind !== "ambient") {
      const established = new RegExp(`\\b${hit}`).test(narration) || new RegExp(`\\b${hit}`).test(citedText);
      if (!established) {
        errors.push(`${at} uses the event sound ${JSON.stringify(hit)}, but no such event is established in this beat's narration or cited sources -- an event sound over footage where the event did not occur fabricates evidence`);
      }
    }
  });
  return errors;
}

/**
 * Whole-package check. Returns every error across every beat; the caller decides how to report.
 * @param {Array} beats            beats.json entries
 * @param {Array} sources          sources.json `sources` array
 */
export function validateScriptStructure(beats, sources) {
  const sourceIds = new Set((sources || []).map((s) => s?.id).filter(isStr));
  const errors = [];
  for (const beat of beats || []) {
    errors.push(...validateAnchors(beat?.anchors, beat?.id));
    errors.push(...validateClaims(beat?.claims, sourceIds, beat?.id));
    errors.push(...validateAudioMoments(beat?.audioMoments, beat, sourceIds));
  }
  return errors;
}
