import { baseInput, hashField, isObject, requireSucceeded } from "../../S08/media-provider-preflight/media_common.mjs";

export const DELIVERY_VERIFICATION_SCHEMA_VERSION = 1;

function requiredPositiveNumber(value, field, errors) {
  if (!Number.isFinite(value) || value <= 0) errors.push(`${field} must be positive`);
}

function validateFinalMedia(media, errors) {
  if (!isObject(media)) {
    errors.push("finalMedia must be an object");
    return;
  }
  hashField(media.sha256 ?? media.mediaSha256, "finalMedia.sha256", errors);
  if (!Number.isInteger(media.bytes) || media.bytes <= 0) errors.push("finalMedia.bytes must be a positive integer");
  requiredPositiveNumber(media.durationMs, "finalMedia.durationMs", errors);
  if (media.decode !== true && media.decodeStatus !== "passed") errors.push("finalMedia must have a successful decode check");
  if (media.audioMix !== true && media.audioMixStatus !== "passed") errors.push("finalMedia must have a successful audio-mix check");
  if (media.metadata !== true && media.metadataStatus !== "passed") errors.push("finalMedia must have a successful metadata check");
  if (typeof media.path !== "string" || !media.path.trim()) errors.push("finalMedia.path is required");
}

export function validateDeliveryVerificationInput(input = {}) {
  const errors = [];
  baseInput(input, "S28", errors);
  requireSucceeded(input.route, "S26", "route", errors);
  requireSucceeded(input.assembly, "S25", "assembly", errors);
  requireSucceeded(input.qa, "S27", "qa", errors);
  if (input.route?.route !== "fresh-final" && input.route?.target !== "fresh-final") errors.push("route must be a fresh-final route");
  validateFinalMedia(input.finalMedia, errors);
  if (!isObject(input.audioEvidence)) errors.push("audioEvidence is required");
  if (!isObject(input.metadataEvidence)) errors.push("metadataEvidence is required");
  if (!isObject(input.runMap)) errors.push("runMap is required");
  if (input.qa?.semanticQaHash !== undefined) hashField(input.qa.semanticQaHash, "qa.semanticQaHash", errors);
  return { valid: errors.length === 0, errors };
}

export function validateDeliveryVerificationOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== DELIVERY_VERIFICATION_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S28") errors.push("stageId must be S28");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  if (output.allChecksPassed !== true) errors.push("allChecksPassed must be true");
  hashField(output.deliveryVerificationHash, "deliveryVerificationHash", errors);
  return { valid: errors.length === 0, errors };
}
