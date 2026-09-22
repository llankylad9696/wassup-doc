import { baseInput, hashField, isObject, requireSucceeded } from "../../S08/media-provider-preflight/media_common.mjs";

export const SLICE_AUDIT_SCHEMA_VERSION = 1;
export const AUDIT_NAMES = Object.freeze(["structural", "sequence", "text", "layout", "content", "media"]);

export function validateSliceAuditInput(input = {}) {
  const errors = [];
  baseInput(input, "S24", errors);
  const composition = input.composition ?? input.s23;
  requireSucceeded(composition, "S23", "composition", errors);
  hashField(composition?.renderPlanHash, "composition.renderPlanHash", errors);
  hashField(composition?.chapterSetHash, "composition.chapterSetHash", errors);
  if (!Array.isArray(composition?.chapters) || composition.chapters.length === 0) errors.push("composition.chapters must be a non-empty array");
  if (input.slice !== undefined && !Array.isArray(input.slice) && !isObject(input.slice)) errors.push("slice must be an array or object when supplied");
  return { valid: errors.length === 0, errors };
}

export function validateSliceAuditOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== SLICE_AUDIT_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S24") errors.push("stageId must be S24");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  hashField(output.sliceHash, "sliceHash", errors);
  hashField(output.auditPassHash, "auditPassHash", errors);
  if (!Array.isArray(output.slices) || output.slices.length === 0) errors.push("slices must be a non-empty array");
  if (!isObject(output.audits)) errors.push("audits must be an object");
  for (const name of AUDIT_NAMES) {
    if (output.audits && output.audits[name]?.status !== "passed") errors.push(`${name} audit must be passed`);
  }
  return { valid: errors.length === 0, errors };
}

