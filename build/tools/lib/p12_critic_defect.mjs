import {validate as validateJsonSchema} from "./schema_check.mjs";
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

// W515: the optional per-FAIL defect object the P12 final watch-through critic may attach to a verdict row. The W509 repair
// loop (p12_targeted_repair.mjs) consumes it to route a failure to the right component; a verdict without it falls back to the
// loop's existing heuristics (text overflow -> retime-or-reframe, narration/visual mismatch -> re-search, otherwise human review).
// One contract, three users: the critic prompt asks for it, the transport and the review validator check it, the defect map reads it.

export const CRITIC_DEFECT_CAUSES = Object.freeze(["retrieval", "continuity", "pacing", "text-overflow", "ambiguous"]);
/** cause -> the only recommended actions the critic may pair with it (kept identical to CAUSE_ACTIONS in p12_targeted_repair.mjs, which imports nothing from here). */
export const CRITIC_DEFECT_ACTIONS = Object.freeze({
  retrieval: ["re-search"], continuity: ["next-shortlist"], pacing: ["retime"], "text-overflow": ["retime-or-reframe"], ambiguous: ["human-review"],
});

const stringList = {type: "array", maxItems: 16, items: {type: "string", minLength: 1, maxLength: 240}};
export const PACING_RUBRIC_SCHEMA = Object.freeze({
  type: "object", additionalProperties: false, required: ["sectionId", "overwhelming", "underDressed", "heroLanded", "breathing"], properties: {
    sectionId: {type: "string", minLength: 1, maxLength: 160},
    overwhelming: {type: "boolean"},
    underDressed: {type: "boolean"},
    heroLanded: {enum: ["yes", "no", "not-applicable"]},
    breathing: {type: "boolean"},
  },
});
export const PACING_RUBRIC_PROMPT = `For every contact-strip section, add a pacingRubric row with this exact shape: {"sectionId":"<the sampled chapter/section id>","overwhelming":true|false,"underDressed":true|false,"heroLanded":"yes"|"no"|"not-applicable","breathing":true|false}. Judge whether the overlays and motion overwhelm the picture, whether the section is under-dressed, whether its declared hero moment lands, and whether the edit gives the viewer room to breathe. A failed pacing rubric must fail the verdict and include defect.cause="pacing", defect.recommendedAction="retime", and the same pacingRubric object so P12 can repair only that chapter.`;
export const PACING_RUBRIC_CONTRACT = Object.freeze({field: "pacingRubric", per: "contact-strip-section", required: true, schema: PACING_RUBRIC_SCHEMA, prompt: PACING_RUBRIC_PROMPT});
export const CRITIC_DEFECT_SCHEMA = Object.freeze({
  type: "object", additionalProperties: false, required: ["problem", "severity", "cause", "recommendedAction"],
  properties: {
    problem: {type: "string", minLength: 12, maxLength: 600},
    modality: {enum: ["image/jpeg", "audio/wav"]},
    severity: {enum: ["critical", "major", "minor"]},
    timestamp: {type: "number", minimum: 0},
    timestampEnd: {type: "number", minimum: 0},
    beatId: {type: "string", minLength: 1, maxLength: 160},
    chapterId: {type: "string", minLength: 1, maxLength: 160},
    class: {enum: ["stronger-option-missed"]},
    cause: {enum: [...CRITIC_DEFECT_CAUSES]},
    recommendedAction: {enum: ["re-search", "next-shortlist", "retime", "retime-or-reframe", "human-review"]},
    replacementConstraints: {type: "object", additionalProperties: false, properties: {
      excludeCandidateIds: stringList, mustShow: stringList, mustAvoid: stringList,
      note: {type: "string", minLength: 1, maxLength: 400},
    }},
    pacingRubric: PACING_RUBRIC_SCHEMA,
  },
});

/** Text appended to the critic prompt: the defect is optional and only valid on a FAIL verdict. */
export const CRITIC_DEFECT_PROMPT = `If and only if the verdict is "FAIL", you may add a "defect" object so the failure can be repaired at its own component:
"defect":{"problem":"<what is wrong, concrete>","modality":"image/jpeg"|"audio/wav","severity":"critical"|"major"|"minor","timestamp":<sample start seconds>,"timestampEnd":<sample end seconds>,"beatId":"<beat id>","chapterId":"<chapter id>","class":"stronger-option-missed","cause":"continuity","recommendedAction":"next-shortlist","replacementConstraints":{"excludeCandidateIds":[...],"mustShow":[...],"mustAvoid":[...],"note":"..."}}
Use cause "retrieval" when the footage itself is wrong for the sentence, "continuity" when it is acceptable alone but breaks the sequence, "pacing" for a timing mismatch or a failed pacingRubric, "text-overflow" for clipped composited text and "ambiguous" when you cannot name one component. Omit "defect" on PASS and whenever you are unsure; never invent identifiers.
Use class "stronger-option-missed" when the final cut uses a weaker source or treatment than a stronger currently available, reviewed VisualPlanV2 option.

${PACING_RUBRIC_PROMPT}`;

/** The request-side contract a transport forwards to the critic route (prompt suffix plus the schema the response is checked against). */
export const CRITIC_DEFECT_CONTRACT = Object.freeze({field: "defect", optional: true, onlyOnVerdict: "FAIL", schema: CRITIC_DEFECT_SCHEMA, prompt: CRITIC_DEFECT_PROMPT, pacingRubric: PACING_RUBRIC_CONTRACT});

/**
 * Validate the optional defect on one verdict row. `sample` (the sheet row the verdict is bound to) is authoritative for beat,
 * chapter and timing: a defect that names another beat/chapter or a time outside the sample window is rejected. Returns an error list.
 */
export function validateCriticDefect(defect, {verdict = null, sample = null, beat = sample?.beat ?? null} = {}) {
  if (defect === undefined || defect === null) return [];
  const at = beat ? ` for beat ${beat}` : "";
  if (verdict !== null && verdict !== "FAIL") return [`final watch-through defect${at} is only valid on a FAIL verdict`];
  const errors = validateJsonSchema(defect, CRITIC_DEFECT_SCHEMA).map(message => `final watch-through defect${at}: ${message}`);
  if (errors.length) return errors;
  if(defect.pacingRubric){const rubricErrors=validateJsonSchema(defect.pacingRubric,PACING_RUBRIC_SCHEMA);errors.push(...rubricErrors.map(message=>`final watch-through pacing rubric${at}: ${message}`));}
  if(defect.cause==="pacing"&&!defect.pacingRubric)errors.push(`final watch-through pacing defect${at} requires its section pacingRubric`);
  if (!CRITIC_DEFECT_ACTIONS[defect.cause].includes(defect.recommendedAction)) errors.push(`final watch-through defect${at}: action ${defect.recommendedAction} does not fit cause ${defect.cause}`);
  if (defect.class === "stronger-option-missed" && (defect.cause !== "continuity" || defect.recommendedAction !== "next-shortlist")) errors.push(`final watch-through stronger-option-missed defect${at} must use continuity/next-shortlist repair routing`);
  if (defect.beatId !== undefined && beat && defect.beatId !== beat) errors.push(`final watch-through defect${at} names a different beat (${defect.beatId})`);
  if (defect.chapterId !== undefined && sample?.chapterId && defect.chapterId !== sample.chapterId) errors.push(`final watch-through defect${at} names a different chapter (${defect.chapterId})`);
  if (defect.cause === "pacing") {
    if (!defect.beatId || !defect.chapterId || !Number.isFinite(defect.timestamp) || !Number.isFinite(defect.timestampEnd) || defect.timestampEnd <= defect.timestamp || !isObject(defect.replacementConstraints) || !defect.pacingRubric) errors.push(`final watch-through pacing defect${at} lacks a bounded chapter, time window, rubric, or repair constraints`);
  }
  if ((defect.timestamp !== undefined || defect.timestampEnd !== undefined) && Array.isArray(sample?.window)) {
    const [start, end] = sample.window.map(Number);
    if (Number.isFinite(start) && Number.isFinite(end) && (Number(defect.timestamp) < start - 0.001 || Number(defect.timestampEnd ?? defect.timestamp) > end + 0.001)) errors.push(`final watch-through defect${at} time window is outside the sampled segment`);
  }
  return errors;
}
