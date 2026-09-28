import { baseInput, hashField, isObject, nonEmptyArray, requiredString, typedStatus } from "./media_common.mjs";

export const MEDIA_PREFLIGHT_SCHEMA_VERSION = 1;
export const MEDIA_PREFLIGHT_STATUS = Object.freeze({ PASS: "pass", DEFER: "defer", FAIL: "fail" });

function validatePoolFlowBinding(binding, errors, label = "flowBinding") {
  if (!isObject(binding)) {
    errors.push(`${label} must be an object`);
    return;
  }
  const fields = new Set([
    "flowId", "flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageEntitiesSha256",
    "planSha256", "poolMediaClasses", "cutoverGateSha256",
  ]);
  const extra = Object.keys(binding).find(field => !fields.has(field));
  if (extra) errors.push(`${label} has unsupported field ${extra}`);
  if (binding.flowId !== "pool-first-v1") errors.push(`${label}.flowId must be pool-first-v1`);
  for (const field of ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageEntitiesSha256", "planSha256", "cutoverGateSha256"]) {
    hashField(binding[field], `${label}.${field}`, errors);
  }
  if (!Array.isArray(binding.poolMediaClasses)) errors.push(`${label}.poolMediaClasses must be an array`);
  else if (binding.poolMediaClasses.some(value => typeof value !== "string" || !value.trim())) errors.push(`${label}.poolMediaClasses must contain non-empty strings`);
  else if (new Set(binding.poolMediaClasses).size !== binding.poolMediaClasses.length || binding.poolMediaClasses.some((value, index) => index > 0 && binding.poolMediaClasses[index - 1] >= value)) {
    errors.push(`${label}.poolMediaClasses must be unique and sorted`);
  }
}

export function validateMediaPreflightInput(input = {}) {
  const errors = [];
  baseInput(input, "S08", errors);
  if (!isObject(input.brief)) errors.push("brief must be an object");
  if (!isObject(input.policy)) errors.push("policy must be an object");
  if (!isObject(input.providers)) {
    errors.push("providers must be an object of supplied observations");
  } else if (Object.keys(input.providers).length === 0 && input.zeroEgress !== true) {
    errors.push("providers must contain observations unless zeroEgress is true");
  }
  if (input.ttlMs !== undefined && (!Number.isInteger(input.ttlMs) || input.ttlMs <= 0)) errors.push("ttlMs must be a positive integer when supplied");
  if (input.flowBinding !== undefined) validatePoolFlowBinding(input.flowBinding, errors);
  return { valid: errors.length === 0, errors };
}

export function validateMediaPreflightOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== MEDIA_PREFLIGHT_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S08") errors.push("stageId must be S08");
  if (!["succeeded", "deferred", "blocked"].includes(output.status)) errors.push("status must be succeeded, deferred or blocked");
  if (output.status !== "blocked" && !isObject(output.capabilitySnapshot)) errors.push("capabilitySnapshot is required for non-blocked output");
  if (output.capabilitySnapshot?.flowBinding !== undefined) validatePoolFlowBinding(output.capabilitySnapshot.flowBinding, errors, "capabilitySnapshot.flowBinding");
  return { valid: errors.length === 0, errors };
}

export function normalizeProviderObservation(name, value) {
  const status = typedStatus(value);
  const detail = isObject(value) ? value.detail ?? status : String(value ?? status);
  return { provider: name, status, detail, qualified: status === MEDIA_PREFLIGHT_STATUS.PASS, zeroEgress: isObject(value) && value.zeroEgress === true, ttlMs: isObject(value) ? value.ttlMs ?? null : null };
}
