export const PRODUCTION_MODE_SCHEMA_VERSION = 1;

const SHA1 = /^[a-f0-9]{40}$/i;
const SHA256 = /^[a-f0-9]{64}$/i;

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function required(value, field, errors) {
  if (typeof value !== "string" || value.trim() === "") errors.push(`${field} must be a non-empty string`);
}

export function validateProductionModeInput(input = {}) {
  const errors = [];
  if (!object(input)) return { valid: false, errors: ["input must be an object"] };
  if (!object(input.resume) || input.resume.stageId !== "S01" || input.resume.status !== "succeeded") errors.push("resume must be a succeeded S01 decision");
  required(input.runIdentity, "runIdentity", errors);
  required(input.projectIdentity, "projectIdentity", errors);
  required(input.episodeIdentity, "episodeIdentity", errors);
  required(input.channel, "channel", errors);
  required(input.profile, "profile", errors);
  if (typeof input.expectedHead !== "string" || !SHA1.test(input.expectedHead)) errors.push("expectedHead must be a 40-character commit SHA");
  if (typeof input.actualHead !== "string" || !SHA1.test(input.actualHead)) errors.push("actualHead must be a 40-character commit SHA");
  if (input.reapprovalRequired === true) errors.push("normal production mode cannot require reapproval");
  return { valid: errors.length === 0, errors };
}

export function validateProductionModeOutput(output = {}) {
  const errors = [];
  if (!object(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== PRODUCTION_MODE_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S02") errors.push("stageId must be S02");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  if (!SHA1.test(output.exactHead ?? "")) errors.push("exactHead must be a commit SHA");
  if (!SHA256.test(output.modeHash ?? "")) errors.push("modeHash must be a SHA-256 hash");
  if (!object(output.modeDocument)) errors.push("modeDocument must be an object");
  return { valid: errors.length === 0, errors };
}

