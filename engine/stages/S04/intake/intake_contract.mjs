export const INTAKE_SCHEMA_VERSION = 1;

const SHA1 = /^[a-f0-9]{40}$/i;
const SHA256 = /^[a-f0-9]{64}$/i;
const PLACEHOLDER = /(?:TODO|TBD|<[^>]+>|\[placeholder\])/i;

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function required(value, field, errors) {
  if (typeof value !== "string" || value.trim() === "") errors.push(`${field} must be a non-empty string`);
}

function validHash(value) {
  return typeof value === "string" && SHA256.test(value);
}

export function validateIntakeInput(input = {}) {
  const errors = [];
  if (!object(input)) return { valid: false, errors: ["input must be an object"] };
  if (!object(input.preflight) || input.preflight.stageId !== "S03" || input.preflight.status !== "succeeded") errors.push("preflight must be a succeeded S03 result");
  required(input.runIdentity, "runIdentity", errors);
  required(input.projectIdentity, "projectIdentity", errors);
  required(input.episodeIdentity, "episodeIdentity", errors);
  required(input.channel, "channel", errors);
  required(input.profile, "profile", errors);
  if (typeof input.expectedHead !== "string" || !SHA1.test(input.expectedHead)) errors.push("expectedHead must be a 40-character commit SHA");
  if (typeof input.actualHead !== "string" || !SHA1.test(input.actualHead)) errors.push("actualHead must be a 40-character commit SHA");
  if (!object(input.audio)) errors.push("audio must be an object");
  else {
    if (!validHash(input.audio.sha256) && !(input.audio.bytes instanceof Uint8Array) && typeof input.audio.bytes !== "string") errors.push("audio.sha256 or audio.bytes is required");
    if (typeof input.audio.durationMs !== "number" || !Number.isFinite(input.audio.durationMs) || input.audio.durationMs <= 0) errors.push("audio.durationMs must be positive");
  }
  const scriptText = typeof input.script === "string" ? input.script : input.script?.text;
  if (typeof scriptText !== "string" || scriptText.trim() === "") errors.push("script text is required");
  else if (PLACEHOLDER.test(scriptText)) errors.push("script contains a placeholder token");
  if (input.script && typeof input.script === "object" && input.script.sha256 !== undefined && !validHash(input.script.sha256)) errors.push("script.sha256 must be SHA-256 when supplied");
  if (!object(input.rights)) errors.push("rights metadata is required");
  return { valid: errors.length === 0, errors };
}

export function validateIntakeBinding(binding = {}) {
  const errors = [];
  if (!object(binding)) return { valid: false, errors: ["binding must be an object"] };
  if (binding.schemaVersion !== INTAKE_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (binding.stageId !== "S04") errors.push("stageId must be S04");
  if (binding.atomic !== true) errors.push("binding must be marked atomic");
  if (!validHash(binding.bindingHash)) errors.push("bindingHash must be SHA-256");
  if (!validHash(binding.audio?.sha256)) errors.push("audio.sha256 must be SHA-256");
  if (!validHash(binding.script?.sha256)) errors.push("script.sha256 must be SHA-256");
  return { valid: errors.length === 0, errors };
}

