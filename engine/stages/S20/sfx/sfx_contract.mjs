import { baseInput, hashField, isObject, requireSucceeded } from "../../S08/media-provider-preflight/media_common.mjs";

export const SFX_SCHEMA_VERSION = 1;

function validateCue(cue, index, errors, durationMs) {
  if (!isObject(cue)) { errors.push(`cues[${index}] must be an object`); return; }
  if (typeof cue.cueId !== "string" || cue.cueId.trim() === "") errors.push(`cues[${index}].cueId is required`);
  if (typeof cue.kind !== "string" || cue.kind.trim() === "") errors.push(`cues[${index}].kind is required`);
  if (!Number.isFinite(cue.startMs) || !Number.isFinite(cue.endMs) || cue.startMs < 0 || cue.endMs <= cue.startMs) errors.push(`cues[${index}] must have a positive start/end interval`);
  if (Number.isFinite(durationMs) && cue.endMs > durationMs) errors.push(`cues[${index}] exceeds census duration`);
  if (!["owned", "generated"].includes(cue.source)) errors.push(`cues[${index}].source must be owned or generated`);
  hashField(cue.mediaSha256, `cues[${index}].mediaSha256`, errors);
  if (!isObject(cue.rights)) errors.push(`cues[${index}].rights is required`);
  if (!isObject(cue.provenance)) errors.push(`cues[${index}].provenance is required`);
  if (cue.volumeDb !== undefined && !Number.isFinite(cue.volumeDb)) errors.push(`cues[${index}].volumeDb must be finite`);
}

export function validateSfxInput(input = {}) {
  const errors = [];
  baseInput(input, "S20", errors);
  requireSucceeded(input.census, "S18", "census", errors);
  requireSucceeded(input.music, "S19", "music", errors);
  if (!Array.isArray(input.cues)) errors.push("cues must be an array");
  const durationMs = input.durationMs ?? input.census?.census?.durationMs;
  for (const [index, cue] of (input.cues ?? []).entries()) validateCue(cue, index, errors, durationMs);
  if ((input.cues ?? []).length > 0) {
    if (typeof input.producerId !== "string" || !input.producerId.trim()) errors.push("producerId is required when cues are supplied");
    if (typeof input.reviewerId !== "string" || !input.reviewerId.trim()) errors.push("reviewerId is required when cues are supplied");
    if (input.producerId === input.reviewerId) errors.push("producerId and reviewerId must differ");
  }
  if (input.reviews !== undefined && !Array.isArray(input.reviews)) errors.push("reviews must be an array when supplied");
  for (const [index, review] of (input.reviews ?? []).entries()) {
    if (!isObject(review) || typeof review.cueId !== "string" || review.decision !== "final") errors.push(`reviews[${index}] must attest a final cue decision`);
  }
  return { valid: errors.length === 0, errors };
}

export function validateSfxOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== SFX_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S20") errors.push("stageId must be S20");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  if (!isObject(output.manifest)) errors.push("manifest must be an object");
  hashField(output.sfxManifestHash, "sfxManifestHash", errors);
  return { valid: errors.length === 0, errors };
}
