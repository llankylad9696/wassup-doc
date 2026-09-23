export const SCRIPT_EVIDENCE_SCHEMA_VERSION = 1;

const SHA1 = /^[a-f0-9]{40}$/i;
const SHA256 = /^[a-f0-9]{64}$/i;
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const required = (value, field, errors) => { if (typeof value !== "string" || value.trim() === "") errors.push(`${field} must be a non-empty string`); };
const hash = (value, field, errors) => { if (typeof value !== "string" || !SHA256.test(value)) errors.push(`${field} must be a SHA-256 hash`); };

export function validateScriptEvidenceInput(input = {}) {
  const errors = [];
  if (!object(input)) return { valid: false, errors: ["input must be an object"] };
  const transcript = input.transcript ?? input.transcription;
  if (!object(transcript) || transcript.stageId !== "S05" || transcript.status !== "succeeded") errors.push("transcript must be a succeeded S05 result");
  else if (!object(transcript.transcript)) errors.push("transcript.transcript is required");
  required(input.runIdentity, "runIdentity", errors);
  required(input.projectIdentity, "projectIdentity", errors);
  required(input.episodeIdentity, "episodeIdentity", errors);
  if (!SHA1.test(input.expectedHead ?? "")) errors.push("expectedHead must be a 40-character commit SHA");
  if (!SHA1.test(input.actualHead ?? "")) errors.push("actualHead must be a 40-character commit SHA");
  const script = typeof input.script === "string" ? { text: input.script } : input.script;
  if (!object(script) || typeof script.text !== "string" || script.text.trim() === "") errors.push("script.text is required");
  const evidence = input.evidence ?? {};
  const claims = input.claims ?? evidence.claims;
  const sources = input.sources ?? evidence.sources;
  if (!Array.isArray(claims) || claims.length === 0) errors.push("claims must be a non-empty authored array");
  if (!Array.isArray(sources) || sources.length === 0) errors.push("sources must be a non-empty authored array");
  return { valid: errors.length === 0, errors, transcript, script, claims: claims ?? [], sources: sources ?? [] };
}

export function validateScriptEvidenceOutput(output = {}) {
  const errors = [];
  if (!object(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== SCRIPT_EVIDENCE_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S06") errors.push("stageId must be S06");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  for (const name of ["scriptHash", "narrationHash", "beatsHash", "sourcesHash", "pronunciationsHash"]) hash(output[name], name, errors);
  if (!object(output.artifacts)) errors.push("artifacts must be an object");
  return { valid: errors.length === 0, errors };
}

export const validateEvidenceInput = validateScriptEvidenceInput;
