/**
 * Resolve allocation intervals from either the S09 adapter result or the
 * channel's serialized media-plan artifact. The latter stores sourcing rows
 * under `items`; a reservoir may contain several rows for one allocation.
 */
export function allocationsFromMediaPlan(value = {}) {
  const plan = value?.plan ?? value;
  const canonical = plan?.allocations ?? value?.allocations;
  if (Array.isArray(canonical)) return { allocations: canonical, errors: [] };

  const rows = plan?.items ?? value?.items;
  if (!Array.isArray(rows)) return { allocations: [], errors: ["media plan must contain allocations or items"] };

  const byId = new Map();
  const errors = [];
  for (const [index, item] of rows.entries()) {
    const id = item?.allocationId ?? item?.id;
    const startMs = Number.isFinite(item?.startMs) ? item.startMs : Number.isFinite(item?.timelineStartSec) ? Math.round(item.timelineStartSec * 1000) : NaN;
    const endMs = Number.isFinite(item?.endMs) ? item.endMs : Number.isFinite(item?.timelineEndSec) ? Math.round(item.timelineEndSec * 1000) : NaN;
    if (typeof id !== "string" || !id.trim()) { errors.push(`items[${index}].allocationId is required`); continue; }
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) { errors.push(`items[${index}] has an invalid allocation interval`); continue; }
    const normalized = {
      id,
      startMs,
      endMs,
      scriptBeatId: item.scriptBeatId ?? item.beatId ?? null,
      intent: item.visualIntent ?? item.intent ?? item.intendedUse ?? "",
      mustShow: Array.isArray(item.mustShow) ? [...item.mustShow] : [],
      mustAvoid: Array.isArray(item.mustAvoid) ? [...item.mustAvoid] : [],
      evidenceIds: Array.isArray(item.evidenceIds) ? [...item.evidenceIds] : (item.evidenceSources ?? []).map((source) => source.id).filter(Boolean),
      visualKind: item.visualKind ?? (item.lane === "visual-primary" ? "primary" : item.lane ?? "primary"),
    };
    const prior = byId.get(id);
    if (prior && (prior.startMs !== startMs || prior.endMs !== endMs)) {
      errors.push(`${id} has conflicting intervals across media-plan items`);
      continue;
    }
    if (!prior) byId.set(id, normalized);
  }
  const allocations = [...byId.values()].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.id.localeCompare(b.id));
  return { allocations, errors };
}
