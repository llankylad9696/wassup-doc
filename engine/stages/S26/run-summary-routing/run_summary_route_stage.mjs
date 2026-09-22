import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { ROUTE_TYPES, ROUTING_SCHEMA_VERSION, validateRunSummaryRoutingInput } from "./run_summary_route_contract.mjs";

function hasChangedRepairIdentity(input) {
  const repair = input.repair ?? {};
  return (typeof repair.changedInputIdentity === "string" && repair.changedInputIdentity.trim() !== "" && repair.changedInputIdentity !== input.runIdentity)
    || (typeof repair.sourceChangeHash === "string" && /^[a-f0-9]{64}$/i.test(repair.sourceChangeHash))
    || (typeof input.changedInputHash === "string" && /^[a-f0-9]{64}$/i.test(input.changedInputHash));
}

/** Classify a current S25 result without retrying unchanged failed output. */
export function runSummaryRouting(input = {}) {
  const shape = validateRunSummaryRoutingInput(input);
  if (!shape.valid) return blocked("S26", input, "invalid_input", shape.errors);
  const assembly = input.assembly ?? input.run;
  const summary = assembly.runSummary;
  const status = String(summary.resultStatus ?? assembly.resultStatus ?? "").toLowerCase();
  let route;
  let nextStage;
  let reason;
  if (["failed", "deferred"].includes(status)) {
    if (!hasChangedRepairIdentity(input)) {
      return blocked("S26", input, "unchanged_failed_output", ["failed/deferred output requires a changed input or source identity before repair"], { resultStatus: status, permittedNextAction: "supply changed repair identity" });
    }
    route = ROUTE_TYPES.REPAIR;
    nextStage = "S25";
    reason = status === "deferred" ? "assembly_deferred" : "assembly_failed";
  } else if (status === "succeeded") {
    const qaPassed = input.semanticQa?.status === "succeeded" || summary.semanticQaPassed === true;
    route = qaPassed ? ROUTE_TYPES.FRESH_FINAL_VERIFICATION : ROUTE_TYPES.SEMANTIC_REVIEW;
    nextStage = qaPassed ? "S28" : "S27";
    reason = qaPassed ? "semantic_qa_already_passed" : "semantic_qa_required";
  } else {
    return blocked("S26", input, "unknown_run_result", [`unsupported run result status: ${status || "missing"}`]);
  }
  const routing = {
    schemaVersion: ROUTING_SCHEMA_VERSION,
    runIdentity: input.runIdentity,
    projectIdentity: input.projectIdentity,
    episodeIdentity: input.episodeIdentity,
    exactHead: input.actualHead.toLowerCase(),
    runSummaryHash: assembly.runSummaryHash,
    resultStatus: status,
    route,
    nextStage,
    reason,
    changedInputIdentity: input.repair?.changedInputIdentity ?? input.changedInputHash ?? null
  };
  return result("S26", input, {
    status: STAGE_STATUS.SUCCEEDED,
    route,
    nextStage,
    reason,
    routing,
    routeHash: digest(routing),
    runSummaryHash: assembly.runSummaryHash,
    outputTargets: ["build/run_summary_route.json"],
    errors: []
  });
}

export const executeRunSummaryRouting = runSummaryRouting;

