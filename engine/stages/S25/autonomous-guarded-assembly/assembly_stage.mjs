import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { ASSEMBLY_SCHEMA_VERSION, validateAssemblyInput } from "./assembly_contract.mjs";

function resultStatus(assembly) {
  const value = String(assembly.status ?? assembly.resultStatus ?? "").toLowerCase();
  if (["succeeded", "success", "passed"].includes(value)) return "succeeded";
  if (["failed", "failure"].includes(value)) return "failed";
  if (["deferred", "defer"].includes(value)) return "deferred";
  return null;
}

/**
 * Emit a truthful run summary for an outer-supervisor assembly observation.
 * This pure stage does not invoke render/concat and cannot bypass the guard.
 */
export function runGuardedAssembly(input = {}) {
  const shape = validateAssemblyInput(input);
  if (!shape.valid) return blocked("S25", input, "invalid_input", shape.errors);
  const audit = input.audit ?? input.sliceAudit;
  const assembly = input.assembly ?? input.assemblyResult;
  const outcome = resultStatus(assembly);
  const capabilityId = String(input.capability.id ?? input.capability.capabilityId ?? digest({ scope: input.capability.scope, runIdentity: input.runIdentity }).slice(0, 24));
  const assemblyId = String(assembly.assemblyId ?? assembly.runId ?? digest({ audit: audit.auditPassHash, capabilityId, runIdentity: input.runIdentity }).slice(0, 24));
  const runSummary = {
    schemaVersion: ASSEMBLY_SCHEMA_VERSION,
    runIdentity: input.runIdentity,
    projectIdentity: input.projectIdentity,
    episodeIdentity: input.episodeIdentity,
    exactHead: input.actualHead.toLowerCase(),
    auditPassHash: audit.auditPassHash,
    renderPlanHash: audit.renderPlanHash ?? null,
    chapterSetHash: audit.chapterSetHash ?? null,
    capabilityId,
    capabilityScope: input.capability.scope ?? input.capability.episodeIdentity ?? input.episodeIdentity,
    assemblyId,
    resultStatus: outcome,
    resultReason: assembly.reason ?? assembly.error ?? null,
    outputMedia: assembly.outputMedia ?? null,
    current: true,
    capabilityConsumed: true
  };
  const runSummaryHash = digest(runSummary);
  return result("S25", input, {
    status: STAGE_STATUS.SUCCEEDED,
    resultStatus: outcome,
    runSummary,
    runSummaryHash,
    capabilityConsumed: true,
    outputTargets: ["build/RUN_SUMMARY.md", "build/run_summary_identity.json"],
    errors: []
  });
}

export const executeGuardedAssembly = runGuardedAssembly;

