import { EvidenceError } from "../evidence_context.mjs";

const AUDIT_PASS = "build/audit_pass.json";
const CHAPTERS = "videos/EP###/chapters";

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") {
    throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S24`]);
  }
  if (value.status !== "succeeded") {
    throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  }
  return value;
}

export function mapInput(ctx) {
  const audit = ctx.readJson(AUDIT_PASS);
  ctx.requireEpisode(audit.episode, AUDIT_PASS);
  if (typeof audit.chaptersDir !== "string" || !audit.chaptersDir.trim()) {
    throw new EvidenceError("evidence_malformed", [`${AUDIT_PASS} chaptersDir must be a non-empty string`]);
  }
  if (audit.status !== "PASS") {
    throw new EvidenceError("producer_blocked", [`${AUDIT_PASS} status is ${audit.status ?? "missing"}; S24 requires a current PASS`]);
  }
  if (!ctx.exists(CHAPTERS)) {
    throw new EvidenceError("evidence_missing", [`${CHAPTERS.replaceAll("EP###", ctx.episode)} does not exist`]);
  }

  return { composition: prior(ctx, "S23"), slice: audit };
}
