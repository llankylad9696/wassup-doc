import { baseInput, hashField, isObject, nonEmptyArray, requireSucceeded } from "../../S08/media-provider-preflight/media_common.mjs";

export const CANDIDATES_SCHEMA_VERSION = 1;
export const CANDIDATE_STATUS = Object.freeze({ AVAILABLE: "available", REUSED: "reused", DEFERRED: "deferred", REJECTED: "rejected" });

export function validateCandidatesInput(input = {}) {
  const errors = [];
  baseInput(input, "S12", errors);
  if (!isObject(input.review) || input.review.stageId !== "S11" || !["succeeded", "deferred"].includes(input.review.status)) errors.push("review must be an S11 review result");
  if (!isObject(input.plan) || input.plan.stageId !== "S09" || input.plan.status !== "succeeded") errors.push("plan must be a succeeded S09 result");
  if (!isObject(input.preflight) || input.preflight.stageId !== "S08" || !["succeeded", "deferred"].includes(input.preflight.status)) errors.push("preflight must be a current S08 result");
  if (input.candidates !== undefined && !Array.isArray(input.candidates)) errors.push("candidates must be an array when supplied");
  for (const [index, candidate] of (input.candidates ?? []).entries()) {
    if (!isObject(candidate)) { errors.push(`candidates[${index}] must be an object`); continue; }
    if (typeof candidate.candidateId !== "string" || candidate.candidateId.trim() === "") errors.push(`candidates[${index}].candidateId is required`);
    hashField(candidate.sha256, `candidates[${index}].sha256`, errors);
    if (!isObject(candidate.rights)) errors.push(`candidates[${index}].rights is required`);
  }
  return { valid: errors.length === 0, errors };
}

export function validateCandidatesOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== CANDIDATES_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S12") errors.push("stageId must be S12");
  if (!["succeeded", "deferred", "blocked"].includes(output.status)) errors.push("status must be succeeded, deferred or blocked");
  if (output.status === "succeeded") hashField(output.batchHash, "batchHash", errors);
  return { valid: errors.length === 0, errors };
}

