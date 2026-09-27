const text = value => String(value ?? "").trim();

export function validateAi33NarrationProfile(profile) {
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
  return profile;
}
