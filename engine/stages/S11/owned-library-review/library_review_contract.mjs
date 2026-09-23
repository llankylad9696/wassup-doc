import { baseInput, hashField, isObject, nonEmptyArray, requireSucceeded, requiredString } from "../../S08/media-provider-preflight/media_common.mjs";

export const OWNED_LIBRARY_REVIEW_SCHEMA_VERSION = 1;

export function validateOwnedLibraryReviewInput(input = {}) {
  const errors = [];
  baseInput(input, "S11", errors);
  requireSucceeded(input.inventory, "S10", "inventory", errors);
  if (!isObject(input.policy)) errors.push("policy must be an object");
  requiredString(input.producerId, "producerId", errors);
  requiredString(input.reviewerId, "reviewerId", errors);
  if (input.producerId === input.reviewerId) errors.push("producerId and reviewerId must differ");
  if (!nonEmptyArray(input.reviews, "reviews", errors)) return { valid: errors.length === 0, errors };
  input.reviews.forEach((review, index) => {
    if (!isObject(review)) { errors.push(`reviews[${index}] must be an object`); return; }
    if (typeof review.candidateId !== "string" || review.candidateId.trim() === "") errors.push(`reviews[${index}].candidateId is required`);
    if (!["approved", "rejected", "deferred"].includes(review.decision)) errors.push(`reviews[${index}].decision must be approved, rejected or deferred`);
    if (review.mediaSha256 !== undefined) hashField(review.mediaSha256, `reviews[${index}].mediaSha256`, errors);
  });
  return { valid: errors.length === 0, errors };
}

export function validateOwnedLibraryReviewOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== OWNED_LIBRARY_REVIEW_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S11") errors.push("stageId must be S11");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  hashField(output.attestationHash, "attestationHash", errors);
  hashField(output.inventoryHash, "inventoryHash", errors);
  return { valid: errors.length === 0, errors };
}

