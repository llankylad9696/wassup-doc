export function buildSotCaptionTrack({ sotId, match, quoteText, style = "standard" } = {}) {
  if (!["standard", "phone-call", "archival"].includes(style)) throw new Error("unsupported SOT caption style: " + style);
  const sourceWords = match?.wordTimings;
  if (!Array.isArray(sourceWords) || !sourceWords.length) throw new Error("SOT caption track requires matched word timings");
  const tokens = String(quoteText || sourceWords.map(row => row.word).join(" ")).trim().split(/\s+/).filter(Boolean);
  if (tokens.length !== sourceWords.length) throw new Error("SOT caption quote and matched word timings disagree");
  const words = sourceWords.map((row, index) => ({
    text: tokens[index],
    startSec: Number((Number(row.start) - Number(match.startSec)).toFixed(3)),
    endSec: Number((Number(row.end) - Number(match.startSec)).toFixed(3)),
  }));
  return {
    schemaVersion: 1,
    sotId: String(sotId || ""),
    style,
    words,
    ...(style === "phone-call" ? { waveform: { enabled: true, source: "dialogue" }, labelSlot: { text: "CALL RECORDING", placement: "top" } } : {}),
    ...(style === "archival" ? { labelSlot: { text: "ARCHIVAL AUDIO", placement: "top" }, yearSlot: true } : {}),
  };
}
