import { EvidenceError, secToMs } from "../evidence_context.mjs";

const PLAN = "build/media_plan.json";

/**
 * build/media_plan.json lists one item per sourcing rung, so an allocation can
 * appear several times with the same window; the engine plans allocations once.
 */
export function mapInput(ctx) {
  const plan = ctx.readJson(PLAN);
  ctx.requireEpisode(plan.episode, PLAN);
  if (!Array.isArray(plan.items)) throw new EvidenceError("evidence_malformed", [`${PLAN} items must be an array`]);
  const byId = new Map();
  const conflicts = [];
  for (const item of plan.items) {
    if (item.lane !== "visual-primary") continue;
    const id = item.allocationId;
    const allocation = {
      id,
      startMs: secToMs(item.timelineStartSec),
      endMs: secToMs(item.timelineEndSec),
      intent: item.visualIntent ?? item.intendedUse ?? "",
      mustShow: item.mustShow ?? [],
      mustAvoid: item.mustAvoid ?? [],
      evidenceIds: item.evidenceIds ?? [],
      visualKind: item.productionClass ?? "primary"
    };
    const seen = byId.get(id);
    if (!seen) byId.set(id, allocation);
    else if (seen.startMs !== allocation.startMs || seen.endMs !== allocation.endMs) conflicts.push(`${id} has conflicting windows across rungs`);
  }
  if (conflicts.length > 0) throw new EvidenceError("evidence_inconsistent", conflicts);
  return {
    preflight: ctx.prior.S08,
    durationMs: secToMs(plan.durationSec),
    allocations: [...byId.values()]
  };
}
