import { baseInput, hashField, isObject, requireSucceeded } from "../../S08/media-provider-preflight/media_common.mjs";

export const APPLY_SELECTIONS_SCHEMA_VERSION = 1;

export function validateApplySelectionsInput(input = {}) {
  const errors = [];
  baseInput(input, "S16", errors);
  requireSucceeded(input.review, "S15", "review", errors);
  requireSucceeded(input.plan, "S09", "plan", errors);
  if (input.candidates !== undefined && (!isObject(input.candidates) || input.candidates.stageId !== "S12" || input.candidates.status !== "succeeded")) errors.push("candidates must be a succeeded S12 result when supplied");
  if (input.review?.selectionHash !== undefined) hashField(input.review.selectionHash, "review.selectionHash", errors);
  return { valid: errors.length === 0, errors };
}

export function validateApplySelectionsOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== APPLY_SELECTIONS_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S16") errors.push("stageId must be S16");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  hashField(output.manifestHash, "manifestHash", errors);
  return { valid: errors.length === 0, errors };
}

