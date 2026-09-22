import { hashField, isObject, baseInput, requireSucceeded } from "../../S08/media-provider-preflight/media_common.mjs";

export const DELIVERY_FINALIZATION_SCHEMA_VERSION = 1;

export function validateFinalizationInput(input = {}) {
  const errors = [];
  baseInput(input, "S29", errors);
  requireSucceeded(input.verification, "S28", "verification", errors);
  if (input.verification?.allChecksPassed !== true) errors.push("verification must report allChecksPassed=true");
  hashField(input.verification?.deliveryVerificationHash, "verification.deliveryVerificationHash", errors);
  return { valid: errors.length === 0, errors };
}

export function validateFinalizationOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== DELIVERY_FINALIZATION_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S29") errors.push("stageId must be S29");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  if (output.complete !== true) errors.push("complete must be true");
  hashField(output.deliveryCompleteHash, "deliveryCompleteHash", errors);
  return { valid: errors.length === 0, errors };
}
