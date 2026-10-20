import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {AUDIO_QA_TARGETS, measureRenderedAudio} from "./audio_qa.mjs";
import {evaluateRenderOracle, FLASH_DEFAULTS, flashFilterChain, measureRenderOracle, parseFlashes, RENDER_ORACLE_LIMITS} from "./render_oracle.mjs";

const digestFile = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const finite = value => value === null || value === undefined || value === "" ? null : Number.isFinite(Number(value)) ? Number(value) : null;
const check = (id, pass, actual, target) => ({id, status: pass ? "PASS" : "FAIL", actual, target});

function normalizedWords(value) {
  return String(value || "").normalize("NFKC").toLowerCase().replace(/[\u2019']/gu, "").match(/[\p{L}\p{N}]+/gu) || [];
}

function srtWords(srt) {
  const body = String(srt || "")
    .replace(/^[ \t]*\d+[ \t]*$/gmu, " ")
    .replace(/^[ \t]*(?:\d{2}:)?\d{2}:\d{2}[,.]\d{3}[ \t]+-->[ \t]+(?:\d{2}:)?\d{2}:\d{2}[,.]\d{3}(?:[ \t]+.*)?[ \t]*$/gmu, " ")
    .replace(/^[ \t]*WEBVTT[ \t]*$/gmu, " ")
    .replace(/<[^>]*>/gu, " ");
  return normalizedWords(body);
}

function lcsRow(a, aStart, aEnd, b, bStart, bEnd, reverse = false) {
  const width = bEnd - bStart;
  let previous = new Uint32Array(width + 1);
  for (let i = 0; i < aEnd - aStart; i++) {
    const current = new Uint32Array(width + 1);
    const left = reverse ? a[aEnd - i - 1] : a[aStart + i];
    for (let j = 1; j <= width; j++) {
      const right = reverse ? b[bEnd - j] : b[bStart + j - 1];
      current[j] = left === right ? previous[j - 1] + 1 : Math.max(previous[j], current[j - 1]);
    }
    previous = current;
  }
  return previous;
}

function lcsPairs(a, b, aStart = 0, aEnd = a.length, bStart = 0, bEnd = b.length, pairs = []) {
  if (aStart >= aEnd || bStart >= bEnd) return pairs;
  if (aEnd - aStart === 1) {
    for (let j = bStart; j < bEnd; j++) if (a[aStart] === b[j]) { pairs.push([aStart, j]); break; }
    return pairs;
  }
  if (bEnd - bStart === 1) {
    for (let i = aStart; i < aEnd; i++) if (a[i] === b[bStart]) { pairs.push([i, bStart]); break; }
    return pairs;
  }
  const aMiddle = aStart + Math.floor((aEnd - aStart) / 2);
  const forward = lcsRow(a, aStart, aMiddle, b, bStart, bEnd);
  const reverse = lcsRow(a, aMiddle, aEnd, b, bStart, bEnd, true);
  const width = bEnd - bStart;
  let split = 0, best = -1;
  for (let j = 0; j <= width; j++) {
    const score = forward[j] + reverse[width - j];
    if (score > best) { best = score; split = j; }
  }
  const bMiddle = bStart + split;
  lcsPairs(a, b, aStart, aMiddle, bStart, bMiddle, pairs);
  lcsPairs(a, b, aMiddle, aEnd, bMiddle, bEnd, pairs);
  return pairs;
}

function captionAccuracy(captionsSrt, narrationText) {
  const caption = srtWords(captionsSrt), narration = normalizedWords(narrationText);
  const pairs = lcsPairs(caption, narration);
  const ratio = caption.length && narration.length ? pairs.length / Math.max(caption.length, narration.length) : 0;
  const differingSpans = [];
  let captionCursor = 0, narrationCursor = 0;
  for (const [captionIndex, narrationIndex] of [...pairs, [caption.length, narration.length]]) {
    if (captionIndex > captionCursor || narrationIndex > narrationCursor) {
      differingSpans.push({
        captionWordRange: [captionCursor, captionIndex],
        narrationWordRange: [narrationCursor, narrationIndex],
        captions: caption.slice(captionCursor, captionIndex).join(" "),
        narration: narration.slice(narrationCursor, narrationIndex).join(" "),
      });
      if (differingSpans.length === 10) break;
    }
    captionCursor = captionIndex + 1;
    narrationCursor = narrationIndex + 1;
  }
  return {ratio: Number(ratio.toFixed(6)), differingSpans};
}

function streamDuration(stream) {
  const direct = finite(stream?.duration);
  if (direct !== null && direct >= 0) return direct;
  const ticks = finite(stream?.duration_ts), parts = String(stream?.time_base || "").split("/").map(Number);
  if (ticks === null || parts.length !== 2 || !parts.every(Number.isFinite) || parts[1] === 0) return null;
  const value = ticks * parts[0] / parts[1];
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function measureStreamDurations({file, ffprobePath, spawn}) {
  const result = spawn(ffprobePath, ["-v", "error", "-show_entries", "stream=codec_type,duration,duration_ts,time_base", "-of", "json", file], {
    encoding: "utf8", shell: false, windowsHide: true, timeout: 30000, maxBuffer: 16 * 1024 * 1024,
  });
  if (result?.error || result?.status !== 0) throw new Error(`ffprobe stream duration measurement failed: ${result?.error?.message || result?.stderr || result?.status}`);
  const streams = JSON.parse(result.stdout || "{}").streams;
  if (!Array.isArray(streams)) throw new Error("ffprobe returned no stream list");
  const durations = type => streams.filter(row => row?.codec_type === type).map(streamDuration);
  const audio = durations("audio"), video = durations("video");
  if (!audio.length || !video.length || [...audio, ...video].some(value => value === null)) throw new Error("ffprobe could not measure every audio and video stream duration");
  const differences = audio.flatMap(a => video.map(v => Number(Math.abs(a - v).toFixed(6))));
  return {audio, video, differences};
}

function maxFlashesPerSecond(flashes) {
  let maximum = 0, left = 0;
  for (let right = 0; right < flashes.length; right++) {
    while (flashes[right].startSec - flashes[left].startSec >= 1) left++;
    maximum = Math.max(maximum, right - left + 1);
  }
  return maximum;
}

function failureText(error) {
  return String(error?.message || error || "measurement unavailable").slice(0, 500);
}

export function finalMediaQaFailureMessage(report) {
  const ids = (report?.checks || []).filter(row => row?.status === "FAIL").map(row => row.id);
  return `P12 final-file QA failed checks: ${ids.length ? ids.join(", ") : "unknown"}`;
}

export function requireFinalMediaQaPass(report, fail) {
  if (report?.status !== "PASS" || !Array.isArray(report.checks) || report.checks.some(row => row?.status !== "PASS")) {
    fail("QA_BLOCK", finalMediaQaFailureMessage(report));
  }
}

/** Run deterministic technical and caption checks over the assembled delivery file. */
export function runFinalMediaQa({file, durationSeconds, profile, ffmpegPath, ffprobePath, spawn = spawnSync, captionsSrt, narrationText, staticSpanResolver = null} = {}) {
  if (typeof file !== "string" || !file || typeof ffmpegPath !== "string" || !ffmpegPath || typeof ffprobePath !== "string" || !ffprobePath ||
      !(Number(durationSeconds) > 0) || !profile?.quality || typeof profile.quality !== "object" || typeof captionsSrt !== "string" || typeof narrationText !== "string") {
    throw new TypeError("final media QA requires the assembled file, expected duration, delivery profile, media binaries, captions and narration");
  }
  const duration = Number(durationSeconds), bytesHash = digestFile(file), checks = [];
  let audio = null, audioError = null;
  try { audio = measureRenderedAudio(file, {ffmpegPath, spawn}); } catch (error) { audioError = failureText(error); }
  checks.push(check("loudness.integrated", audio !== null && Number.isFinite(audio.integratedLufs) &&
    Math.abs(audio.integratedLufs - AUDIO_QA_TARGETS.integratedLufs) <= AUDIO_QA_TARGETS.toleranceLu,
  audio ? {integratedLufs: audio.integratedLufs} : {error: audioError}, {targetLufs: AUDIO_QA_TARGETS.integratedLufs, toleranceLu: AUDIO_QA_TARGETS.toleranceLu}));
  checks.push(check("loudness.truePeak", audio !== null && Number.isFinite(audio.truePeakDbtp) && audio.truePeakDbtp <= AUDIO_QA_TARGETS.truePeakDbtp,
    audio ? {truePeakDbtp: audio.truePeakDbtp} : {error: audioError}, {maximumDbtp: AUDIO_QA_TARGETS.truePeakDbtp}));

  let oracle = null, oracleError = null;
  try {
    const measurement = measureRenderOracle({file, profile, durationSeconds: duration, ffmpegPath, spawn,
      measureAudio: () => audio || {integratedLufs: null, truePeakDbtp: null, clipping: false}});
    oracle = evaluateRenderOracle({measurement, profile, scope: "final", staticSpanResolver});
  } catch (error) { oracleError = failureText(error); }
  const metrics = oracle?.metrics;
  const oracleFindings = oracle?.findings || [];
  const blackRuns = metrics?.blackRunsSeconds || [];
  const freezeRuns = metrics?.freezeRunsSeconds || [];
  const silenceRuns = metrics?.silenceRunsSeconds || [];
  checks.push(check("picture.black", Boolean(oracle) && !oracleFindings.some(row => row.code === "RENDER_ORACLE_BLACK"),
    oracle ? {runsSeconds: blackRuns, findings: oracleFindings.filter(row => row.code === "RENDER_ORACLE_BLACK")} : {error: oracleError},
  {maximumRunSeconds: Number(profile.quality.maximumBlackRunSeconds)}));
  checks.push(check("picture.freeze", Boolean(oracle) && !oracleFindings.some(row => row.code === "RENDER_ORACLE_FREEZE"),
    oracle ? {runsSeconds: freezeRuns, findings: oracleFindings.filter(row => row.code === "RENDER_ORACLE_FREEZE"), staticSpans: oracle.staticSpans} : {error: oracleError},
  {maximumRunSeconds: Number(profile.quality.maximumFreezeRunSeconds)}));
  checks.push(check("audio.silence", Boolean(oracle) && !oracleFindings.some(row => row.code === "RENDER_ORACLE_SILENCE"),
    oracle ? {runsSeconds: silenceRuns, findings: oracleFindings.filter(row => row.code === "RENDER_ORACLE_SILENCE")} : {error: oracleError},
  {maximumRunSeconds: RENDER_ORACLE_LIMITS.maxSilenceRunSeconds, noiseDb: RENDER_ORACLE_LIMITS.silenceNoiseDb}));

  let flashResult = null, flashError = null;
  try {
    const result = spawn(ffmpegPath, ["-hide_banner", "-nostats", "-i", file, "-vf", flashFilterChain(), "-an", "-f", "null", "-"], {
      encoding: "utf8", shell: false, windowsHide: true, timeout: 1800000, maxBuffer: 64 * 1024 * 1024,
    });
    if (result?.error || result?.status !== 0) throw new Error(`ffmpeg flash scan failed: ${result?.error?.message || result?.stderr || result?.status}`);
    flashResult = parseFlashes(result.stderr, FLASH_DEFAULTS);
  } catch (error) { flashError = failureText(error); }
  const flashPeak = flashResult?.status === "measured" ? maxFlashesPerSecond(flashResult.flashes) : null;
  checks.push(check("photosensitivity.flashes", flashResult?.status === "measured" && flashResult.windows.length === 0,
    flashResult ? {status: flashResult.status, frameCount: flashResult.frameCount, flashCount: flashResult.flashes.length, maxFlashesPerSecond: flashPeak, windows: flashResult.windows, ...(flashResult.reason ? {reason: flashResult.reason} : {})} : {error: flashError},
  {maximumFlashesPerSecond: FLASH_DEFAULTS.maxFlashesPerSecond, flashLumaDelta: FLASH_DEFAULTS.flashLumaDelta}));

  let streamMetrics = null, streamError = null;
  try { streamMetrics = measureStreamDurations({file, ffprobePath, spawn}); } catch (error) { streamError = failureText(error); }
  const streamPass = streamMetrics !== null && streamMetrics.differences.every(value => value <= 0.04) &&
    [...streamMetrics.audio, ...streamMetrics.video].every(value => Math.abs(value - duration) <= 0.1);
  checks.push(check("sync.streamDurations", streamPass,
    streamMetrics ? {...streamMetrics, expectedDurationSeconds: duration} : {error: streamError},
  {maximumAudioVideoDifferenceSeconds: 0.04, expectedDurationSeconds: duration, maximumDurationDeviationSeconds: 0.1}));

  const captions = captionAccuracy(captionsSrt, narrationText);
  checks.push(check("captions.textAccuracy", captions.ratio >= 0.98 && normalizedWords(narrationText).length > 0 && srtWords(captionsSrt).length > 0,
    captions, {minimumWordLcsRatio: 0.98}));

  return {schemaVersion: "FinalMediaQaV1", file, sha256: bytesHash, checks, status: checks.every(row => row.status === "PASS") ? "PASS" : "FAIL"};
}
