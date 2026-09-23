import { EvidenceError, secToMs } from "../evidence_context.mjs";

const CENSUS = "build/storyboard/media_census.json";

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S18`]);
  if (value.status !== "succeeded") throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  return value;
}

export function mapInput(ctx) {
  const census = ctx.readJson(CENSUS);
  ctx.requireEpisode(census.episode, CENSUS);
  if (census.schemaVersion !== 3 || census.status !== "ready") throw new EvidenceError("producer_blocked", [`${CENSUS} must be a ready schema-v3 census; got schemaVersion=${census.schemaVersion ?? "missing"}, status=${census.status ?? "missing"}`]);
  if (!Number.isFinite(Number(census.durationSec)) || Number(census.durationSec) <= 0) throw new EvidenceError("evidence_malformed", [`${CENSUS} durationSec must be positive`]);
  if (!Array.isArray(census.allocations)) throw new EvidenceError("evidence_malformed", [`${CENSUS} allocations must be an array`]);

  const plan = prior(ctx, "S09");
  const manifest = prior(ctx, "S16");
  const generated = ctx.prior?.S17;
  if (generated && generated.status !== "succeeded") throw new EvidenceError("prior_stage_blocked", [`ctx.prior.S17 has status ${generated.status ?? "missing"}`]);
  const transcriptDurationMs = secToMs(census.durationSec);
  const planDurationMs = plan.durationMs ?? plan.plan?.durationMs;
  if (Number.isFinite(planDurationMs) && planDurationMs !== transcriptDurationMs) throw new EvidenceError("evidence_inconsistent", [`${CENSUS} durationSec does not match ctx.prior.S09 durationMs`]);
  return { plan, manifest, ...(generated ? { generated } : {}), transcriptDurationMs };
}
