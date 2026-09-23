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

export function mapInput(ctx) {
  const renderPlan = ctx.readJson(RENDER_PLAN);
  ctx.requireEpisode(renderPlan.episode, RENDER_PLAN);
  if (!Array.isArray(renderPlan.elements)) {
    throw new EvidenceError("evidence_malformed", [`${RENDER_PLAN} elements must be an array`]);
  }
  if (!ctx.exists(CHAPTERS)) {
    throw new EvidenceError("evidence_missing", [`${CHAPTERS.replaceAll("EP###", ctx.episode)} does not exist`]);
  }

  const mode = ctx.readJson(PRODUCTION_MODE);
  ctx.requireEpisode(mode.episode, PRODUCTION_MODE);
  if (typeof mode.mode !== "string" || !mode.mode.trim()) {
    throw new EvidenceError("evidence_malformed", [`${PRODUCTION_MODE} mode must be a non-empty string`]);
  }

  return { bridge: prior(ctx, "S22"), episodeMode: mode.mode };
}
