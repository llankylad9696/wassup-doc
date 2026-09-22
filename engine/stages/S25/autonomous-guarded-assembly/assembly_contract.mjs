import { baseInput, hashField, isObject, requireSucceeded } from "../../S08/media-provider-preflight/media_common.mjs";

export const ASSEMBLY_SCHEMA_VERSION = 1;

function capabilityScopeMatches(capability, input) {
  const scope = capability?.scope;
  if (typeof scope === "string") return scope === input.runIdentity || scope === input.episodeIdentity;
  if (isObject(scope)) {
    return (!scope.runIdentity || scope.runIdentity === input.runIdentity)
      && (!scope.projectIdentity || scope.projectIdentity === input.projectIdentity)
      && (!scope.episodeIdentity || scope.episodeIdentity === input.episodeIdentity);
  }
  return (capability?.runIdentity === input.runIdentity || capability?.episodeIdentity === input.episodeIdentity);
}

export function validateAssemblyInput(input = {}) {
  const errors = [];
  baseInput(input, "S25", errors);
  const audit = input.audit ?? input.sliceAudit;
  requireSucceeded(audit, "S24", "audit", errors);
  hashField(audit?.auditPassHash, "audit.auditPassHash", errors);
  if (!isObject(input.capability)) errors.push("capability is required");
  else {
    const kind = input.capability.kind ?? input.capability.type;
    if (kind !== "assembly") errors.push("capability.kind must be assembly");
    if (input.capability.oneUse === false) errors.push("capability must be one-use");
    if (input.capability.consumed === true) errors.push("capability has already been consumed");
    if (!capabilityScopeMatches(input.capability, input)) errors.push("capability scope does not match run identity");
  }
  const assembly = input.assembly ?? input.assemblyResult;
  if (!isObject(assembly)) errors.push("assembly result is required");
  else {
    const status = String(assembly.status ?? assembly.resultStatus ?? "").toLowerCase();
    if (!["succeeded", "success", "passed", "failed", "failure", "deferred", "defer"].includes(status)) errors.push("assembly result must be succeeded, failed, or deferred");
  }
  return { valid: errors.length === 0, errors };
}

export function validateAssemblyOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== ASSEMBLY_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S25") errors.push("stageId must be S25");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  if (!isObject(output.runSummary)) errors.push("runSummary must be an object");
  hashField(output.runSummaryHash, "runSummaryHash", errors);
  if (!["succeeded", "failed", "deferred"].includes(output.resultStatus)) errors.push("resultStatus must be succeeded, failed, or deferred");
  return { valid: errors.length === 0, errors };
}

