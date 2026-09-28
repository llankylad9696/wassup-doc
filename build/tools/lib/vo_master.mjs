import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const DEFAULT_POLICY = "build/config/vo_master_policy.json";
const finite = value => Number.isFinite(Number(value)) ? Number(value) : null;
const dbToLinear = db => 10 ** (Number(db) / 20);
const fail = message => { throw new Error(`VO MASTER REFUSED: ${message}`); };

export function loadVoMasterPolicy(root = process.cwd(), policyFile = DEFAULT_POLICY) {
  const file = path.resolve(root, policyFile);
  if (!fs.existsSync(file)) fail(`policy missing: ${policyFile}`);
  const policy = JSON.parse(fs.readFileSync(file, "utf8"));
  if (policy.schemaVersion !== 1 || policy.enabled !== true || !policy.filters) fail("policy is missing schemaVersion=1, enabled=true, or filters");
  return policy;
}

function voicePolicy(policy, voiceId) {
  const base = policy.filters;
  const override = voiceId && policy.voices?.[voiceId]?.filters ? policy.voices[voiceId].filters : {};
  return {
    ...base,
    ...override,
    mudCut: { ...base.mudCut, ...override.mudCut },
    presenceLift: { ...base.presenceLift, ...override.presenceLift },
    deEsser: { ...base.deEsser, ...override.deEsser },
    breathAttenuation: { ...base.breathAttenuation, ...override.breathAttenuation },
    compressor: { ...base.compressor, ...override.compressor },
    clickReduction: { ...base.clickReduction, ...override.clickReduction },
    noiseReduction: { ...base.noiseReduction, ...override.noiseReduction },
    limiter: { ...base.limiter, ...override.limiter }
  };
}

function filterNumber(value, label, { min = -Infinity, max = Infinity } = {}) {
  const number = finite(value);
  if (number === null || number < min || number > max) fail(`${label} is outside its bounded range`);
  return number;
}

/** Return the deterministic FFmpeg chain applied to the narration input. */
export function buildVoMasterFilter({ policy = loadVoMasterPolicy(), voiceId = null } = {}) {
  const filters = voicePolicy(policy, voiceId);
  const highPassHz = filterNumber(filters.highPassHz, "highPassHz", { min: 50, max: 120 });
  const mud = filters.mudCut, presence = filters.presenceLift, deEsser = filters.deEsser;
  const compressor = filters.compressor, limiter = filters.limiter, breath = filters.breathAttenuation;
  const maxReduction = filterNumber(compressor.maxGainReductionDb, "compressor.maxGainReductionDb", { min: 0, max: 8 });
  const thresholdDb = filterNumber(compressor.thresholdDb, "compressor.thresholdDb", { min: -24, max: -3 });
  const ratio = filterNumber(compressor.ratio, "compressor.ratio", { min: 1.5, max: 4 });
  const theoreticalMaxReduction = Math.abs(thresholdDb) * (1 - 1 / ratio);
  if (theoreticalMaxReduction > maxReduction + 0.25) fail("compressor configuration can exceed maxGainReductionDb");
  const limitDbtp = filterNumber(limiter.limitDbtp, "limiter.limitDbtp", { min: -3, max: -0.1 });
  const chain = [
    `highpass=f=${highPassHz}`,
    `equalizer=f=${filterNumber(mud.frequencyHz, "mudCut.frequencyHz", { min: 250, max: 350 })}:t=q:w=${filterNumber(mud.q, "mudCut.q", { min: 0.3, max: 3 })}:g=${filterNumber(mud.gainDb, "mudCut.gainDb", { min: -5, max: 0 })}`,
    `equalizer=f=${filterNumber(presence.frequencyHz, "presenceLift.frequencyHz", { min: 3000, max: 5000 })}:t=q:w=${filterNumber(presence.q, "presenceLift.q", { min: 0.3, max: 3 })}:g=${filterNumber(presence.gainDb, "presenceLift.gainDb", { min: 0, max: 4 })}`,
    `deesser=i=${filterNumber(deEsser.intensity, "deEsser.intensity", { min: 0, max: 1 })}:m=${filterNumber(deEsser.max, "deEsser.max", { min: 0, max: 1 })}:f=${filterNumber(deEsser.frequency, "deEsser.frequency", { min: 0, max: 1 })}`
  ];
  if (breath?.enabled) {
    const thresholdDb = filterNumber(breath.thresholdDb, "breathAttenuation.thresholdDb", { min: -60, max: -24 });
    const threshold = dbToLinear(thresholdDb).toFixed(6);
    const ratio = filterNumber(breath.ratio, "breathAttenuation.ratio", { min: 1, max: 4 });
    const rangeDb = filterNumber(breath.rangeDb, "breathAttenuation.rangeDb", { min: -9, max: 0 });
    chain.push(`agate=threshold=${threshold}:ratio=${ratio}:attack=${filterNumber(breath.attackMs, "breathAttenuation.attackMs", { min: 5, max: 80 })}:release=${filterNumber(breath.releaseMs, "breathAttenuation.releaseMs", { min: 80, max: 500 })}:range=${dbToLinear(rangeDb).toFixed(6)}:makeup=1:mode=downward:link=average`);
  }
  if (filters.clickReduction?.enabled) {
    chain.push(`adeclick=window=${filterNumber(filters.clickReduction.window, "clickReduction.window", { min: 10, max: 100 })}:overlap=${filterNumber(filters.clickReduction.overlap, "clickReduction.overlap", { min: 50, max: 95 })}:threshold=${filterNumber(filters.clickReduction.threshold, "clickReduction.threshold", { min: 1, max: 10 })}`);
  }
  if (filters.noiseReduction?.enabled) {
    chain.push(`afftdn=nr=${filterNumber(filters.noiseReduction.reductionDb, "noiseReduction.reductionDb", { min: 0.01, max: 12 })}:nf=${filterNumber(filters.noiseReduction.noiseFloorDb, "noiseReduction.noiseFloorDb", { min: -80, max: -20 })}:tn=${filters.noiseReduction.trackNoise ? 1 : 0}`);
  }
  chain.push(`acompressor=threshold=${dbToLinear(thresholdDb).toFixed(6)}:ratio=${ratio}:attack=${filterNumber(compressor.attackMs, "compressor.attackMs", { min: 10, max: 80 })}:release=${filterNumber(compressor.releaseMs, "compressor.releaseMs", { min: 80, max: 500 })}:knee=${filterNumber(compressor.knee, "compressor.knee", { min: 1, max: 8 })}:makeup=1:mix=1`);
  chain.push(`alimiter=limit=${dbToLinear(limitDbtp).toFixed(6)}:attack=${filterNumber(limiter.attackMs, "limiter.attackMs", { min: 0.1, max: 80 })}:release=${filterNumber(limiter.releaseMs, "limiter.releaseMs", { min: 1, max: 800 })}:level=0:latency=1`);
  return chain.join(",");
}

function parseLast(regex, text) {
  const values = [...String(text || "").matchAll(regex)].map(match => Number(match[1])).filter(Number.isFinite);
  return values.length ? values.at(-1) : null;
}

function parseAll(regex, text) {
  return [...String(text || "").matchAll(regex)].map(match => Number(match[1])).filter(Number.isFinite);
}

function runAudioProbe(file, ffmpegPath, filter) {
  const result = spawnSync(ffmpegPath, ["-hide_banner", "-nostats", "-i", file, "-af", filter, "-f", "null", "-"], { encoding: "utf8", shell: false, windowsHide: true });
  if (result.status !== 0) fail(`FFmpeg measurement failed for ${file}: ${String(result.stderr || "").slice(-600)}`);
  return String(result.stderr || "");
}

/** Measure the actual file. Metrics are intentionally independent of manifest claims. */
export function measureVoMasterAudio(file, { ffmpegPath = process.env.FFMPEG_PATH || "ffmpeg", policy = loadVoMasterPolicy() } = {}) {
  const loudness = runAudioProbe(file, ffmpegPath, "ebur128=peak=true:framelog=verbose");
  const stats = runAudioProbe(file, ffmpegPath, "astats=metadata=1:reset=0");
  const sibilance = runAudioProbe(file, ffmpegPath, "highpass=f=5000,lowpass=f=9000,astats=metadata=1:reset=0");
  const frameStats = runAudioProbe(file, ffmpegPath, "astats=metadata=1:reset=1");
  const integratedLufs = parseLast(/\bI:\s*(-?\d+(?:\.\d+)?)\s*LUFS/g, loudness);
  const truePeakDbtp = parseLast(/\bPeak:\s*(-?\d+(?:\.\d+)?)\s*dBFS/g, loudness) ?? parseLast(/Peak level dB:\s*(-?\d+(?:\.\d+)?)/g, stats);
  const rmsDb = parseLast(/RMS level dB:\s*(-?\d+(?:\.\d+)?)/g, stats);
  const sibilanceRmsDb = parseLast(/RMS level dB:\s*(-?\d+(?:\.\d+)?)/g, sibilance);
  const frameRms = parseAll(/RMS level dB:\s*(-?\d+(?:\.\d+)?)/g, frameStats).sort((a, b) => a - b);
  const percentile = filterNumber(policy.measurement?.noiseFloorPercentile ?? 10, "noiseFloorPercentile", { min: 1, max: 50 });
  const noiseFloorDb = frameRms.length ? frameRms[Math.min(frameRms.length - 1, Math.floor((percentile / 100) * frameRms.length))] : rmsDb;
  const crestFactorDb = truePeakDbtp !== null && rmsDb !== null ? Number((truePeakDbtp - rmsDb).toFixed(3)) : null;
  if ([integratedLufs, truePeakDbtp, rmsDb, sibilanceRmsDb, noiseFloorDb].some(value => value === null)) fail(`incomplete measurement for ${file}`);
  return {
    file,
    integratedLufs,
    truePeakDbtp,
    rmsDb,
    crestFactorDb,
    sibilanceBandHz: [...(policy.measurement?.sibilanceBandHz || [5000, 9000])],
    sibilanceBandEnergyDb: sibilanceRmsDb,
    noiseFloorDb,
    clipping: truePeakDbtp >= 0,
    method: "ffmpeg-ebur128-astats-bandpass"
  };
}

export function measureVoMasterPair(beforeFile, afterFile, options = {}) {
  return { before: measureVoMasterAudio(beforeFile, options), after: measureVoMasterAudio(afterFile, options), bounded: true };
}

/**
 * Re-time only a newly computed word timeline. Existing recordings are never
 * stretched here; callers must opt in when timings are being recomputed.
 */
export function normalizePauseTimings(words, { sectionBoundaries = [], maxMidSentencePauseSec = 0.9, sectionBoundaryBreathPauseSec = 0.35 } = {}) {
  if (!Array.isArray(words) || !words.length) return { words: [], changed: false, changes: [] };
  const sorted = words.map(word => ({ ...word, start: Number(word.start), end: Number(word.end) }));
  if (sorted.some(word => !Number.isFinite(word.start) || !Number.isFinite(word.end) || word.end < word.start)) fail("word timings must be finite and ordered");
  const boundaries = new Set(sectionBoundaries.map(value => Number(value)).filter(Number.isFinite).map(value => value.toFixed(3)));
  const changes = [];
  let offset = 0;
  for (let index = 0; index < sorted.length; index += 1) {
    const prior = sorted[index - 1];
    const word = sorted[index];
    if (prior) {
      const originalGap = word.start - prior.end;
      const isBoundary = boundaries.has(word.start.toFixed(3)) || boundaries.has(prior.end.toFixed(3));
      const targetGap = isBoundary ? Math.max(sectionBoundaryBreathPauseSec, Math.min(originalGap, maxMidSentencePauseSec)) : Math.min(originalGap, maxMidSentencePauseSec);
      const delta = targetGap - originalGap;
      if (Math.abs(delta) > 0.0005) {
        offset += delta;
        if (isBoundary && originalGap < sectionBoundaryBreathPauseSec) changes.push({ index, kind: "section-breath", fromSec: originalGap, toSec: targetGap });
        if (!isBoundary || originalGap > maxMidSentencePauseSec) changes.push({ index, kind: "pause-clamp", fromSec: originalGap, toSec: targetGap });
      }
    }
    if (index) { word.start += offset; word.end += offset; }
  }
  return { words: sorted, changed: changes.length > 0, changes };
}
