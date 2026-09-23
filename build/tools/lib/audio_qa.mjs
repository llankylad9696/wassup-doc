/** Typed, fail-closed audio QA. Metrics may come from ffmpeg/ffprobe or tests. */
import { spawnSync } from "node:child_process";

export const AUDIO_QA_TARGETS = Object.freeze({ integratedLufs: -14, toleranceLu: 1, truePeakDbtp: -1, voDominanceDb: 12, voBedUnderDb: 20, minVoBedUnderDb: 18, sfxUnderVoPeakDb: 6, maxSilenceGapSec: 1.25, speechBand: [1000, 4000] });
export class AudioQaError extends Error { constructor(code, message, details = {}) { super(message); this.name = "AudioQaError"; this.code = code; this.details = details; } }
const num = value => Number.isFinite(Number(value)) ? Number(value) : null;

function ebur128Lufs(stderr) {
  const matches = [...String(stderr || "").matchAll(/\bI:\s*(-?\d+(?:\.\d+)?)\s*LUFS/g)].map(match => Number(match[1])).filter(Number.isFinite);
  return matches.length ? matches.at(-1) : null;
}

function ebur128Peak(stderr) {
  const matches = [...String(stderr || "").matchAll(/\bPeak:\s*(-?\d+(?:\.\d+)?)\s*dBFS/g)].map(match => Number(match[1])).filter(Number.isFinite);
  return matches.length ? matches.at(-1) : null;
}

function astatsPeak(stderr) {
  const matches = [...String(stderr || "").matchAll(/Peak level dB:\s*(-?\d+(?:\.\d+)?)/g)].map(match => Number(match[1])).filter(Number.isFinite);
  return matches.length ? matches.at(-1) : null;
}

/** Measure the actual rendered file, not an input/manifest loudness claim. */
export function measureRenderedAudio(file, { ffmpegPath = process.env.FFMPEG_PATH || "ffmpeg", spawn = spawnSync } = {}) {
  const result = spawn(ffmpegPath, ["-hide_banner", "-nostats", "-i", file, "-af", "ebur128=peak=true:framelog=verbose", "-f", "null", "-"], { encoding: "utf8", shell: false });
  if (result?.status !== 0) throw new AudioQaError("audio-qa-ffmpeg-measurement", `ffmpeg rendered-audio measurement failed for ${file}`, { stderr: result?.stderr || "", status: result?.status });
  const integratedLufs = ebur128Lufs(result.stderr), peak = ebur128Peak(result.stderr);
  if (integratedLufs === null || peak === null) throw new AudioQaError("audio-qa-measurement-missing", `ffmpeg returned incomplete rendered-audio loudness for ${file}`, { integratedLufs, peak });
  return { integratedLufs, truePeakDbtp: peak, clipping: peak >= 0, method: "ffmpeg-ebur128" };
}

/** Measure a real audio file through ffmpeg's speech-band + ebur128 path. */
export function measureSpeechBandLufs(file, { ffmpegPath = process.env.FFMPEG_PATH || "ffmpeg", startSec = 0, durationSec = null, speechBand = AUDIO_QA_TARGETS.speechBand, spawn = spawnSync } = {}) {
  const args = ["-hide_banner", "-nostats", "-ss", String(Math.max(0, Number(startSec) || 0)), "-i", file];
  if (Number.isFinite(Number(durationSec)) && Number(durationSec) > 0) args.push("-t", String(durationSec));
  const center = Math.sqrt(Number(speechBand[0]) * Number(speechBand[1]));
  const width = Number(speechBand[1]) - Number(speechBand[0]);
  args.push("-af", `bandpass=f=${center.toFixed(2)}:w=${width.toFixed(2)},ebur128=framelog=verbose`, "-f", "null", "-");
  const result = spawn(ffmpegPath, args, { encoding: "utf8", shell: false });
  if (result?.status !== 0) throw new AudioQaError("audio-qa-ffmpeg-measurement", `ffmpeg speech-band measurement failed for ${file}`, { stderr: result?.stderr || "", status: result?.status });
  const lufs = ebur128Lufs(result.stderr);
  if (lufs === null) throw new AudioQaError("audio-qa-measurement-missing", `ffmpeg returned no speech-band loudness for ${file}`);
  return { lufs, speechBand: [...speechBand], startSec: Number(startSec) || 0, durationSec: Number(durationSec) || null, method: "ffmpeg-bandpass-ebur128" };
}

export function measureSpeechBandPeakDb(file, { ffmpegPath = process.env.FFMPEG_PATH || "ffmpeg", startSec = 0, durationSec = null, speechBand = AUDIO_QA_TARGETS.speechBand, spawn = spawnSync } = {}) {
  const args = ["-hide_banner", "-nostats", "-ss", String(Math.max(0, Number(startSec) || 0)), "-i", file];
  if (Number.isFinite(Number(durationSec)) && Number(durationSec) > 0) args.push("-t", String(durationSec));
  const center = Math.sqrt(Number(speechBand[0]) * Number(speechBand[1]));
  const width = Number(speechBand[1]) - Number(speechBand[0]);
  args.push("-af", `bandpass=f=${center.toFixed(2)}:w=${width.toFixed(2)},astats=metadata=1:reset=0`, "-f", "null", "-");
  const result = spawn(ffmpegPath, args, { encoding: "utf8", shell: false });
  if (result?.status !== 0) throw new AudioQaError("audio-qa-ffmpeg-measurement", `ffmpeg speech-band peak measurement failed for ${file}`, { stderr: result?.stderr || "", status: result?.status });
  const peakDb = astatsPeak(result.stderr);
  if (peakDb === null) throw new AudioQaError("audio-qa-measurement-missing", `ffmpeg returned no speech-band peak for ${file}`);
  return { peakDb, speechBand: [...speechBand], startSec: Number(startSec) || 0, durationSec: Number(durationSec) || null, method: "ffmpeg-bandpass-astats" };
}

/** Compare measured rendered stems. Callers must supply stems rendered by the
 * same FFmpeg graph; this helper deliberately does not trust metadata. */
export function measureSpeechBandWindow({ voFile, bedFile = null, sfxFile = null, ...options } = {}) {
  const vo = measureSpeechBandLufs(voFile, options);
  const window = { voSpeechBandLufs: vo.lufs, voDominanceDb: null, bedUnderVoDb: null, sfxUnderVoPeakDb: null, measuredBy: vo.method };
  if (bedFile) { const bed = measureSpeechBandLufs(bedFile, options); window.bedSpeechBandLufs = bed.lufs; window.voDominanceDb = Number((vo.lufs - bed.lufs).toFixed(3)); window.bedUnderVoDb = window.voDominanceDb; }
  if (sfxFile) { const sfx = measureSpeechBandPeakDb(sfxFile, options); const voPeak = measureSpeechBandPeakDb(voFile, options); window.sfxSpeechBandPeakDb = sfx.peakDb; window.voSpeechBandPeakDb = voPeak.peakDb; window.sfxUnderVoPeakDb = Number((voPeak.peakDb - sfx.peakDb).toFixed(3)); }
  return window;
}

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
    if (dominance === null && (window.bedPresent === true || window.sfxPresent === true)) throw new AudioQaError("audio-qa-intelligibility-missing", "VO dominance is missing for a placed audio window", { window });
    if (dominance !== null && dominance < target.voDominanceDb) throw new AudioQaError("audio-qa-vo-masked", `VO dominance ${dominance} dB is below ${target.voDominanceDb} dB`, { window, required: target.voDominanceDb });
    const bedUnder = num(window.bedUnderVoDb ?? window.voBedUnderDb ?? window.voBandMinusBedDb);
    if (bedUnder !== null && bedUnder < Number(options.minVoBedUnderDb ?? target.minVoBedUnderDb)) throw new AudioQaError("audio-qa-bed-under-vo", `ambience bed is only ${bedUnder} dB below VO; minimum is ${options.minVoBedUnderDb ?? target.minVoBedUnderDb} dB`, { window, required: options.minVoBedUnderDb ?? target.minVoBedUnderDb });
    const sfxUnder = num(window.sfxUnderVoPeakDb ?? window.sfxOverlapDb);
    if (sfxUnder !== null && sfxUnder < target.sfxUnderVoPeakDb) throw new AudioQaError("audio-qa-sfx-over-vo", `SFX peak is only ${sfxUnder} dB below VO; minimum is ${target.sfxUnderVoPeakDb} dB`, { window, required: target.sfxUnderVoPeakDb });
  }
  const silenceGap = num(metrics.maxSilenceGapSec ?? metrics.silenceGapSec);
  if (silenceGap !== null && silenceGap > target.maxSilenceGapSec) throw new AudioQaError("audio-qa-silence-gap", `silence gap ${silenceGap}s exceeds ${target.maxSilenceGapSec}s`, { silenceGap });
  return { status: "PASS", target, measured: { integratedLufs: loudness, truePeakDbtp: truePeak, windows: windows.length, maxSilenceGapSec: silenceGap, voDominanceDb: windows.map(window => num(window.voDominanceDb)).filter(value => value !== null).length ? Math.min(...windows.map(window => num(window.voDominanceDb)).filter(value => value !== null)) : null }, failures: [] };
}

export function assertAudioQa(metrics, options = {}) { return validateAudioMetrics(metrics, options); }
export const runAudioQa = validateAudioMetrics;

/** Bounded deterministic remediation. `measure` must render/measure real
 * stems (normally through ffmpeg) and return QA window metrics. */
export function remediateVoiceFirst({ elements = [], measure, maxIterations = 3, minGain = 0.0001, dropSfx = true, qaOptions = {} } = {}) {
  if (typeof measure !== "function") throw new AudioQaError("audio-qa-remediation-measurer-missing", "voice-first remediation requires a real stem measurement function");
  const rows = elements.map((element, index) => ({ ...element, gain: Number.isFinite(Number(element.gain)) ? Number(element.gain) : 1, index, dropped: false }));
  const measurements = [];
  for (let iteration = 0; iteration <= Math.min(3, Number(maxIterations) || 0); iteration += 1) {
    const metrics = measure(rows.map(row => ({ ...row })));
    measurements.push({ iteration, metrics });
    try { return { status: "PASS", iterations: iteration, elements: rows, measurements, qa: validateAudioMetrics(metrics, qaOptions) }; }
    catch (error) {
      if (!(error instanceof AudioQaError) || iteration >= Math.min(3, Number(maxIterations) || 0)) throw new AudioQaError("audio-qa-remediation-exhausted", "voice-first remediation failed after bounded iterations", { iterations: iteration + 1, lastError: error.code || error.message, elements: rows, measurements });
      const failing = error.details?.window || metrics.windows?.find(window => Number(window.voDominanceDb ?? 999) < Number(qaOptions.voDominanceDb ?? AUDIO_QA_TARGETS.voDominanceDb) || Number(window.bedUnderVoDb ?? 999) < Number(qaOptions.minVoBedUnderDb ?? AUDIO_QA_TARGETS.minVoBedUnderDb) || Number(window.sfxUnderVoPeakDb ?? 999) < AUDIO_QA_TARGETS.sfxUnderVoPeakDb) || {};
      const related = Array.isArray(failing.relatedElementIds) ? failing.relatedElementIds : [];
      const target = rows.find(row => row.id === failing.elementId) || rows.find(row => related.includes(row.id)) || rows.find(row => row.type === "sfx" && error.code === "audio-qa-sfx-over-vo") || rows.find(row => row.type === "music" && error.code === "audio-qa-bed-under-vo") || rows.find(row => row.type === "ambience" && error.code === "audio-qa-bed-under-vo") || rows.find(row => row.type !== "vo");
      if (!target) continue;
      if (dropSfx && target.type === "sfx" && error.code === "audio-qa-sfx-over-vo") target.dropped = true;
      else target.gain = Math.max(minGain, Number((target.gain * 0.5).toFixed(6)));
    }
  }
  throw new AudioQaError("audio-qa-remediation-exhausted", "voice-first remediation failed", { elements: rows, measurements });
}
