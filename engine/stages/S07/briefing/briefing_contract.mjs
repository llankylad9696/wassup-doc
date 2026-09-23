export const BRIEFING_SCHEMA_VERSION = 1;
const SHA1 = /^[a-f0-9]{40}$/i;
const SHA256 = /^[a-f0-9]{64}$/i;
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const required = (value, field, errors) => { if (typeof value !== "string" || value.trim() === "") errors.push(`${field} must be a non-empty string`); };
const hash = (value, field, errors) => { if (typeof value !== "string" || !SHA256.test(value)) errors.push(`${field} must be a SHA-256 hash`); };

export function validateBriefingInput(input = {}) {
  const errors = [];
  if (!object(input)) return { valid: false, errors: ["input must be an object"] };
  const evidence = input.scriptEvidence ?? input.evidence;
  if (!object(evidence) || evidence.stageId !== "S06" || evidence.status !== "succeeded") errors.push("scriptEvidence must be a succeeded S06 result");
  required(input.runIdentity, "runIdentity", errors);
  required(input.projectIdentity, "projectIdentity", errors);
  required(input.episodeIdentity, "episodeIdentity", errors);
  if (!SHA1.test(input.expectedHead ?? "")) errors.push("expectedHead must be a 40-character commit SHA");
  if (!SHA1.test(input.actualHead ?? "")) errors.push("actualHead must be a 40-character commit SHA");
  const policy = input.policy ?? input.channelPolicy;
  if (!object(policy)) errors.push("channel/audience/format policy is required");
  else {
    required(policy.channel, "policy.channel", errors);
    required(policy.audience, "policy.audience", errors);
    required(policy.format, "policy.format", errors);
  }
  return { valid: errors.length === 0, errors, evidence, policy };
}

export function validateBriefingOutput(output = {}) {
  const errors = [];
  if (!object(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== BRIEFING_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S07") errors.push("stageId must be S07");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  if (!object(output.brief)) errors.push("brief must be an object");
  hash(output.briefHash, "briefHash", errors);
  hash(output.inputEvidenceHash, "inputEvidenceHash", errors);
  return { valid: errors.length === 0, errors };
}
