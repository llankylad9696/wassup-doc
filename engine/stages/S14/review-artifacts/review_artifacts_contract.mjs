import { baseInput, hashField, isObject, requireSucceeded } from "../../S08/media-provider-preflight/media_common.mjs";

export const REVIEW_ARTIFACTS_SCHEMA_VERSION = 1;

export function validateReviewArtifactsInput(input = {}) {
  const errors = [];
  baseInput(input, "S14", errors);
  requireSucceeded(input.shortlist, "S13", "shortlist", errors);
  if (!Array.isArray(input.artifacts)) errors.push("artifacts must be an array");
  for (const [index, artifact] of (input.artifacts ?? []).entries()) {
    if (!isObject(artifact)) { errors.push(`artifacts[${index}] must be an object`); continue; }
    if (typeof artifact.assignmentIdentity !== "string" || artifact.assignmentIdentity.trim() === "") errors.push(`artifacts[${index}].assignmentIdentity is required`);
    hashField(artifact.artifactSha256, `artifacts[${index}].artifactSha256`, errors);
    if (artifact.readable !== true) errors.push(`artifacts[${index}] must be marked readable`);
  }
  return { valid: errors.length === 0, errors };
}

export function validateReviewArtifactsOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== REVIEW_ARTIFACTS_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S14") errors.push("stageId must be S14");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  hashField(output.artifactManifestHash, "artifactManifestHash", errors);
  return { valid: errors.length === 0, errors };
}

