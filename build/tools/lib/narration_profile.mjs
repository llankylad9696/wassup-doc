import fs from "node:fs";
import path from "node:path";

const text = value => String(value ?? "").trim();

export function validateAi33NarrationProfile(rawProfile) {
  // Legacy channel profiles record the user's choice as selectedBy:"user"; every validator reads it the same way.
  const profile = normalizeLegacyAi33Selection(rawProfile);
  const errors = [];
  if (profile?.status !== "locked") errors.push("narration profile must be locked");
  if (!text(profile?.voiceId)) errors.push("narration profile must contain the user's selected voiceId");
  if (profile?.selectionSource !== "user") errors.push("AI33 voice selection must be recorded as user-selected");
  if (profile?.autoSelected === true) errors.push("AI33 voice may not be auto-selected");
  const locale = text(profile?.locale || profile?.language).replaceAll("_", "-").toLowerCase();
  if (locale !== "en-gb") errors.push("AI33 narration voice locale must be en-GB");
  return {ok: errors.length === 0, errors};
}

export function requireAi33NarrationProfile(profile) {
  const result = validateAi33NarrationProfile(profile);
  if (!result.ok) throw new Error(`AI33 narration profile refused: ${result.errors.join("; ")}`);
  return normalizeLegacyAi33Selection(profile);
}

export function normalizeLegacyAi33Selection(profile) {
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) return profile;
  if (profile.selectionSource == null && profile.selectedBy === "user") return {...profile, selectionSource: "user", selectionEvidence: profile.selectionEvidence ?? {selectedBy: profile.selectedBy, voiceId: profile.voiceId}};
  return profile;
}

export function loadLockedAi33NarrationProfile(root = process.cwd()) {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(path.join(root, "build", "config", "narration_profile.json"), "utf8")); }
  catch (error) { throw new Error(`AI33 narration profile refused: build/config/narration_profile.json is unreadable (${error.message})`); }
  return requireAi33NarrationProfile(normalizeLegacyAi33Selection(raw));
}
