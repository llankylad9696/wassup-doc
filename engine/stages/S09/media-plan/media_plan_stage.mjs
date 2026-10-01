import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { MEDIA_PLAN_SCHEMA_VERSION, validateMediaPlanInput } from "./media_plan_contract.mjs";

function orderedAllocations(items) {
  return items.map((item) => ({ id: item.id, startMs: item.startMs, endMs: item.endMs, intent: item.intent, mustShow: Array.isArray(item.mustShow) ? [...item.mustShow] : [], mustAvoid: Array.isArray(item.mustAvoid) ? [...item.mustAvoid] : [], evidenceIds: Array.isArray(item.evidenceIds) ? [...item.evidenceIds] : [], visualKind: item.visualKind ?? "primary" })).sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.id.localeCompare(b.id));
}

/** Build a complete visual allocation map without sourcing or network access. */
export function runMediaPlan(input = {}) {
  const shape = validateMediaPlanInput(input);
  if (!shape.valid) return blocked("S09", input, "invalid_input", shape.errors);
  const allocations = orderedAllocations(input.allocations);
  const gaps = [];
  let cursor = 0;
  for (const allocation of allocations) {
    if (allocation.startMs > cursor) gaps.push({ startMs: cursor, endMs: allocation.startMs });
    if (allocation.startMs < cursor) return blocked("S09", input, "overlapping_allocations", [`allocation ${allocation.id} overlaps a prior allocation`]);
    cursor = allocation.endMs;
  }
  if (cursor < input.durationMs) gaps.push({ startMs: cursor, endMs: input.durationMs });
  if (gaps.length > 0) return blocked("S09", input, "coverage_gap", gaps.map((gap) => `uncovered interval ${gap.startMs}-${gap.endMs}ms`), { gaps, allocations });
  const terminalSelections = Array.isArray(input.terminalSelections) ? structuredClone(input.terminalSelections).sort((a, b) => a.allocationId.localeCompare(b.allocationId)) : [];
  const body = { schemaVersion: MEDIA_PLAN_SCHEMA_VERSION, runIdentity: input.runIdentity, projectIdentity: input.projectIdentity, episodeIdentity: input.episodeIdentity, exactHead: input.actualHead.toLowerCase(), durationMs: input.durationMs, allocations, ...(terminalSelections.length ? { terminalSelections } : {}), gaps: [], completeCoverage: true, source: "deterministic-adapter-boundary" };
  return result("S09", input, { status: STAGE_STATUS.SUCCEEDED, plan: body, allocations, planHash: digest(body), outputTargets: ["build/media_plan.json"], errors: [] });
}

export const executeMediaPlan = runMediaPlan;
