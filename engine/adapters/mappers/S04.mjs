import { EvidenceError } from "../evidence_context.mjs";

const INTAKE = "build/intake/EP###.json";
const BINDING = "build/intake/current_input_binding.json";
const SCRIPT = "scripts/EP###/script.md";
const PROFILE = "build/intelligence/channel_profile.json";

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S04`]);
  if (value.status !== "succeeded") throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  return value;
}

function dominantProfile(profile) {
  const entries = Object.entries(profile.profile_mix ?? {}).filter(([, weight]) => Number.isFinite(weight) && weight > 0);
  if (entries.length === 0) throw new EvidenceError("evidence_malformed", [`${PROFILE} profile_mix has no positive profile`]);
  entries.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return entries[0][0];
}

export function mapInput(ctx) {
  const intake = ctx.readJson(INTAKE);
  const binding = ctx.readJson(BINDING);
  ctx.requireEpisode(intake.episode, INTAKE);
  ctx.requireEpisode(binding.episode, BINDING);
  if (binding.status !== "bound") throw new EvidenceError("producer_blocked", [`${BINDING} status is ${binding.status ?? "missing"}; S04 requires a bound input`]);
  if (intake.inputs?.audio?.sha256 !== binding.audio?.sha256 || intake.inputs?.script?.sha256 !== binding.script?.sha256) {
    throw new EvidenceError("evidence_inconsistent", [`${INTAKE} hashes do not match ${BINDING}`]);
  }

  const durationMs = intake.inputs?.audio?.durationMs;
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    throw new EvidenceError("contract_producer_mismatch", [`${INTAKE} inputs.audio.durationMs must be a positive ffprobe duration`]);
  }
  const rights = intake.rights;
  if (!rights || rights.script?.basis !== "operator-supplied-input" || rights.narration?.basis !== "operator-supplied-input") {
    throw new EvidenceError("contract_producer_mismatch", [`${INTAKE} rights.script.basis and rights.narration.basis must be operator-supplied-input`]);
  }
  const mappedRights = {
    ...rights,
    audio: { ...(rights.audio ?? {}), status: binding.status, source: binding.audio.source },
    script: { ...rights.script, status: binding.status, source: binding.script.source }
  };
  const scriptText = ctx.readText(SCRIPT);
  if (!scriptText.trim()) throw new EvidenceError("evidence_malformed", [`${SCRIPT} must not be empty`]);
  return {
    preflight: prior(ctx, "S03"),
    channel: intake.channel,
    profile: dominantProfile(ctx.readJson(PROFILE)),
    audio: { sha256: binding.audio.sha256, durationMs },
    script: { text: scriptText, sha256: binding.script.sha256 },
    rights: mappedRights
  };
}
