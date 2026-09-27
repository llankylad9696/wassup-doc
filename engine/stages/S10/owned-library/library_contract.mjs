import { baseInput, hashField, isObject, requireSucceeded } from "../../S08/media-provider-preflight/media_common.mjs";

export const OWNED_LIBRARY_SCHEMA_VERSION = 1;

export function validateOwnedLibraryInput(input = {}) {
  const errors = [];
  baseInput(input, "S10", errors);
  requireSucceeded(input.plan, "S09", "plan", errors);
  if (!Array.isArray(input.library)) {
    errors.push("library must be an array");
    return { valid: false, errors };
  }
  input.library.forEach((item, index) => {
    if (!isObject(item)) { errors.push(`library[${index}] must be an object`); return; }
    if (typeof item.candidateId !== "string" || item.candidateId.trim() === "") errors.push(`library[${index}].candidateId is required`);
    hashField(item.sha256, `library[${index}].sha256`, errors);
    if (!isObject(item.rights)) errors.push(`library[${index}].rights is required`);
  });
  return { valid: errors.length === 0, errors };
}

export function validateOwnedLibraryOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== OWNED_LIBRARY_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S10") errors.push("stageId must be S10");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  hashField(output.inventoryHash, "inventoryHash", errors);
  return { valid: errors.length === 0, errors };
}
