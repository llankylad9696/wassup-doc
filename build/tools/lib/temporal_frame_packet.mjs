import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";

export const TEMPORAL_FRAME_PACKET_CONTRACT = "temporal-frame-packet-v1";
export const TEMPORAL_FRAME_INTERVAL_SEC = 1;
export const TEMPORAL_FRAME_MAX_COUNT = 16;
export const TEMPORAL_FRAME_WIDTH = 640;

const require = createRequire(import.meta.url);
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const finitePositive = (value) => Number.isFinite(Number(value)) && Number(value) > 0;
const text = value => String(value ?? "").trim();

function optionalBinaryPackage(name) {
  try {
    const loaded = require(name);
    const candidate = typeof loaded === "string"
      ? loaded
      : loaded?.path || loaded?.default?.path || loaded?.default || "";
    return text(candidate);
  } catch {
    return "";
  }
}

const STATIC_FFMPEG = optionalBinaryPackage("ffmpeg-static");
const STATIC_FFPROBE = optionalBinaryPackage("ffprobe-static");

function existingBinary(candidate) {
  if (!candidate || !path.isAbsolute(candidate)) return "";
  try { return fs.statSync(candidate).isFile() ? candidate : ""; }
  catch { return ""; }
}

function binary(name) {
  const envName = name === "ffmpeg" ? "FFMPEG_PATH" : "FFPROBE_PATH";
  const configured = text(process.env[envName]);
  if (configured) return configured;
  const packaged = name === "ffmpeg" ? existingBinary(STATIC_FFMPEG) : existingBinary(STATIC_FFPROBE);
  if (packaged) return packaged;
  if (name === "ffprobe") {
    const ffmpeg = existingBinary(STATIC_FFMPEG);
    if (ffmpeg) {
      const extension = path.extname(ffmpeg);
      const sibling = path.join(path.dirname(ffmpeg), `ffprobe${extension}`);
      if (existingBinary(sibling)) return sibling;
    }
  }
  return name;
}

function parseFfmpegDuration(output) {
  const match = String(output || "").match(/Duration:\s*(\d+):([0-5]\d):([0-5]\d(?:\.\d+)?)/i);
  if (!match) return null;
  const durationSec = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  return finitePositive(durationSec) ? durationSec : null;
}

function probeDurationWithFfmpeg(videoPath, timeoutMs) {
  const result = spawnSync(binary("ffmpeg"), [
    "-hide_banner", "-nostdin", "-i", videoPath, "-t", "0", "-f", "null", "-",
  ], {encoding: "utf8", windowsHide: true, shell: false, timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024});
  const output = `${String(result.stderr || "")}\n${String(result.stdout || "")}`;
  const durationSec = parseFfmpegDuration(output);
  if (durationSec) return durationSec;
  throw new Error(String(result.error?.message || result.stderr || `exit ${result.status}`).trim());
}

function probeDuration(videoPath, timeoutMs) {
  const result = spawnSync(binary("ffprobe"), [
    "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", videoPath,
  ], {encoding: "utf8", windowsHide: true, shell: false, timeout: timeoutMs, maxBuffer: 1024 * 1024});
  const durationSec = result.status === 0 ? Number(String(result.stdout || "").trim()) : null;
  if (finitePositive(durationSec)) return durationSec;
  const probeError = String(result.stderr || result.error?.message || `exit ${result.status}`).trim();
  try { return probeDurationWithFfmpeg(videoPath, timeoutMs); }
  catch (fallbackError) {
    throw new Error(`ffprobe failed: ${probeError || "no positive duration"}; ffmpeg fallback failed: ${String(fallbackError?.message || fallbackError)}`);
  }
}

/**
 * Extract a bounded, ordered image packet from an already-materialized local video.
 * The packet is ephemeral: source bytes are hashed, frame bytes are sent by the caller, and
 * temporary derivatives are removed before this function returns. Timestamps and frame indices
 * remain repository-owned; no model is allowed to invent them.
 */
export function buildTemporalFramePacket({
  videoPath,
  intervalSec = TEMPORAL_FRAME_INTERVAL_SEC,
  maxFrames = TEMPORAL_FRAME_MAX_COUNT,
  width = TEMPORAL_FRAME_WIDTH,
  timeoutMs = 120_000,
  tempRoot = os.tmpdir(),
} = {}) {
  if (!videoPath || !fs.existsSync(videoPath)) return {ok: false, errorClass: "temporal-source-missing", error: "temporal source video is missing"};
  const source = path.resolve(videoPath);
  const interval = Number(intervalSec);
  const limit = Number(maxFrames);
  const targetWidth = Number(width);
  if (!finitePositive(interval) || !Number.isInteger(limit) || limit < 2 || !Number.isInteger(targetWidth) || targetWidth < 64) {
    return {ok: false, errorClass: "temporal-packet-config-invalid", error: "temporal packet bounds are invalid"};
  }
  let scratch = null;
  try {
    const durationSec = probeDuration(source, timeoutMs);
    const expectedCount = Math.min(limit, Math.max(2, Math.ceil(durationSec / interval)));
    scratch = fs.mkdtempSync(path.join(path.resolve(tempRoot), "wassup-temporal-"));
    const pattern = path.join(scratch, "frame-%03d.jpg");
    const result = spawnSync(binary("ffmpeg"), [
      "-hide_banner", "-loglevel", "error", "-y", "-i", source,
      "-vf", `fps=${1 / interval},scale=${targetWidth}:-2`, "-frames:v", String(expectedCount), pattern,
    ], {encoding: "utf8", windowsHide: true, shell: false, timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024});
    if (result.status !== 0) throw new Error(`ffmpeg temporal frame extraction failed: ${String(result.stderr || result.error?.message || "").trim()}`);
    const files = fs.readdirSync(scratch).filter(name => /^frame-\d+\.jpg$/i.test(name)).sort();
    if (files.length < 2) throw new Error(`temporal extraction produced only ${files.length} frame(s)`);
    const frames = files.slice(0, limit).map((name, frameIndex) => {
      const bytes = fs.readFileSync(path.join(scratch, name));
      return {
        frameIndex,
        timestampSec: Math.min(frameIndex * interval, Math.max(0, durationSec - 0.001)),
        frameHash: sha256(bytes),
        mimeType: "image/jpeg",
        base64: bytes.toString("base64"),
        byteLength: bytes.length,
      };
    });
    if (frames.length < 2 || frames.some((frame, index) => index > 0 && frame.timestampSec <= frames[index - 1].timestampSec)) {
      throw new Error("temporal frame timestamps are not strictly increasing");
    }
    return {
      ok: true,
      contract: TEMPORAL_FRAME_PACKET_CONTRACT,
      sourceSha256: sha256(fs.readFileSync(source)),
      durationSec,
      intervalSec: interval,
      frameCount: frames.length,
      frames,
    };
  } catch (error) {
    return {ok: false, errorClass: "temporal-frame-packet-failed", error: String(error?.message || error)};
  } finally {
    if (scratch) {
      try { fs.rmSync(scratch, {recursive: true, force: true}); } catch { /* best effort cleanup */ }
    }
  }
}
