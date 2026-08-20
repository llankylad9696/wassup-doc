// AssemblyAI pre-recorded language normalization.
//
// Channel profiles carry BCP-47-ish locale data (for example en-US, es-MX, pt-BR, sn-ZW), while
// AssemblyAI's prerecorded API expects its language_code vocabulary. Keep the translation at this
// provider boundary so the rest of the engine can remain provider-neutral and channel/profile data
// never has to be rewritten merely to satisfy one API.
//
// Universal-2 currently covers 99 languages. Universal-3.5 Pro may handle a subset first and the
// transcription request supplies Universal-2 as the ordered fallback. Regional variants other than
// AssemblyAI's explicit English spelling codes therefore collapse to their supported base language
// (es-MX -> es, pt-BR -> pt, fr-CA -> fr). Unknown base languages fail closed locally rather than
// spending an upload only to discover an invalid provider code remotely.
const UNIVERSAL_LANGUAGE_CODES = new Set([
  "en", "es", "fr", "de", "id", "it", "ja", "nl", "pl", "pt", "ru", "sv", "tr", "uk", "ca",
  "ar", "az", "bg", "bs", "zh", "cs", "da", "el", "et", "fi", "gl", "he", "hi", "hr", "hu",
  "ko", "mk", "ms", "no", "ro", "sk", "gsw", "tl", "th", "ur", "vi", "af", "be", "cy", "fa",
  "hy", "is", "kk", "lt", "lv", "mi", "mr", "sl", "sw", "ta", "am", "as", "bn", "gu", "ha",
  "jv", "ka", "km", "kn", "lb", "ln", "lo", "ml", "mn", "mt", "my", "ne", "oc", "pa", "ps",
  "sd", "sn", "so", "sr", "te", "tg", "uz", "yo", "sq", "eu", "br", "fo", "ht", "haw", "la",
  "mg", "nn", "sa", "si", "su", "tt", "bo", "tk", "yi",
]);

const ENGLISH_LOCALE_CODES = Object.freeze({
  "en-us": "en_us",
  "en-gb": "en_uk",
  "en-uk": "en_uk",
  "en-au": "en_au",
});

export function normalizeAssemblyAiLanguage(value) {
  if (value === undefined || value === null || String(value).trim() === "") return "en_us";

  const normalized = String(value).trim().toLowerCase().replaceAll("_", "-");
  if (ENGLISH_LOCALE_CODES[normalized]) return ENGLISH_LOCALE_CODES[normalized];

  const base = normalized.split("-")[0];
  if (UNIVERSAL_LANGUAGE_CODES.has(base)) return base;

  throw new Error(
    `invalid local language configuration: unsupported AssemblyAI language locale ${JSON.stringify(value)}; ` +
    "use a supported channel locale or configure a different transcription adapter rather than silently changing languages",
  );
}
