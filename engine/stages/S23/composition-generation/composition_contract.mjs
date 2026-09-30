import { baseInput, hashField, isObject, requireSucceeded } from "../../S08/media-provider-preflight/media_common.mjs";

export const COMPOSITION_SCHEMA_VERSION = 1;

function requireEpisodeMode(value, errors) {
  if (typeof value === "string") {
    if (!value.trim()) errors.push("episodeMode must be a non-empty string");
    return;
  }
  if (!isObject(value)) {
    errors.push("episodeMode must be a non-empty string or object");
    return;
  }
  const name = value.name ?? value.mode ?? value.profile;
  if (typeof name !== "string" || !name.trim()) errors.push("episodeMode.name must be a non-empty string");
}

/** Validate only the hash-bound S22 render-input boundary. */
export function validateCompositionInput(input = {}) {
  const errors = [];
  baseInput(input, "S23", errors);
  const bridge = input.bridge ?? input.renderInputSource;
  requireSucceeded(bridge, "S22", "bridge", errors);
  if (!isObject(bridge?.renderInput)) errors.push("bridge.renderInput must be an object");
  hashField(bridge?.renderInputHash, "bridge.renderInputHash", errors);
  hashField(bridge?.geometryHash, "bridge.geometryHash", errors);
  const scenes = bridge?.renderInput?.scenes;
  if (!Array.isArray(scenes) || scenes.length === 0) errors.push("bridge.renderInput.scenes must be a non-empty array");
  for (const [index, scene] of (Array.isArray(scenes) ? scenes : []).entries()) {
    if (!isObject(scene)) { errors.push(`bridge.renderInput.scenes[${index}] must be an object`); continue; }
    if (scene.treatments !== undefined && !Array.isArray(scene.treatments)) errors.push(`bridge.renderInput.scenes[${index}].treatments must be an array`);
    for (const [treatmentIndex, treatment] of (scene.treatments ?? []).entries()) {
      if (!isObject(treatment)) errors.push(`bridge.renderInput.scenes[${index}].treatments[${treatmentIndex}] must be an object`);
      else if (treatment.treatmentLadder !== undefined && !Array.isArray(treatment.treatmentLadder)) errors.push(`bridge.renderInput.scenes[${index}].treatments[${treatmentIndex}].treatmentLadder must be an array`);
    }
  }
  requireEpisodeMode(input.episodeMode, errors);
  return { valid: errors.length === 0, errors };
}

export function validateCompositionOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== COMPOSITION_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S23") errors.push("stageId must be S23");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  hashField(output.renderPlanHash, "renderPlanHash", errors);
  hashField(output.chapterSetHash, "chapterSetHash", errors);
  if (!Array.isArray(output.chapters) || output.chapters.length === 0) errors.push("chapters must be a non-empty array");
  if (!isObject(output.renderPlan)) errors.push("renderPlan must be an object");
  for (const [index, chapter] of (Array.isArray(output.chapters) ? output.chapters : []).entries()) {
    if (!isObject(chapter)) { errors.push(`chapters[${index}] must be an object`); continue; }
    if (chapter.treatments !== undefined && !Array.isArray(chapter.treatments)) errors.push(`chapters[${index}].treatments must be an array`);
    if (chapter.treatmentLadder !== undefined && !Array.isArray(chapter.treatmentLadder)) errors.push(`chapters[${index}].treatmentLadder must be an array`);
  }
  return { valid: errors.length === 0, errors };
}
