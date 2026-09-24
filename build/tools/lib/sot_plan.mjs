import fs from "node:fs";
import path from "node:path";
import { resolveDomainStrategy } from "./domain_strategy.mjs";

const enumValues = (value, allowed) => allowed.includes(value);

export function readSotPolicy(root = process.cwd()) {
  const file = path.join(root, "build", "config", "sot_policy.json");
  const policy = JSON.parse(fs.readFileSync(file, "utf8"));
  if (policy.schemaVersion !== 1 || policy.kind !== "sot") throw new Error("sot_policy.json has an unsupported schema");
  return policy;
}

export function resolveSotChannelPolicy({ root = process.cwd(), strategyId = null, channelProfile = null } = {}) {
  const domainFile = path.join(root, "build", "config", "domain_strategies.json");
  const domains = JSON.parse(fs.readFileSync(domainFile, "utf8"));
  const resolved = strategyId
    ? { id: strategyId }
    : resolveDomainStrategy(root, channelProfile ? { channelProfile } : {});
  const strategy = domains.strategies?.[resolved.id];
  if (!strategy) throw new Error("SOT policy: unknown domain strategy " + resolved.id);
  const sot = strategy.sot;
  if (!sot || typeof sot.enabled !== "boolean" || !Number.isFinite(sot.maxSecondsPerSot) ||
      !Number.isFinite(sot.maxSotShareOfRuntime) || !Array.isArray(sot.allowedSpeakerRoles) ||
      !Array.isArray(sot.allowedSourceTiers)) {
    throw new Error("SOT policy is missing or invalid for domain strategy " + resolved.id);
  }
  if (sot.maxSecondsPerSot <= 0 || sot.maxSotShareOfRuntime <= 0 || sot.maxSotShareOfRuntime > 1) {
    throw new Error("SOT policy limits are outside safe bounds for domain strategy " + resolved.id);
  }
  return { strategyId: resolved.id, ...sot };
}

export function resolveYoutubeChannelPolicy({ root = process.cwd(), strategyId = null, channelProfile = null } = {}) {
  const file = path.join(root, "build", "config", "youtube_transformative_policy.json");
  const base = JSON.parse(fs.readFileSync(file, "utf8"));
  const domainFile = path.join(root, "build", "config", "domain_strategies.json");
  const domains = JSON.parse(fs.readFileSync(domainFile, "utf8"));
  const resolved = strategyId
    ? { id: strategyId }
    : resolveDomainStrategy(root, channelProfile ? { channelProfile } : {});
  const strategy = domains.strategies?.[resolved.id];
  const profile = strategy?.youtube;
  if (!profile || !Number.isFinite(profile.maximumSourceDurationSec) ||
      !Number.isFinite(profile.maximumClipSeconds) || !profile.faceCheck ||
      typeof profile.sourceAudioDefault !== "string") {
    throw new Error("YouTube policy is missing or invalid for domain strategy " + resolved.id);
  }
  return {
    ...base,
    ...profile,
    strategyId: resolved.id,
    faceCheck: { ...base.faceCheck, ...profile.faceCheck },
  };
}

export function validateSotBeat(beat, options = {}) {
  const policy = options.policy || readSotPolicy(options.root);
  const channel = options.channelPolicy || resolveSotChannelPolicy(options);
  const errors = [];
  if (!beat || typeof beat !== "object" || Array.isArray(beat)) return { ok: false, errors: ["SOT beat must be an object"] };
  if (typeof beat.id !== "string" || !/^[a-z0-9][a-z0-9._-]{1,79}$/i.test(beat.id)) errors.push("id must be a stable, bounded identifier");
  if (beat.kind !== "sot") errors.push("kind must be sot");
  if (!enumValues(beat.purpose, policy.purposes)) errors.push("purpose is invalid");
  if (typeof beat.quoteText !== "string" || !beat.quoteText.trim() || beat.quoteText.length > policy.quoteTextMaxChars) errors.push("quoteText must be a bounded verbatim quote");
  if (!enumValues(beat.speakerRole, policy.speakerRoles)) errors.push("speakerRole is invalid");
  if (beat.speakerName !== undefined && (typeof beat.speakerName !== "string" || !beat.speakerName.trim() || beat.speakerName.length > policy.speakerNameMaxChars)) errors.push("speakerName must be a bounded source-verified label when supplied");
  if (!channel.enabled) errors.push("SOT is disabled for this channel");
  if (!channel.allowedSpeakerRoles.includes(beat.speakerRole)) errors.push("speakerRole is not allowed for this channel");
  if (!Array.isArray(beat.sourcePreference) || beat.sourcePreference.length === 0 ||
      beat.sourcePreference.some(value => !enumValues(value, policy.sourcePreferences))) errors.push("sourcePreference must be a non-empty supported preference list");
  const seconds = Number(beat.maxSeconds);
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > policy.absoluteMaxSeconds || seconds > channel.maxSecondsPerSot) errors.push("maxSeconds exceeds the SOT or channel limit");
  if (!enumValues(beat.captionStyle, policy.captionStyles)) errors.push("captionStyle is invalid");
  if (!beat.narration || typeof beat.narration !== "object" ||
      !beat.narration.leadIn || typeof beat.narration.leadIn.required !== "boolean" ||
      !beat.narration.leadOut || typeof beat.narration.leadOut.required !== "boolean") {
    errors.push("narration must declare leadIn and leadOut required expectations");
  }
  if (!Array.isArray(beat.sensitivityFlags) ||
      beat.sensitivityFlags.some(value => !enumValues(value, policy.sensitivityFlags))) errors.push("sensitivityFlags must be a supported list");
  return {
    ok: errors.length === 0,
    errors,
    limits: { strategyId: channel.strategyId, maxSecondsPerSot: channel.maxSecondsPerSot, maxSotShareOfRuntime: channel.maxSotShareOfRuntime },
  };
}

export function planSotBeat(beat, options = {}) {
  const result = validateSotBeat(beat, options);
  if (!result.ok) {
    const error = new Error("invalid SOT beat: " + result.errors.join("; "));
    error.code = "SOT_BEAT_INVALID";
    error.details = result;
    throw error;
  }
  return {
    ...beat,
    kind: "sot",
    id: beat.id,
    quoteText: beat.quoteText.trim(),
    sourcePreference: [...beat.sourcePreference],
    sensitivityFlags: [...beat.sensitivityFlags],
    maxSeconds: Number(beat.maxSeconds),
    channelPolicy: result.limits,
  };
}
