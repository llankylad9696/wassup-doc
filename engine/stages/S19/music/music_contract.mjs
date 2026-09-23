import { baseInput, hashField, isObject, requireSucceeded } from "../../S08/media-provider-preflight/media_common.mjs";

export const MUSIC_SCHEMA_VERSION = 1;

function validateCue(cue, index, errors, durationMs) {
  if (!isObject(cue)) { errors.push(`cues[${index}] must be an object`); return; }
  if (typeof cue.cueId !== "string" || cue.cueId.trim() === "") errors.push(`cues[${index}].cueId is required`);
  if (!Number.isFinite(cue.startMs) || !Number.isFinite(cue.endMs) || cue.startMs < 0 || cue.endMs <= cue.startMs) errors.push(`cues[${index}] must have a positive start/end interval`);
  if (Number.isFinite(durationMs) && cue.endMs > durationMs) errors.push(`cues[${index}] exceeds census duration`);
  if (!["owned", "generated", "silence"].includes(cue.source)) errors.push(`cues[${index}].source must be owned, generated, or silence`);
  if (cue.source !== "silence") {
    hashField(cue.mediaSha256, `cues[${index}].mediaSha256`, errors);
    if (!isObject(cue.rights)) errors.push(`cues[${index}].rights is required`);
    if (!isObject(cue.provenance)) errors.push(`cues[${index}].provenance is required`);
  }
  if (cue.volumeDb !== undefined && !Number.isFinite(cue.volumeDb)) errors.push(`cues[${index}].volumeDb must be finite`);
}

export function validateMusicInput(input = {}) {
  const errors = [];
  baseInput(input, "S19", errors);
  requireSucceeded(input.census, "S18", "census", errors);
  if (!Array.isArray(input.cues)) errors.push("cues must be an array");
  const durationMs = input.durationMs ?? input.census?.census?.durationMs;
  for (const [index, cue] of (input.cues ?? []).entries()) validateCue(cue, index, errors, durationMs);
  if (input.producerId !== undefined && (typeof input.producerId !== "string" || !input.producerId.trim())) errors.push("producerId must be a non-empty string when supplied");
  if (input.reviewerId !== undefined && (typeof input.reviewerId !== "string" || !input.reviewerId.trim())) errors.push("reviewerId must be a non-empty string when supplied");
  if ((input.cues ?? []).length > 0 && input.producerId === input.reviewerId) errors.push("producerId and reviewerId must differ");
  if (input.reviews !== undefined && !Array.isArray(input.reviews)) errors.push("reviews must be an array when supplied");
  for (const [index, review] of (input.reviews ?? []).entries()) {
    if (!isObject(review) || typeof review.cueId !== "string" || review.decision !== "final") errors.push(`reviews[${index}] must attest a final cue decision`);
  }
  return { valid: errors.length === 0, errors };
}

export function validateMusicOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== MUSIC_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S19") errors.push("stageId must be S19");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  if (!isObject(output.manifest)) errors.push("manifest must be an object");
  hashField(output.musicManifestHash, "musicManifestHash", errors);
  return { valid: errors.length === 0, errors };
}
