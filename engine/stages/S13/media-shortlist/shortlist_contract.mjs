import { baseInput, hashField, isObject, requireSucceeded } from "../../S08/media-provider-preflight/media_common.mjs";

export const SHORTLIST_SCHEMA_VERSION = 1;

export function validateShortlistInput(input = {}) {
  const errors = [];
  baseInput(input, "S13", errors);
  requireSucceeded(input.candidates, "S12", "candidates", errors);
  requireSucceeded(input.plan, "S09", "plan", errors);
  if (input.assignmentHints !== undefined && !Array.isArray(input.assignmentHints)) errors.push("assignmentHints must be an array when supplied");
  if (input.candidates?.batchHash !== undefined) hashField(input.candidates.batchHash, "candidates.batchHash", errors);
  return { valid: errors.length === 0, errors };
}

export function validateShortlistOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== SHORTLIST_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S13") errors.push("stageId must be S13");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  hashField(output.shortlistHash, "shortlistHash", errors);
  return { valid: errors.length === 0, errors };
}

