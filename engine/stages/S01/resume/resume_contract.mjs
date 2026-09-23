/**
 * S01 resume input/output contract.
 *
 * The contract is intentionally pure: the supervisor supplies observations
 * and this module only validates their shape.  It never reads or writes the
 * project state files itself.
 */

export const RESUME_CONTRACT_SCHEMA_VERSION = 1;
export const RESUME_DECISION = Object.freeze({
  FRESH: "fresh",
  RESUME: "resume",
  HOLD: "hold"
});

const SHA1 = /^[a-f0-9]{40}$/i;
const SHA256 = /^[a-f0-9]{64}$/i;

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requiredString(value, field, errors) {
  if (typeof value !== "string" || value.trim() === "") errors.push(`${field} must be a non-empty string`);
}

/** Validate the observations required by the S01 handler. */
export function validateResumeInput(input = {}) {
  const errors = [];
  if (!object(input)) return { valid: false, errors: ["input must be an object"] };
  if (typeof input.expectedHead !== "string" || !SHA1.test(input.expectedHead)) errors.push("expectedHead must be a 40-character commit SHA");
  if (typeof input.actualHead !== "string" || !SHA1.test(input.actualHead)) errors.push("actualHead must be a 40-character commit SHA");
  // Resume binds to the production cursor for this episode, not to build-governance records.
  if (!object(input.resumeState)) errors.push("resumeState must be an object");
  else {
    requiredString(input.resumeState.episode, "resumeState.episode", errors);
    requiredString(input.resumeState.stageId, "resumeState.stageId", errors);
    requiredString(input.resumeState.nextAction, "resumeState.nextAction", errors);
  }
  requiredString(input.runIdentity, "runIdentity", errors);
  if (input.activeOwner !== undefined && !object(input.activeOwner) && typeof input.activeOwner !== "string") errors.push("activeOwner must be a string or object when supplied");
  if (input.checkpoint !== undefined && input.checkpoint !== null) {
    if (!object(input.checkpoint)) errors.push("checkpoint must be an object when supplied");
    else {
      if (input.checkpoint.schemaVersion !== 1 || input.checkpoint.checkpointType !== "engine-runtime-dag") errors.push("checkpoint must be an engine-runtime-dag schema-v1 envelope");
      requiredString(input.checkpoint.runIdentity, "checkpoint.runIdentity", errors);
      if (!object(input.checkpoint.states)) errors.push("checkpoint.states must be an object");
      if (input.checkpoint.envelopeHash !== undefined && !SHA256.test(input.checkpoint.envelopeHash)) errors.push("checkpoint.envelopeHash must be SHA-256 when supplied");
    }
  }
  return { valid: errors.length === 0, errors };
}

export function validateResumeDecision(decision) {
  const errors = [];
  if (!object(decision)) return { valid: false, errors: ["decision must be an object"] };
  if (decision.schemaVersion !== RESUME_CONTRACT_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (decision.stageId !== "S01") errors.push("stageId must be S01");
  if (!["succeeded", "blocked"].includes(decision.status)) errors.push("status must be succeeded or blocked");
  if (!Object.values(RESUME_DECISION).includes(decision.decision)) errors.push("decision is not recognised");
  return { valid: errors.length === 0, errors };
}

