const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

export const EDITORIAL_CHECK_TASK = "p07-independent-review";
export const EDITORIAL_CHECK_SYSTEM_TEXT = [
  "You are an independent documentary editor reviewing a completed P07 beat allocation. You did not make the allocation.",
  "For each beat, compare its selected candidate+treatment with the ranked VisualPlanV2 source and treatment options and all reviewed candidate+treatment alternatives supplied.",
  "Flag only a concrete stronger ranked option that is available and better serves the narration, and where the allocator gave no convincing source-specific reason for passing it over. Do not flag a stylistic preference, an unavailable source, or an option that fails the narration.",
  "Return strict JSON {\"flags\":[{\"beatId\",\"optionRank\",\"note\"}]}. Each note names the stronger option and the evidence that makes it stronger. Do not include reviewer, model, request, response, or usage provenance.",
].join("\n");

export function validateEditorialCheck(value, {expectedBeatIds = []} = {}) {
  const errors = [];
  if (!isObject(value) || Object.keys(value).length !== 1 || !Array.isArray(value.flags)) return {ok: false, errors: ["editorial check must contain only flags[]"]};
  const expected = new Set(expectedBeatIds), seen = new Set();
  for (const [index, row] of value.flags.entries()) {
    if (!isObject(row) || Object.keys(row).some(key => !["beatId", "optionRank", "note"].includes(key)) || !["beatId", "optionRank", "note"].every(key => Object.hasOwn(row, key))) errors.push(`flags[${index}] has unexpected or missing fields`);
    if (typeof row?.beatId !== "string" || !expected.has(row.beatId)) errors.push(`flags[${index}] names an unknown beat`);
    if (seen.has(row?.beatId)) errors.push(`flags[${index}] duplicates a beat`);
    if (row?.beatId) seen.add(row.beatId);
    if (!Number.isInteger(row?.optionRank) || row.optionRank < 1 || row.optionRank > 3) errors.push(`flags[${index}].optionRank must be one of the ranked plan options`);
    if (typeof row?.note !== "string" || row.note.trim().length < 32 || row.note.length > 500) errors.push(`flags[${index}].note must state a concrete stronger-option reason`);
  }
  return {ok: errors.length === 0, errors};
}

export function editorialRedecisionRequest(flags) {
  if (!Array.isArray(flags) || !flags.length) throw new TypeError("editorial re-decision needs at least one flagged beat");
  const beatIds = [...new Set(flags.map(row => row.beatId))].sort();
  return {
    instruction: "INDEPENDENT EDITORIAL CHECK: re-decide each flagged beat once against the supplied ranked source options and reviewed candidate+treatment pairs. Preserve every unflagged beat exactly. Choose the stronger option when it remains supported; if you reject it, give a concrete source-specific reason in whyNotOthers.",
    flaggedBeats: flags.map(row => ({beatId: row.beatId, optionRank: row.optionRank, reviewerNote: row.note})),
    flaggedBeatIds: beatIds,
  };
}

/** Run one independent check and, only when it flags a stronger option, make exactly one bounded re-decision. */
export async function reviewAndRedecideOnce({allocation, check, redecide} = {}) {
  if (!Array.isArray(allocation?.beats) || typeof check !== "function" || typeof redecide !== "function") throw new TypeError("editorial check needs an allocation, checker, and re-decision callback");
  const review = await check(allocation);
  if (!Array.isArray(review?.flags)) throw new TypeError("editorial check did not return flags[]");
  if (!review.flags.length) return {allocation, review, redecidedBeatIds: []};
  const request = editorialRedecisionRequest(review.flags), revised = await redecide(request);
  if (!Array.isArray(revised?.beats)) throw new TypeError("editorial re-decision did not return allocation beats");
  const before = allocation.beats.filter(row => !request.flaggedBeatIds.includes(row.beatId));
  const after = revised.beats.filter(row => !request.flaggedBeatIds.includes(row.beatId));
  const decisions = rows => rows.map(({opusDecisionReceipt: _receipt, ...row}) => row);
  if (JSON.stringify(decisions(before)) !== JSON.stringify(decisions(after))) throw Object.assign(new Error("editorial re-decision changed an unflagged beat"), {code: "QA_BLOCK", flaggedBeatIds: request.flaggedBeatIds});
  const priorByUnit = new Map(before.map(row => [`${row.beatId}@${row.wordStartMs}`, row]));
  revised.beats = revised.beats.map(row => request.flaggedBeatIds.includes(row.beatId) ? row : priorByUnit.get(`${row.beatId}@${row.wordStartMs}`) || row);
  return {allocation: revised, review, request, redecidedBeatIds: request.flaggedBeatIds};
}
