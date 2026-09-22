import { baseInput, hashField, isObject, requireSucceeded } from "../../S08/media-provider-preflight/media_common.mjs";

export const PROJECT_CLOSE_SCHEMA_VERSION = 1;

export function validateProjectCloseInput(input = {}) {
  const errors = [];
  baseInput(input, "S30", errors);
  requireSucceeded(input.completion, "S29", "completion", errors);
  if (input.completion?.complete !== true) errors.push("completion must be complete");
  hashField(input.completion?.deliveryCompleteHash, "completion.deliveryCompleteHash", errors);
  if (!Array.isArray(input.retainedEvidence) || input.retainedEvidence.length === 0) errors.push("retainedEvidence must be a non-empty array");
  for (const [index, evidence] of (input.retainedEvidence ?? []).entries()) {
    if (!isObject(evidence)) {
      errors.push(`retainedEvidence[${index}] must be an object`);
      continue;
    }
    if (typeof evidence.path !== "string" || !evidence.path.trim()) errors.push(`retainedEvidence[${index}].path is required`);
    hashField(evidence.sha256, `retainedEvidence[${index}].sha256`, errors);
  }
  return { valid: errors.length === 0, errors };
}

export function validateProjectCloseOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== PROJECT_CLOSE_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S30") errors.push("stageId must be S30");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  if (output.closed !== true) errors.push("closed must be true");
  if (output.destructiveReset !== false) errors.push("destructiveReset must be false");
  hashField(output.projectCloseHash, "projectCloseHash", errors);
  return { valid: errors.length === 0, errors };
}
