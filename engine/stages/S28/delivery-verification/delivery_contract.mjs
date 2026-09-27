import { SHA256, baseInput, hashField, isObject, requireSucceeded } from "../../S08/media-provider-preflight/media_common.mjs";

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
  if (input.route?.route !== "fresh-final-verification" && input.route?.target !== "fresh-final-verification") errors.push("route must be the current S26 fresh-final-verification route");
  validateFinalMedia(input.finalMedia, errors);
  if (input.assembly?.resultStatus !== "succeeded") errors.push("assembly must carry a succeeded S25 result");
  const outputMedia = input.assembly?.runSummary?.outputMedia ?? input.assembly?.outputMedia;
  const outputHash = outputMedia?.mp4Hash ?? outputMedia?.sha256 ?? outputMedia?.mediaSha256;
  const finalHash = input.finalMedia?.sha256 ?? input.finalMedia?.mediaSha256;
  if (typeof outputHash !== "string" || !SHA256.test(outputHash)) errors.push("assembly outputMedia must bind the final MP4 hash");
  else if (typeof finalHash === "string" && outputHash.toLowerCase() !== finalHash.toLowerCase()) errors.push("finalMedia hash does not match the S25 assembled MP4");
  if (outputMedia?.path && input.finalMedia?.path && outputMedia.path.replaceAll("\\", "/") !== input.finalMedia.path.replaceAll("\\", "/")) errors.push("finalMedia path does not match the S25 assembled MP4");
  if (!isObject(input.audioEvidence)) errors.push("audioEvidence is required");
  else {
    hashField(input.audioEvidence.mixHash, "audioEvidence.mixHash", errors);
    if (input.audioEvidence.verified !== true) errors.push("audioEvidence must be verified");
  }
  if (!isObject(input.metadataEvidence)) errors.push("metadataEvidence is required");
  else {
    if (input.metadataEvidence.verified !== true) errors.push("metadataEvidence must be verified");
    if (typeof input.metadataEvidence.title !== "string" || !input.metadataEvidence.title.trim()) errors.push("metadataEvidence.title is required");
    if (input.metadataEvidence.finalMediaSha256 !== finalHash) errors.push("metadataEvidence must bind the current final MP4 hash");
  }
  if (!isObject(input.runMap)) errors.push("runMap is required");
  else {
    if (input.runMap.verified !== true) errors.push("runMap must be verified");
    if (input.runMap.runIdentity !== input.runIdentity || input.runMap.projectIdentity !== input.projectIdentity || input.runMap.episodeIdentity !== input.episodeIdentity) errors.push("runMap identity does not match the current delivery run");
  }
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
