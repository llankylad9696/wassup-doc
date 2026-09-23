import { baseInput, hashField, isObject, nonEmptyArray, requireSucceeded } from "../../S08/media-provider-preflight/media_common.mjs";

export const MEDIA_PLAN_SCHEMA_VERSION = 1;

export function validateMediaPlanInput(input = {}) {
  const errors = [];
  baseInput(input, "S09", errors);
  requireSucceeded(input.preflight, "S08", "preflight", errors);
  if (typeof input.durationMs !== "number" || !Number.isFinite(input.durationMs) || input.durationMs <= 0) errors.push("durationMs must be positive");
  if (!nonEmptyArray(input.allocations, "allocations", errors)) return { valid: errors.length === 0, errors };
  input.allocations.forEach((allocation, index) => {
    if (!isObject(allocation)) { errors.push(`allocations[${index}] must be an object`); return; }
    if (typeof allocation.id !== "string" || allocation.id.trim() === "") errors.push(`allocations[${index}].id is required`);
    if (!Number.isFinite(allocation.startMs) || !Number.isFinite(allocation.endMs) || allocation.endMs <= allocation.startMs) errors.push(`allocations[${index}] must have a positive start/end interval`);
    if (allocation.startMs < 0 || allocation.endMs > input.durationMs) errors.push(`allocations[${index}] must fit within durationMs`);
    if (typeof allocation.intent !== "string" || allocation.intent.trim() === "") errors.push(`allocations[${index}].intent is required`);
  });
  return { valid: errors.length === 0, errors };
}

export function validateMediaPlanOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== MEDIA_PLAN_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S09") errors.push("stageId must be S09");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  if (!Array.isArray(output.allocations)) errors.push("allocations must be an array");
  hashField(output.planHash, "planHash", errors);
  return { valid: errors.length === 0, errors };
}
