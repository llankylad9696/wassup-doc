/** Typed, fail-closed audio QA. Metrics may come from ffmpeg/ffprobe or tests. */
export const AUDIO_QA_TARGETS = Object.freeze({ integratedLufs: -14, toleranceLu: 1, truePeakDbtp: -1, voDominanceDb: 6, maxSilenceGapSec: 1.25 });
export class AudioQaError extends Error { constructor(code, message, details = {}) { super(message); this.name = "AudioQaError"; this.code = code; this.details = details; } }
const num = value => Number.isFinite(Number(value)) ? Number(value) : null;

export function validateAudioMetrics(metrics = {}, options = {}) {
  const target = { ...AUDIO_QA_TARGETS, ...options };
  const loudness = num(metrics.integratedLufs ?? metrics.inputI ?? metrics.loudness);
  if (loudness === null) throw new AudioQaError("audio-qa-metrics-missing", "integrated loudness is missing");
  if (Math.abs(loudness - target.integratedLufs) > target.toleranceLu) throw new AudioQaError("audio-qa-loudness", `integrated loudness ${loudness} LUFS is outside ${target.integratedLufs}±${target.toleranceLu}`, { loudness, target: target.integratedLufs });
  const truePeak = num(metrics.truePeakDbtp ?? metrics.truePeak ?? metrics.outputTp);
  if (truePeak === null) throw new AudioQaError("audio-qa-metrics-missing", "true peak is missing");
  if (truePeak > target.truePeakDbtp + 0.001) throw new AudioQaError("audio-qa-true-peak", `true peak ${truePeak} dBTP exceeds ${target.truePeakDbtp} dBTP`, { truePeak, target: target.truePeakDbtp });
  if (metrics.clipping === true || Number(metrics.clipCount || 0) > 0) throw new AudioQaError("audio-qa-clipping", "audio contains clipping samples", { clipCount: metrics.clipCount || null });
  const windows = Array.isArray(metrics.windows) ? metrics.windows : [];
  for (const window of windows) {
    const dominance = num(window.voDominanceDb ?? window.voBandMinusBedDb);
    if (dominance === null) throw new AudioQaError("audio-qa-intelligibility-missing", "VO dominance is missing for a placed audio window", { window });
    if (dominance < target.voDominanceDb) throw new AudioQaError("audio-qa-vo-masked", `VO dominance ${dominance} dB is below ${target.voDominanceDb} dB`, { window, required: target.voDominanceDb });
  }
  const silenceGap = num(metrics.maxSilenceGapSec ?? metrics.silenceGapSec);
  if (silenceGap !== null && silenceGap > target.maxSilenceGapSec) throw new AudioQaError("audio-qa-silence-gap", `silence gap ${silenceGap}s exceeds ${target.maxSilenceGapSec}s`, { silenceGap });
  return { status: "PASS", target, measured: { integratedLufs: loudness, truePeakDbtp: truePeak, windows: windows.length, maxSilenceGapSec: silenceGap }, failures: [] };
}

export function assertAudioQa(metrics, options = {}) { return validateAudioMetrics(metrics, options); }
export const runAudioQa = validateAudioMetrics;
