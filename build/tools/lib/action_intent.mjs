// SINGLE AUTHORITY ON WHETHER A BEAT REQUIRES A VISIBLE ACTION.
// This module exists so there is exactly ONE implementation of that decision, and exactly one file
// to delete when resolved beat/media intent takes the decision over. lib/review.mjs, llm_review_media
// and every other consumer read the TYPED result -- they must never re-derive it from mediaType,
// filename, narration prose, or channel doctrine.

// TYPED ACTION INTENT (2026-08-07). Replaces `requiredAction`, which was a single hardcoded
// sentence ("A shopper, baker, production line, or hands must visibly inspect, compare, handle, or
// package bread.") written onto EVERY video allocation and read by nothing. Two defects in one
// field: it named a niche in universal planner code, and being universally identical it could not
// distinguish anything.
//
// It mattered because lib/review.mjs gated the mandatory actionVisibleFrom/actionVisibleUntil window
// on `candidate.mediaType === "video"` alone. Every video beat therefore had to prove a discrete
// visible action -- including atmospheric and category b-roll, where this channel's own documented
// grammar says no such action is expected. The fixture made the cost concrete: 14 video beats were
// refused for reporting no action window on clips that were never meant to contain one.
//
// The distinction belongs to the beat, so it is derived from the beat's OWN narration rather than
// from media type, filename, or channel prose. The verbs below are language-level physical-action
// predicates, not domain vocabulary -- they carry no niche and are why "workers remove damaged
// packages" reads as action-required while "supermarkets moved toward larger suburban stores" does
// not.
const PHYSICAL_ACTION_VERBS = [
  "add", "apply", "assemble", "bake", "boil", "break", "carry", "check", "chop", "clean", "compare",
  "cook", "cut", "drop", "fill", "grab", "grind", "hand", "handle", "hold", "inspect", "install",
  "lift", "load", "measure", "mix", "open", "package", "pack", "peel", "pick", "place", "pour",
  "pull", "push", "put", "reach", "remove", "replace", "scan", "seal", "select", "shake", "slice",
  "sort", "spread", "stack", "stir", "take", "test", "throw", "tip", "touch", "turn", "unwrap",
  "weigh", "wipe", "wrap",
];

const DERIVATION_VERSION = 4;

// A lexical verb is not enough when the cue uses it as an idiom or refers to an already-completed
// abstract procedure. These phrase forms were production-proven false positives in the current canary: "hold up"
// means withstand scrutiny, and "do that test" refers to a certification practice rather than an
// action the current shot must depict. Keep the exceptions phrase-bound; a literal "hold the bag"
// or "test the loaf in a lab" remains action-required. Version 4 adds the same guard for an
// editorial comparison exercise ("synthetic history exercise compares how ...") and for the noun
// phrase "display packaging". Those phrases describe editorial framing/category, not an on-screen
// act; a literal "compare the products" or "package the item" remains required.
const NON_VISUAL_ACTION_PHRASES = [
  {verb:"hold", pattern:/\bhold(?:s|ing|held)? up\b/i},
  {verb:"test", pattern:/\b(?:do|does|did|doing) (?:that|this|the) test\b/i},
  // Editorial/meta verbs describe what the EDIT or verification exercise does, not a physical
  // action the selected shot must prove. Keep these phrase-bound so literal acts such as
  // "add the ingredient", "package the item", "test the loaf", or "inspect the package" remain
  // action-required. These forms were reproduced in the Build-1 source-trace fixture and were
  // otherwise forcing S15 to invent temporal windows for narration that never asserted one.
  {verb:"add", pattern:/\badd(?:s|ed|ing)? (?:an? )?(?:action|context|contrast|detail|visual|shot|beat)\b/i},
  {verb:"package", pattern:/\b(?:the|a|an|this|that|same|food|product) package\b/i},
  {verb:"test", pattern:/\btest(?:s|ed|ing)? (?:a|an|the) (?:contrasting )?(?:visual|edit|context|claim|hypothesis|question)\b/i},
  {verb:"test", pattern:/\b(?:can|could|does|did|will|would)?\s*test(?:s|ed|ing)? whether\b/i},
  {verb:"inspect", pattern:/\binspect(?:s|ed|ing)? (?:the )?(?:evidence|claim|source record|record)\b/i},
  {verb:"compare", pattern:/\b(?:(?:synthetic\s+history|history|comparison|comparative|editorial|visual)\s+)?exercise\s+compares?\s+how\b/i},
  {verb:"package", pattern:/\bdisplay\s+packaging\b/i},
];

function cueFromLegacyRecord(record) {
  const context = String(record?.narrativeContext || "");
  const quoted = context.match(/narrator says "([\s\S]*?)"\.\s*(?:The edit|$)/i);
  if (quoted?.[1]) return quoted[1];
  const intended = String(record?.intendedUse || "");
  const supporting = intended.match(/supporting:\s*([\s\S]*?)\.?$/i);
  return supporting?.[1] || "";
}

function subjectFromLegacyRecord(record) {
  const description = String(record?.actionRequirement?.description || "");
  const match = description.match(/ concerning ([^;]+);/i);
  return match?.[1] || String(record?.beatId || record?.allocationId || "the beat");
}

/** What this beat needs a video to PROVE, as a typed decision the reviewer can gate on.
 *
 *  COMPATIBILITY DERIVATION, NOT THE PERMANENT OWNER (2026-08-07). The TYPE below -- actionRequirement
 *  {mode, description, ownerLayer, reason} -- is the durable contract, and the reviewer and verifier
 *  consume only that. The narration/verb matching that produces it is a bridge, and is intended to be
 *  REPLACED, not extended: the resolved beat/media intent should decide the requirement upstream
 *
 *      beat interpretation -> media function -> actionRequirement -> reviewer
 *
 *  and hand it down already typed. Two known limits are why. Narration expresses action indirectly
 *  ("the shelves were cleared within hours" asserts an action with no action verb present), and the
 *  same verb carries different senses ("the company handles distribution" is not a physical act of
 *  handling). Beyond that, English verb morphology is embedded here, so this cannot be the universal
 *  definition of creative intent once the pipeline runs in another language. Do not spread this
 *  derivation into the reviewer, verifier, renderer, or any other layer; when resolved context owns
 *  the decision, this function is deleted and the consumers do not change.
 *
 *  mode "required"   -- the narration asserts a physical action, so a real visible-action window is
 *                       mandatory and a candidate without one has not evidenced the claim.
 *  mode "contextual" -- the beat needs truthful subject/category coverage; demanding a discrete
 *                       action window would force the model to invent one.
 *  mode "none"       -- non-video media has no temporal window at all. */
export function actionRequirementFor(mediaType, cue, subject) {
  if (mediaType !== "video") {
    return { mode: "none", ownerLayer: "beat", derivation: "cue-verb", derivationVersion: DERIVATION_VERSION, reason: `${mediaType} media carries no temporal window, so a visible-action interval is not a meaningful requirement` };
  }
  const narration = String(cue || "").toLowerCase();
  const words = new Set(narration.split(/[^a-z]+/).filter(Boolean));
  // Match the stem and its common inflections rather than a bare substring, so "reaching" reads as
  // "reach" while "outreach" does not.
  //
  // KNOWN AMBIGUITY, RESOLVED TOWARD MORE EVIDENCE. English noun plurals and third-person verbs are
  // spelled identically, so "the packages sit on the shelf" matches the verb "package" and comes out
  // action-required even though nothing is being packaged. Part-of-speech tagging is the wrong fix
  // here -- the decision is moving upstream to resolved beat intent, which will know the sense from
  // the interpretation rather than the spelling. Until then the collision is left as-is because it
  // errs toward DEMANDING a visible action, which costs a rejected candidate, never a false one
  // accepted. Do not "fix" it by dropping such verbs from the list: that would err the other way.
  const nonVisualVerbs = new Set(NON_VISUAL_ACTION_PHRASES.filter(({pattern}) => pattern.test(narration)).map(({verb}) => verb));
  const matched = PHYSICAL_ACTION_VERBS.filter((verb) => !nonVisualVerbs.has(verb) && (
    words.has(verb) || words.has(`${verb}s`) || words.has(`${verb}ing`) || words.has(`${verb}ed`)
    || words.has(`${verb}es`) || (verb.endsWith("e") && words.has(`${verb.slice(0, -1)}ing`))));

  if (!matched.length) {
    return {
      mode: "contextual",
      ownerLayer: "beat",
      derivation: "cue-verb",
      derivationVersion: DERIVATION_VERSION,
      reason: `this beat's narration ("${String(cue || "").trim().slice(0, 90)}") asserts no physical action, so truthful subject coverage is what the shot must prove`,
    };
  }
  return {
    mode: "required",
    // The action the EPISODE named, not a template. If the reviewer is going to hard-fail a
    // candidate for missing an action, the record has to say which action was expected.
    description: `The narration states an action (${matched.join(", ")}) concerning ${subject}; that action must be genuinely visible, not implied.`,
    ownerLayer: "beat",
    derivation: "cue-verb",
    derivationVersion: DERIVATION_VERSION,
    reason: `narration verb(s) ${matched.join(", ")} assert something physically happening on screen`,
  };
}

// Current plans carry a versioned typed decision. Older current-batch records predate that version
// and may contain the phrase-bound lexical false positives above. Re-derive only the recognizable
// legacy cue-verb shape; absent or externally-owned decisions remain fail-closed and untouched.
export function effectiveActionRequirement(record) {
  const declared = record?.actionRequirement;
  if (!declared || Number(declared.derivationVersion || 0) >= DERIVATION_VERSION) return declared;
  const legacyCueVerb = declared.ownerLayer === "beat" &&
    (/^narration verb\(s\)/i.test(String(declared.reason || "")) || /^this beat's narration/i.test(String(declared.reason || "")));
  if (!legacyCueVerb) return declared;
  const cue = cueFromLegacyRecord(record);
  if (!cue) return declared;
  return actionRequirementFor(record.mediaType, cue, subjectFromLegacyRecord(record));
}
