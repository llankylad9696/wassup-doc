import { EvidenceError } from "../evidence_context.mjs";

const ACK = "build/briefing_ack.json";
const CHANNEL = "production/CHANNEL_PROFILE.md";
const FORMAT = "production/FORMAT_DNA.json";
const PROFILE = "build/intelligence/channel_profile.json";

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S07`]);
  if (value.status !== "succeeded") throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  return value;
}

export function mapInput(ctx) {
  const scriptEvidence = prior(ctx, "S06");
  const ack = ctx.readJson(ACK);
  if (typeof ack.ranAt !== "string" || !Number.isFinite(Date.parse(ack.ranAt))) throw new EvidenceError("evidence_malformed", [`${ACK} ranAt must be a timestamp`]);
  const channelText = ctx.readText(CHANNEL);
  const channel = channelText.match(/^[-*]\s*Name:\s*(.+?)\s*$/m)?.[1];
  if (!channel) throw new EvidenceError("evidence_malformed", [`${CHANNEL} has no channel Name`]);
  const profile = ctx.readJson(PROFILE);
  const audienceText = channelText.match(/^[-*]\s*Primary audience:\s*(.+?)\s*$/m)?.[1] ?? profile.audience?.knowledge_level;
  const format = ctx.readJson(FORMAT);
  const formatName = format.referenceClass ?? profile.format;
  if (!audienceText || typeof audienceText !== "string" || !formatName || typeof formatName !== "string") {
    throw new EvidenceError("evidence_malformed", [`${CHANNEL}, ${FORMAT} and ${PROFILE} must provide channel, audience and format policy`]);
  }
  return {
    scriptEvidence,
    policy: {
      channel,
      audience: audienceText,
      format: formatName,
      language: profile.audience?.language ?? null
    }
  };
}
