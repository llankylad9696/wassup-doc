import { baseInput, hashField, isObject, requireSucceeded } from "../../S08/media-provider-preflight/media_common.mjs";

export const STORYBOARD_SCHEMA_VERSION = 1;

function validateScene(scene, index, errors, durationMs) {
  if (!isObject(scene)) { errors.push(`scenes[${index}] must be an object`); return; }
  if (typeof scene.sceneId !== "string" || !scene.sceneId.trim()) errors.push(`scenes[${index}].sceneId is required`);
  if (!Number.isFinite(scene.startMs) || !Number.isFinite(scene.endMs) || scene.startMs < 0 || scene.endMs <= scene.startMs) errors.push(`scenes[${index}] must have a positive interval`);
  if (Number.isFinite(durationMs) && scene.endMs > durationMs) errors.push(`scenes[${index}] exceeds census duration`);
  if (!Array.isArray(scene.allocationIds)) errors.push(`scenes[${index}].allocationIds must be an array`);
  if (scene.transition !== undefined && typeof scene.transition !== "string") errors.push(`scenes[${index}].transition must be a string when supplied`);
  if (scene.treatments !== undefined && !Array.isArray(scene.treatments)) errors.push(`scenes[${index}].treatments must be an array when supplied`);
  for (const [treatmentIndex, treatment] of (scene.treatments ?? []).entries()) {
    if (!isObject(treatment)) { errors.push(`scenes[${index}].treatments[${treatmentIndex}] must be an object`); continue; }
    for (const field of ["topicPoolMatch", "generatedResidual", "catalogItem", "catalogBindings"]) {
      if (treatment[field] !== undefined && treatment[field] !== null && !isObject(treatment[field])) errors.push(`scenes[${index}].treatments[${treatmentIndex}].${field} must be an object`);
    }
    if (treatment.treatmentLadder !== undefined && !Array.isArray(treatment.treatmentLadder)) errors.push(`scenes[${index}].treatments[${treatmentIndex}].treatmentLadder must be an array`);
    if (treatment.motionTreatment !== undefined && typeof treatment.motionTreatment !== "string") errors.push(`scenes[${index}].treatments[${treatmentIndex}].motionTreatment must be a string`);
  }
}

export function validateStoryboardInput(input = {}) {
  const errors = [];
  baseInput(input, "S21", errors);
  requireSucceeded(input.census, "S18", "census", errors);
  requireSucceeded(input.music, "S19", "music", errors);
  requireSucceeded(input.sfx, "S20", "sfx", errors);
  if (typeof input.producerId !== "string" || !input.producerId.trim()) errors.push("producerId is required");
  if (!Array.isArray(input.revisions) || input.revisions.length === 0) errors.push("revisions must be a non-empty array");
  if (Array.isArray(input.revisions) && input.revisions.length > 3) errors.push("maximum three reviewed revisions are permitted");
  const durationMs = input.durationMs ?? input.census?.census?.durationMs;
  for (const [index, revision] of (input.revisions ?? []).entries()) {
    if (!isObject(revision)) { errors.push(`revisions[${index}] must be an object`); continue; }
    if (typeof revision.revisionId !== "string" || !revision.revisionId.trim()) errors.push(`revisions[${index}].revisionId is required`);
    if (!Array.isArray(revision.scenes) || revision.scenes.length === 0) errors.push(`revisions[${index}].scenes must be a non-empty array`);
    for (const [sceneIndex, scene] of (revision.scenes ?? []).entries()) validateScene(scene, sceneIndex, errors, durationMs);
    if (!isObject(revision.review)) errors.push(`revisions[${index}].review is required`);
    else {
      if (typeof revision.review.reviewerId !== "string" || !revision.review.reviewerId.trim()) errors.push(`revisions[${index}].review.reviewerId is required`);
      if (revision.review.reviewerId === input.producerId) errors.push(`revisions[${index}] reviewer must differ from producer`);
      if (typeof revision.review.clean !== "boolean") errors.push(`revisions[${index}].review.clean must be boolean`);
      if (!Array.isArray(revision.review.findings)) errors.push(`revisions[${index}].review.findings must be an array`);
    }
  }
  hashField(input.census?.censusHash, "census.censusHash", errors);
  if (input.music?.musicManifestHash !== undefined) hashField(input.music.musicManifestHash, "music.musicManifestHash", errors);
  if (input.sfx?.sfxManifestHash !== undefined) hashField(input.sfx.sfxManifestHash, "sfx.sfxManifestHash", errors);
  return { valid: errors.length === 0, errors };
}

export function validateStoryboardOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== STORYBOARD_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S21") errors.push("stageId must be S21");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  if (output.locked !== true) errors.push("locked must be true");
  hashField(output.storyboardHash, "storyboardHash", errors);
  return { valid: errors.length === 0, errors };
}
