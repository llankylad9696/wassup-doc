import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const text = (value) => String(value ?? "").trim();
const finitePositive = (value) => Number.isFinite(Number(value)) && Number(value) > 0;

function optionalBinaryPackage(name) {
  try {
    const loaded = require(name);
    return text(typeof loaded === "string" ? loaded : loaded?.path || loaded?.default?.path || loaded?.default || "");
  } catch {
    return "";
  }
}

function existingBinary(candidate) {
  if (!candidate) return "";
  try { return fs.statSync(candidate).isFile() ? candidate : ""; } catch { return ""; }
}

/** The project-resolved ffmpeg/ffprobe: FFMPEG_PATH/FFPROBE_PATH, else the packaged static binary (module-relative, so any root works), else PATH. */
export function resolveBinary(name) {
  const envName = name === "ffmpeg" ? "FFMPEG_PATH" : "FFPROBE_PATH";
  const configured = existingBinary(text(process.env[envName]));
  if (configured) return configured;
  const packaged = existingBinary(optionalBinaryPackage(name === "ffmpeg" ? "ffmpeg-static" : "ffprobe-static"));
  if (packaged) return packaged;
  return name;
}

function run(binary, args, timeoutMs) {
  return spawnSync(binary, args, {
    encoding: "utf8",
    shell: false,
    windowsHide: true,
    timeout: timeoutMs,
    maxBuffer: 2 * 1024 * 1024,
  });
}

function durationFromFfmpegOutput(output) {
  const match = String(output || "").match(/Duration:\s*(\d+):([0-5]\d):([0-5]\d(?:\.\d+)?)/i);
  if (!match) return null;
  const seconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  return finitePositive(seconds) ? seconds : null;
}

/** Probe a local media file with the project-resolved ffprobe/ffmpeg binaries. */
export function probeDurationMs(file, { timeoutMs = 120_000 } = {}) {
  if (!file || !fs.existsSync(file)) throw new Error(`media duration source is missing: ${file}`);
  const source = path.resolve(file);
  const ffprobe = run(resolveBinary("ffprobe"), [
    "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", source,
  ], timeoutMs);
  const probed = ffprobe.status === 0 ? Number(String(ffprobe.stdout || "").trim()) : null;
  if (finitePositive(probed)) return Math.round(probed * 1000);

  const ffmpeg = run(resolveBinary("ffmpeg"), ["-hide_banner", "-nostdin", "-i", source, "-t", "0", "-f", "null", "-"], timeoutMs);
  const fallback = durationFromFfmpegOutput(`${String(ffmpeg.stderr || "")}\n${String(ffmpeg.stdout || "")}`);
  if (finitePositive(fallback)) return Math.round(fallback * 1000);

  const probeError = text(ffprobe.stderr || ffprobe.error?.message || `exit ${ffprobe.status}`);
  const ffmpegError = text(ffmpeg.stderr || ffmpeg.error?.message || `exit ${ffmpeg.status}`);
  throw new Error(`unable to probe media duration for ${source}; ffprobe: ${probeError}; ffmpeg: ${ffmpegError}`);
}

/** Read the retained narration sample rate from the audio stream metadata. */
export function probeAudioSampleRateHz(file, { timeoutMs = 120_000 } = {}) {
  if (!file || !fs.existsSync(file)) throw new Error(`audio sample-rate source is missing: ${file}`);
  const source = path.resolve(file);
  const result = run(resolveBinary("ffprobe"), [
    "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=sample_rate",
    "-of", "default=noprint_wrappers=1:nokey=1", source,
  ], timeoutMs);
  const sampleRateHz = result.status === 0 ? Number(String(result.stdout || "").trim()) : NaN;
  if (Number.isSafeInteger(sampleRateHz) && sampleRateHz > 0) return sampleRateHz;
  const detail = text(result.stderr || result.error?.message || `exit ${result.status}`);
  throw new Error(`unable to probe audio sample rate for ${source}; ffprobe: ${detail}`);
}
