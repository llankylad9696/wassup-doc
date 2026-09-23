import { baseInput, hashField, isObject, requireSucceeded } from "../../S08/media-provider-preflight/media_common.mjs";

export const GENERATED_RESIDUALS_SCHEMA_VERSION = 1;

export function validateGeneratedResidualsInput(input = {}) {
  const errors = [];
  baseInput(input, "S17", errors);
  requireSucceeded(input.manifest, "S16", "manifest", errors);
  if (input.residuals !== undefined && !Array.isArray(input.residuals)) errors.push("residuals must be an array when supplied");
  for (const [index, residual] of (input.residuals ?? []).entries()) {
    if (!isObject(residual)) { errors.push(`residuals[${index}] must be an object`); continue; }
    if (typeof residual.residualId !== "string" || residual.residualId.trim() === "") errors.push(`residuals[${index}].residualId is required`);
    if (residual.generatedSha256 !== undefined) hashField(residual.generatedSha256, `residuals[${index}].generatedSha256`, errors);
    if (residual.reviewAttestationHash !== undefined) hashField(residual.reviewAttestationHash, `residuals[${index}].reviewAttestationHash`, errors);
  }
  return { valid: errors.length === 0, errors };
}

export function validateGeneratedResidualsOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== GENERATED_RESIDUALS_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S17") errors.push("stageId must be S17");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  hashField(output.generatedManifestHash, "generatedManifestHash", errors);
  return { valid: errors.length === 0, errors };
}

