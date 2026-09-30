import { EvidenceError } from "../evidence_context.mjs";

const RENDER_PLAN = "build/render_plan.json";
const PRODUCTION_MODE = "build/production_mode.json";
const CHAPTERS = "videos/EP###/chapters";

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") {
    throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S23`]);
  }
  if (value.status !== "succeeded") {
    throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  }
  return value;
}

function validateTreatmentCarrythrough(renderPlan, bridge, file) {
  const elements = renderPlan.elements;
  for (const scene of bridge.renderInput?.scenes ?? []) {
    const rows = scene.treatments ?? [];
    for (const row of rows) {
      const hasLineage = ["treatmentId", "treatmentLadder", "motionTreatment", "topicPoolMatch", "generatedResidual", "catalogItem", "catalogBindings", "sourceType", "sourceCandidateId"]
        .some((field) => row[field] !== undefined && row[field] !== null);
      if (!hasLineage) continue;
      const matching = elements.filter((element) => element.beat_id === scene.sceneId && element.treatmentLineage &&
        (row.allocationId ? element.treatmentLineage.allocationId === row.allocationId : element.treatmentId === row.treatmentId));
      if (!matching.length) throw new EvidenceError("contract_producer_mismatch", [`${file} has no rendered treatment lineage for ${scene.sceneId}/${row.allocationId ?? row.treatmentId ?? "allocation"}`]);
      for (const field of ["treatmentId", "treatmentParams", "treatmentParamsHash", "assetClass", "rightsPolicyId", "qaProfileId", "treatmentRationale", "treatmentLadder", "motionTreatment", "topicPoolMatch", "generatedResidual", "catalogItem", "catalogBindings", "sourceType", "sourceCandidateId"]) {
        if (row[field] === undefined || row[field] === null) continue;
        if (!matching.some((element) => JSON.stringify(element.treatmentLineage[field]) === JSON.stringify(row[field]))) {
          throw new EvidenceError("contract_producer_mismatch", [`${file} treatment lineage for ${scene.sceneId}/${row.allocationId ?? row.treatmentId} changed ${field}`]);
        }
      }
    }
  }
}

export function mapInput(ctx) {
  const renderPlan = ctx.readJson(RENDER_PLAN);
  ctx.requireEpisode(renderPlan.episode, RENDER_PLAN);
  if (!Array.isArray(renderPlan.elements)) {
    throw new EvidenceError("evidence_malformed", [`${RENDER_PLAN} elements must be an array`]);
  }
  const bridge = prior(ctx, "S22");
  validateTreatmentCarrythrough(renderPlan, bridge, RENDER_PLAN);
  if (!ctx.exists(CHAPTERS)) {
    throw new EvidenceError("evidence_missing", [`${CHAPTERS.replaceAll("EP###", ctx.episode)} does not exist`]);
  }

  const mode = ctx.readJson(PRODUCTION_MODE);
  ctx.requireEpisode(mode.episode, PRODUCTION_MODE);
  if (typeof mode.mode !== "string" || !mode.mode.trim()) {
    throw new EvidenceError("evidence_malformed", [`${PRODUCTION_MODE} mode must be a non-empty string`]);
  }

  return { bridge, renderPlan, episodeMode: mode.mode };
}
