import { baseInput, hashField, isObject, nonEmptyArray, requireSucceeded, requiredString } from "../../S08/media-provider-preflight/media_common.mjs";

export const MEDIA_REVIEW_SCHEMA_VERSION = 1;
export const REVIEW_DECISION = Object.freeze({ FINAL: "final", PROVISIONAL: "provisional", REJECTED: "rejected" });

export function validateMediaReviewInput(input = {}) {
  const errors = [];
  baseInput(input, "S15", errors);
  requireSucceeded(input.artifacts, "S14", "artifacts", errors);
  requireSucceeded(input.shortlist, "S13", "shortlist", errors);
  requireSucceeded(input.plan, "S09", "plan", errors);
  requiredString(input.producerId, "producerId", errors);
  requiredString(input.reviewerId, "reviewerId", errors);
  if (input.producerId === input.reviewerId) errors.push("producerId and reviewerId must differ");
  if (!nonEmptyArray(input.decisions, "decisions", errors)) return { valid: errors.length === 0, errors };
  input.decisions.forEach((decision, index) => {
    if (!isObject(decision)) { errors.push(`decisions[${index}] must be an object`); return; }
    if (typeof decision.assignmentIdentity !== "string" || decision.assignmentIdentity.trim() === "") errors.push(`decisions[${index}].assignmentIdentity is required`);
    if (!Object.values(REVIEW_DECISION).includes(decision.decision)) errors.push(`decisions[${index}].decision must be final, provisional or rejected`);
    if (decision.candidateSha256 !== undefined) hashField(decision.candidateSha256, `decisions[${index}].candidateSha256`, errors);
  });
  return { valid: errors.length === 0, errors };
}

export function validateMediaReviewOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== MEDIA_REVIEW_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S15") errors.push("stageId must be S15");
  if (!['succeeded', 'blocked'].includes(output.status)) errors.push("status must be succeeded or blocked");
  if (output.status === "succeeded") hashField(output.selectionHash, "selectionHash", errors);
  return { valid: errors.length === 0, errors };
}

