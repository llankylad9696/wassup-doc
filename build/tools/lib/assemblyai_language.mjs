const ASSEMBLYAI_LANGUAGE_MAP = Object.freeze({
  "en-US": "en_us", "en_US": "en_us", "en-us": "en_us",
  "en-GB": "en_uk", "en_GB": "en_uk", "en-gb": "en_uk",
  "en-AU": "en_au", "en_AU": "en_au", "en-au": "en_au",
  en: "en", en_us: "en_us", en_uk: "en_uk", en_au: "en_au",
});

export function normalizeAssemblyAiLanguage(value) {
  if (value === undefined || value === null || value === "") return "en_us";
  if (!ASSEMBLYAI_LANGUAGE_MAP[value])
    throw new Error(`invalid local language configuration: unsupported AssemblyAI language locale ${JSON.stringify(value)}`);
  return ASSEMBLYAI_LANGUAGE_MAP[value];
}
