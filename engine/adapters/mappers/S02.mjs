import { EvidenceError } from "../evidence_context.mjs";

const MODE = "build/production_mode.json";
const POLICY = "production/SUPERVISOR_POLICY.json";
const CHANNEL = "production/CHANNEL_PROFILE.md";
const PROFILE = "build/intelligence/channel_profile.json";

function channelName(text) {
  const match = text.match(/^[-*]\s*Name:\s*(.+?)\s*$/m);
  if (!match) throw new EvidenceError("evidence_malformed", [`${CHANNEL} has no channel Name`]);
  return match[1];
}

function dominantProfile(profile) {
  const mix = profile.profile_mix;
  if (!mix || typeof mix !== "object" || Array.isArray(mix)) {
    throw new EvidenceError("evidence_malformed", [`${PROFILE} profile_mix must be an object`]);
  }
  const entries = Object.entries(mix).filter(([, weight]) => Number.isFinite(weight) && weight > 0);
  if (entries.length === 0) throw new EvidenceError("evidence_malformed", [`${PROFILE} profile_mix has no positive profile`]);
  entries.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return entries[0][0];
}

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S02`]);
  if (value.status !== "succeeded") throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  return value;
}

export function mapInput(ctx) {
  const mode = ctx.readJson(MODE);
  ctx.requireEpisode(mode.episode, MODE);
  if (typeof mode.mode !== "string" || !mode.mode.trim() || typeof mode.declaredAt !== "string") {
    throw new EvidenceError("evidence_malformed", [`${MODE} mode and declaredAt are required`]);
  }
  const policy = ctx.readJson(POLICY);
  if (policy.productionMode !== mode.mode) {
    throw new EvidenceError("evidence_inconsistent", [`${POLICY} productionMode does not match ${MODE} mode`]);
  }
  let channel = mode.channel;
  let profile = mode.profile;
  const derived = {};
  if (mode.channel !== undefined && (typeof mode.channel !== "string" || !mode.channel.trim())) {
    throw new EvidenceError("contract_producer_mismatch", [`${MODE} channel must be a non-empty resolved identity`]);
  }
  if (mode.profile !== undefined && (typeof mode.profile !== "string" || !mode.profile.trim())) {
    throw new EvidenceError("contract_producer_mismatch", [`${MODE} profile must be a non-empty resolved identity`]);
  }
  if (channel === undefined) { channel = channelName(ctx.readText(CHANNEL)); derived.channel = CHANNEL; }
  if (profile === undefined) { profile = dominantProfile(ctx.readJson(PROFILE)); derived.profile = PROFILE; }
  const input = { resume: prior(ctx, "S01"), channel, profile };
  if (derived.channel) input.channelDerivedFrom = derived.channel;
  if (derived.profile) input.profileDerivedFrom = derived.profile;
  if (Object.keys(derived).length > 0) input.derivedFrom = { ...derived };
  if (Object.hasOwn(mode, "reapprovalRequired")) input.reapprovalRequired = mode.reapprovalRequired;
  return input;
}
