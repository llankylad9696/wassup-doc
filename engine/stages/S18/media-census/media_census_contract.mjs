import { baseInput, hashField, isObject, requireSucceeded } from "../../S08/media-provider-preflight/media_common.mjs";

export const MEDIA_CENSUS_SCHEMA_VERSION = 1;

export function validateMediaCensusInput(input = {}) {
  const errors = [];
  baseInput(input, "S18", errors);
  requireSucceeded(input.plan, "S09", "plan", errors);
  requireSucceeded(input.manifest, "S16", "manifest", errors);
  if (input.generated !== undefined && (!isObject(input.generated) || input.generated.stageId !== "S17" || input.generated.status !== "succeeded")) errors.push("generated must be a succeeded S17 result when supplied");
  if (input.transcriptDurationMs !== undefined && (!Number.isFinite(input.transcriptDurationMs) || input.transcriptDurationMs <= 0)) errors.push("transcriptDurationMs must be positive when supplied");
  if (input.manifest?.manifestHash !== undefined) hashField(input.manifest.manifestHash, "manifest.manifestHash", errors);
  return { valid: errors.length === 0, errors };
}

export function validateMediaCensusOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== MEDIA_CENSUS_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S18") errors.push("stageId must be S18");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  if (output.completeCoverage !== true) errors.push("completeCoverage must be true");
  hashField(output.censusHash, "censusHash", errors);
  return { valid: errors.length === 0, errors };
}

