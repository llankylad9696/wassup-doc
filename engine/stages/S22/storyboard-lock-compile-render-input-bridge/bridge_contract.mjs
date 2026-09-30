import { baseInput, hashField, isObject, requireSucceeded } from "../../S08/media-provider-preflight/media_common.mjs";

export const BRIDGE_SCHEMA_VERSION = 1;

export function validateBridgeInput(input = {}) {
  const errors = [];
  baseInput(input, "S22", errors);
  requireSucceeded(input.storyboard, "S21", "storyboard", errors);
  requireSucceeded(input.census, "S18", "census", errors);
  requireSucceeded(input.music, "S19", "music", errors);
  requireSucceeded(input.sfx, "S20", "sfx", errors);
  requireSucceeded(input.transcript, "S05", "transcript", errors);
  if (input.storyboard?.locked !== true) errors.push("storyboard must be locked");
  const scenes = input.storyboard?.storyboard?.scenes ?? input.storyboard?.scenes;
  if (!Array.isArray(scenes) || scenes.length === 0) errors.push("locked storyboard must contain scenes");
  for (const [index, scene] of (Array.isArray(scenes) ? scenes : []).entries()) {
    if (!isObject(scene)) { errors.push(`locked storyboard scenes[${index}] must be an object`); continue; }
    if (scene.treatments !== undefined && !Array.isArray(scene.treatments)) errors.push(`locked storyboard scenes[${index}].treatments must be an array`);
    for (const [treatmentIndex, treatment] of (scene.treatments ?? []).entries()) {
      if (!isObject(treatment)) { errors.push(`locked storyboard scenes[${index}].treatments[${treatmentIndex}] must be an object`); continue; }
      if (treatment.treatmentLadder !== undefined && !Array.isArray(treatment.treatmentLadder)) errors.push(`locked storyboard scenes[${index}].treatments[${treatmentIndex}].treatmentLadder must be an array`);
    }
  }
  if (input.fps !== undefined && (!Number.isFinite(input.fps) || input.fps <= 0)) errors.push("fps must be positive");
  hashField(input.storyboard?.storyboardHash, "storyboard.storyboardHash", errors);
  hashField(input.census?.censusHash, "census.censusHash", errors);
  if (input.music?.musicManifestHash !== undefined) hashField(input.music.musicManifestHash, "music.musicManifestHash", errors);
  if (input.sfx?.sfxManifestHash !== undefined) hashField(input.sfx.sfxManifestHash, "sfx.sfxManifestHash", errors);
  return { valid: errors.length === 0, errors };
}

export function validateBridgeOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== BRIDGE_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S22") errors.push("stageId must be S22");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  hashField(output.renderInputHash, "renderInputHash", errors);
  hashField(output.geometryHash, "geometryHash", errors);
  if (output.renderInput && (!Array.isArray(output.renderInput.scenes) || output.renderInput.scenes.some((scene) => scene.treatments !== undefined && !Array.isArray(scene.treatments)))) errors.push("renderInput scenes must retain treatments[] when supplied");
  return { valid: errors.length === 0, errors };
}
