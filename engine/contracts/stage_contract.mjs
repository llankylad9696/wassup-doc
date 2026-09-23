/**
 * Stable interface for every reusable production stage.
 *
 * This module deliberately contains no runner, provider, or filesystem logic.
 * It describes the data boundary that a stage implementation must satisfy.
 */

export const STAGE_CONTRACT_SCHEMA_VERSION = 1;

export const STAGE_STATUS = Object.freeze({
  PENDING: "pending",
  READY: "ready",
  RUNNING: "running",
  SUCCEEDED: "succeeded",
  DEFERRED: "deferred",
  BLOCKED: "blocked",
  FAILED: "failed",
  SKIPPED: "skipped"
});

const STATUS_VALUES = new Set(Object.values(STAGE_STATUS));
const STAGE_ID = /^S(?:0[1-9]|[12][0-9]|30)$/;
const SHA256 = /^[a-f0-9]{64}$/i;

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function clone(value) {
  if (Array.isArray(value)) return value.map(clone);
  if (isObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)]));
  }
  return value;
}

/** Serialize JSON values with sorted object keys and stable array order. */
export function serializeDeterministic(value) {
  const normalize = (item) => {
    if (Array.isArray(item)) return item.map(normalize);
    if (isObject(item)) {
      return Object.fromEntries(
        Object.keys(item).sort().map((key) => [key, normalize(item[key])])
      );
    }
    return item;
  };
  return JSON.stringify(normalize(value));
}

function requireString(value, field, errors) {
  if (typeof value !== "string" || value.trim() === "") errors.push(`${field} must be a non-empty string`);
}

function requireStringArray(value, field, errors) {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || item.trim() === "")) {
    errors.push(`${field} must be an array of non-empty strings`);
  }
}

/**
 * Validate a stage contract without performing any I/O.
 * The result is intentionally serializable for checkpoint and test evidence.
 */
export function validateStageContract(contract) {
  const errors = [];
  if (!isObject(contract)) return { valid: false, errors: ["contract must be an object"] };

  if (contract.schemaVersion !== STAGE_CONTRACT_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${STAGE_CONTRACT_SCHEMA_VERSION}`);
  }
  if (typeof contract.stageId !== "string" || !STAGE_ID.test(contract.stageId)) {
    errors.push("stageId must match S01-S30");
  }
  requireString(contract.stageName, "stageName", errors);
  requireString(contract.ownerPath, "ownerPath", errors);
  requireString(contract.owner, "owner", errors);
  requireString(contract.acceptanceGate, "acceptanceGate", errors);
  requireStringArray(contract.dependencies, "dependencies", errors);
  requireStringArray(contract.inputs, "inputs", errors);
  requireStringArray(contract.outputs, "outputs", errors);
  requireStringArray(contract.verificationHooks, "verificationHooks", errors);
  if (!STATUS_VALUES.has(contract.status)) errors.push("status is not a recognised typed stage status");

  if (!isObject(contract.pathOwnership) || contract.pathOwnership.mode !== "exclusive") {
    errors.push("pathOwnership.mode must be exclusive");
  } else {
    requireStringArray(contract.pathOwnership.ownedPaths, "pathOwnership.ownedPaths", errors);
    if (!Array.isArray(contract.pathOwnership.sharedOwnershipContracts)) {
      errors.push("pathOwnership.sharedOwnershipContracts must be an array");
    }
  }

  if (contract.runIdentity !== undefined) requireString(contract.runIdentity, "runIdentity", errors);
  if (contract.projectIdentity !== undefined) requireString(contract.projectIdentity, "projectIdentity", errors);
  if (contract.episodeIdentity !== undefined) requireString(contract.episodeIdentity, "episodeIdentity", errors);
  if (contract.evidenceHash !== undefined && !SHA256.test(contract.evidenceHash)) {
    errors.push("evidenceHash must be a SHA-256 hex string when supplied");
  }
  if (contract.inputBindings !== undefined && !Array.isArray(contract.inputBindings)) {
    errors.push("inputBindings must be an array when supplied");
  }
  if (contract.outputBindings !== undefined && !Array.isArray(contract.outputBindings)) {
    errors.push("outputBindings must be an array when supplied");
  }

  return { valid: errors.length === 0, errors };
}

/** Build a pending contract from a registry row and optional run bindings. */
export function createStageContract(stage, bindings = {}) {
  if (!isObject(stage)) throw new TypeError("stage definition must be an object");
  const contract = {
    schemaVersion: STAGE_CONTRACT_SCHEMA_VERSION,
    stageId: stage.id,
    stageName: stage.name,
    purpose: stage.purpose,
    status: bindings.status ?? STAGE_STATUS.PENDING,
    runIdentity: bindings.runIdentity,
    projectIdentity: bindings.projectIdentity,
    episodeIdentity: bindings.episodeIdentity,
    inputs: clone(stage.inputs ?? []),
    outputs: clone(stage.outputs ?? []),
    dependencies: clone(stage.dependencies ?? []),
    ownerPath: stage.ownerPath,
    owner: stage.owner,
    pathOwnership: clone(stage.pathOwnership),
    verificationHooks: clone(stage.verificationHooks ?? []),
    acceptanceGate: stage.acceptanceGate,
    inputBindings: clone(bindings.inputBindings ?? []),
    outputBindings: clone(bindings.outputBindings ?? []),
    evidenceHash: bindings.evidenceHash
  };
  const result = validateStageContract(contract);
  if (!result.valid) throw new TypeError(`invalid stage contract: ${result.errors.join("; ")}`);
  return contract;
}

export function assertValidStageContract(contract) {
  const result = validateStageContract(contract);
  if (!result.valid) throw new TypeError(result.errors.join("; "));
  return contract;
}

