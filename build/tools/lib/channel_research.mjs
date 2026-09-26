import fs from "node:fs";
import path from "node:path";

// One resolver for the channel profile's research inputs ({channelProfile.research.claimsFile} and friends).
// Paths may carry the episode as EP### so each episode reads its own ledger (research/episodes/EP###/claims.json);
// a fixed per-video path in a channel-wide profile would feed Video 1's claims to Video 2. Used by the S06 input
// resolver, the script validator's authoring identity and the stage input fingerprint (which previously hashed
// the literal placeholder, so ledger edits never re-ran S06).
export const RESEARCH_PLACEHOLDERS = Object.freeze({
  "{channelProfile.research.claimsFile}": profile => profile?.research?.claimsFile,
  "{channelProfile.research.sourcesFile}": profile => profile?.research?.sourcesFile,
  "{channelProfile.channel_standards_file}": profile => profile?.channel_standards_file || profile?.channelStandardsFile,
});

export function readChannelProfile(root) {
  try { return JSON.parse(fs.readFileSync(path.join(root, "build", "intelligence", "channel_profile.json"), "utf8").replace(/^﻿/, "")); }
  catch { return {}; }
}

export function safeResearchPath(root, value, episode, label) {
  if (typeof value !== "string" || !value.trim()) return null;
  const ep = String(episode || "").toUpperCase();
  if (value.includes("EP###") && !/^EP\d{3}$/.test(ep)) throw new Error(`channel_profile.${label} needs an EP### episode to resolve`);
  const normalized = value.trim().replaceAll("\\", "/").replaceAll("EP###", ep);
  if (path.isAbsolute(normalized) || normalized.includes(":") || normalized.split("/").some(part => !part || part === "." || part === ".."))
    throw new Error(`channel_profile.${label} must be a safe path relative to the channel project`);
  const base = path.resolve(root), file = path.resolve(base, normalized);
  if (file !== base && !file.startsWith(`${base}${path.sep}`)) throw new Error(`channel_profile.${label} escapes the channel project`);
  return normalized;
}

// Resolve one placeholder to a project-relative path, or null when the profile does not declare it.
export function resolveResearchPlaceholder(root, placeholder, episode, profile = readChannelProfile(root)) {
  const pick = RESEARCH_PLACEHOLDERS[placeholder];
  if (!pick) return undefined;
  return safeResearchPath(root, pick(profile), episode, placeholder.slice(16, -1));
}
