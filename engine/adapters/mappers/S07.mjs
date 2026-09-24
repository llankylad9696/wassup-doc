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
  if (ack.policy !== undefined && (!ack.policy || typeof ack.policy !== "object" || Array.isArray(ack.policy) || typeof ack.policy.channel !== "string" || !ack.policy.channel.trim() || typeof ack.policy.audience !== "string" || !ack.policy.audience.trim() || typeof ack.policy.format !== "string" || !ack.policy.format.trim())) {
    throw new EvidenceError("contract_producer_mismatch", [`${ACK} policy must contain channel, audience and format`]);
  }
  const producerPolicy = ack.policy;
  const channelText = ctx.readText(CHANNEL);
  const profile = ctx.readJson(PROFILE);
  const format = ctx.readJson(FORMAT);
  const channel = producerPolicy?.channel || channelText.match(/^[-*]\s*Name:\s*(.+?)\s*$/m)?.[1];
  if (!channel) throw new EvidenceError("evidence_malformed", [`${CHANNEL} has no channel Name`]);
  const audienceText = producerPolicy?.audience || (channelText.match(/^[-*]\s*Primary audience:\s*(.+?)\s*$/m)?.[1] ?? profile.audience?.knowledge_level);
  // Channel identity owns the format. FORMAT_DNA.referenceClass is a compatibility fallback
  // for the current Grocery profile, not a global format label for every channel.
  const formatName = profile.format_id || profile.format || producerPolicy?.format || format.referenceClass;
  if (!audienceText || typeof audienceText !== "string" || !formatName || typeof formatName !== "string") {
    throw new EvidenceError("evidence_malformed", [`${CHANNEL}, ${FORMAT} and ${PROFILE} must provide channel, audience and format policy`]);
  }
  const policy = producerPolicy
    ? { ...producerPolicy, channel, audience: audienceText, format: formatName }
    : { channel, audience: audienceText, format: formatName, language: profile.audience?.language ?? null, derivedFrom: "channel/profile/format config" };
  return {
    scriptEvidence,
    policy
  };
}
