import { EvidenceError, secToMs } from "../evidence_context.mjs";
import { loadTreatmentRegistry, resolveTreatment, validateTreatmentParams } from "../../../build/tools/lib/treatment_registry.mjs";

const PLAN = "build/media_plan.json";

function treatmentDefaults(root, item) {
  const fallback = { id: item.mediaType === "video" ? "video" : item.mediaType === "document" ? "evidence-card" : "still-motion", rightsPolicy: "reviewed-media", qaProfile: "still-motion-v1" };
  try {
    const registry = loadTreatmentRegistry(root);
    const beat = { intent: item.visualIntent || item.intendedUse, productionClass: item.productionClass, assetClass: item.assetClass || item.mediaType };
    const row = resolveTreatment(root, item.treatmentId, beat) || registry.treatments.find(candidate => candidate.id === fallback.id) || registry.treatments[0];
    // Defaults preserve legacy plan rows. Once an author explicitly selects a treatment or
    // supplies its envelope, validate the registry-owned parameter schema fail-closed.
    if (item.treatmentId !== undefined || item.treatmentParams !== undefined) {
      const paramErrors = validateTreatmentParams(row, item.treatmentParams === undefined ? {} : item.treatmentParams);
      if (paramErrors.length) throw new EvidenceError("evidence_malformed", paramErrors);
    }
    return { id: row.id, rightsPolicy: row.rightsPolicy, qaProfile: row.qaProfile };
  } catch (error) {
    // Preserve old fixture compatibility only when the new registry is absent. Explicit authored
    // ids/params and malformed registries remain typed failures, never silent fallback.
    if (item.treatmentId !== undefined || item.treatmentParams !== undefined || error instanceof EvidenceError) throw error;
    return fallback;
  }
}

function cloneParams(value) {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new EvidenceError("evidence_malformed", ["media-plan treatmentParams must be an object"]);
  return structuredClone(value);
}

/**
 * build/media_plan.json lists one item per sourcing rung, so an allocation can
 * appear several times with the same window; the engine plans allocations once.
 */
export function mapInput(ctx) {
  const plan = ctx.readJson(PLAN);
  ctx.requireEpisode(plan.episode, PLAN);
  if (!Array.isArray(plan.items)) throw new EvidenceError("evidence_malformed", [`${PLAN} items must be an array`]);
  const terminalSelections = plan.items.filter(item => item?.outcome === "designed-selected" && ["designed-scene", "evidence-card"].includes(item?.tier));
  const byId = new Map();
  const conflicts = [];
  for (const item of plan.items) {
    if (item.lane !== "visual-primary") continue;
    const id = item.allocationId;
    const treatment = treatmentDefaults(ctx.root, item);
    const allocation = {
      id,
      startMs: secToMs(item.timelineStartSec),
      endMs: secToMs(item.timelineEndSec),
      intent: item.visualIntent ?? item.intendedUse ?? "",
      mustShow: item.mustShow ?? [],
      mustAvoid: item.mustAvoid ?? [],
      evidenceIds: item.evidenceIds ?? [],
      visualKind: item.productionClass ?? "primary"
      ,treatmentId: treatment.id
      ,treatmentParams: cloneParams(item.treatmentParams)
      ,assetClass: item.assetClass ?? item.mediaType ?? "image"
      ,rightsPolicyId: item.rightsPolicyId ?? treatment.rightsPolicy
      ,qaProfileId: item.qaProfileId ?? treatment.qaProfile
      ,treatmentRationale: item.treatmentRationale ?? item.visualIntent ?? item.intendedUse ?? ""
      ,...(item.treatmentLadder !== undefined ? { treatmentLadder: structuredClone(item.treatmentLadder) } : {})
    };
    const seen = byId.get(id);
    if (!seen) byId.set(id, allocation);
    else if (seen.startMs !== allocation.startMs || seen.endMs !== allocation.endMs) conflicts.push(`${id} has conflicting windows across rungs`);
  }
  if (conflicts.length > 0) throw new EvidenceError("evidence_inconsistent", conflicts);
  return {
    preflight: ctx.prior.S08,
    durationMs: secToMs(plan.durationSec),
    allocations: [...byId.values()],
    ...(terminalSelections.length ? { terminalSelections: structuredClone(terminalSelections) } : {})
  };
}
