// W729 (user 2026-10-24: "intelligently handle long oversized media for review and use without downloading some large file
// first"). EP001 P05 deferred 224 NARA scans (21 MB originals declared as their own thumbnail) and NASA SVS films (the MP4 declared
// as its thumbnail) as PROVIDER_CONTENT_TOO_LARGE. A remote video is read with HTTP range requests through ffmpeg: its duration,
// a few review frames, or one bounded clip, never the whole file. Callers own the policy (how many frames, which window).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {runMediaProcess} from "./media_process.mjs";
import {resolveHyperframesBinaries} from "./hyperframes_binaries.mjs";
import {mediaProbeExecutable} from "./media_probe.mjs";

const httpsOnly = url => { const parsed = new URL(String(url)); if (parsed.protocol !== "https:") throw Object.assign(new Error("remote media must use HTTPS"), {code: "PROVIDER_CONTENT_ERROR"}); return parsed.href; };
const failed = (what, result) => Object.assign(new Error(`${what} failed: ${String(result.error?.code || result.stderr || `exit ${result.status}`).slice(0, 300)}`),
  {code: result.error?.code === "ENOENT" ? "CAPABILITY_UNAVAILABLE" : "TRANSPORT_FAILURE"});
// Reconnect options make a dropped range read resume instead of failing the whole sample.
const NET = ["-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "5", "-rw_timeout", "30000000"];

/** Duration of a remote video in milliseconds (ffprobe reads the container index by range requests). */
export async function remoteVideoDurationMs(url, {timeout = 60_000, run = runMediaProcess} = {}) {
  const result = await run(mediaProbeExecutable(), ["-v", "error", ...NET.slice(0, 2), "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", httpsOnly(url)], {timeout, encoding: "utf8"});
  if (result.error || result.status !== 0) throw failed("remote duration probe", result);
  const seconds = Number(String(result.stdout).trim());
  if (!Number.isFinite(seconds) || seconds <= 0) throw Object.assign(new Error("remote video reports no duration"), {code: "PROVIDER_CONTENT_ERROR"});
  return Math.round(seconds * 1000);
}

/** Evenly spaced review frames (JPEG, longest edge <= maxEdge) from a remote video. Each frame is the keyframe at its seek point
 * (no decode from an earlier keyframe), fetched in parallel: a 68 MB NASA SVS film at 340 KB/s takes ~7 s per frame against 199 s
 * for the whole file (measured 2026-10-24). */
export async function sampleRemoteVideoFrames(url, destinationBase, {frames = 6, maxEdge = 1280, durationMs = null, offsetMs = 0, timeout = 60_000, run = runMediaProcess} = {}) {
  // durationMs is the span sampled (from offsetMs); without it the whole film is sampled.
  const source = httpsOnly(url), total = durationMs ?? await remoteVideoDurationMs(source, {timeout, run}), out = [];
  fs.mkdirSync(path.dirname(destinationBase), {recursive: true});
  await Promise.all(Array.from({length: frames}, async (_, i) => {
    const at = (offsetMs + total * (i + 0.5) / frames) / 1000, file = `${destinationBase}-${i}.jpg`, part = `${file}.part.jpg`;
    if (fs.existsSync(file) && fs.statSync(file).size > 0) { out[i] = file; return; }
    const result = await run(resolveHyperframesBinaries().ffmpegPath, ["-hide_banner", "-loglevel", "error", ...NET, "-noaccurate_seek", "-ss", at.toFixed(3), "-i", source,
      "-frames:v", "1", "-vf", `scale='min(${maxEdge},iw)':'min(${maxEdge},ih)':force_original_aspect_ratio=decrease`, "-q:v", "3", "-y", part], {timeout});
    if (result.error || result.status !== 0 || !fs.existsSync(part) || fs.statSync(part).size < 1) { fs.rmSync(part, {force: true}); throw failed("remote frame sample", result); }
    fs.renameSync(part, file); out[i] = file;
  }));
  return out;
}

/**
 * W730: a remote scene index for locating the shot inside a long film without downloading it. The film is split into equal time
 * segments, one keyframe per segment (its midpoint), in the same {scenes:[{startMs,endMs,imageSha256}], dir} shape the local W510
 * index writes, so the scene-grid judge, bestScenes and selectMoments work unchanged. Cached by URL, duration and segment count.
 */
export async function indexRemoteVideoScenes({root, episode, url, durationMs, segments, startMs = 0, endMs = durationMs, maxEdge = 256, timeout = 60_000, run = runMediaProcess, sample = sampleRemoteVideoFrames} = {}) {
  if (!/^EP\d{3,}$/.test(String(episode || "")) || !(Number(durationMs) > 0) || !Number.isSafeInteger(segments) || segments < 1) throw Object.assign(new Error("remote scene index needs episode, duration and segments"), {code: "MISSING_FIELD"});
  const source = httpsOnly(url), key = crypto.createHash("sha256").update(JSON.stringify({v: 2, source, durationMs, startMs, endMs, segments, maxEdge})).digest("hex");
  const dir = path.resolve(root, "videos", episode, "_work", "cas", "remote-moments", key), indexFile = path.join(dir, "index.json");
  try { const cached = JSON.parse(fs.readFileSync(indexFile, "utf8")); if (cached.key === key && cached.scenes.every((scene, i) => fs.existsSync(path.join(dir, `${String(i).padStart(4, "0")}.jpg`)))) return {...cached, dir, reused: true}; } catch { /* absent: build */ }
  fs.mkdirSync(dir, {recursive: true});
  const span = endMs - startMs;
  if (!(span > 0) || startMs < 0 || endMs > durationMs) throw Object.assign(new Error("remote scene index range is outside the film"), {code: "MISSING_FIELD"});
  const files = await sample(source, path.join(dir, "frame"), {frames: segments, maxEdge, durationMs: span, offsetMs: startMs, timeout, run});
  const scenes = files.map((file, i) => {
    const target = path.join(dir, `${String(i).padStart(4, "0")}.jpg`); fs.renameSync(file, target);
    return {startMs: Math.round(startMs + span * i / segments), endMs: Math.round(startMs + span * (i + 1) / segments), imageSha256: crypto.createHash("sha256").update(fs.readFileSync(target)).digest("hex")};
  });
  const row = {schemaVersion: 1, key, source, durationMs, scenes};
  fs.writeFileSync(indexFile, `${JSON.stringify(row)}\n`);
  return {...row, dir, reused: false};
}

/** A downscaled rendition (JPEG, longest edge <= maxEdge) of a remote image streamed through ffmpeg: no original on disk or in memory. */
export async function renditionRemoteImage(url, destination, {maxEdge = 3840, timeout = 300_000, run = runMediaProcess} = {}) {
  const part = `${destination}.part.jpg`;
  const result = await run(resolveHyperframesBinaries().ffmpegPath, ["-hide_banner", "-loglevel", "error", ...NET, "-i", httpsOnly(url), "-frames:v", "1",
    "-vf", `scale='min(${maxEdge},iw)':'min(${maxEdge},ih)':force_original_aspect_ratio=decrease`, "-q:v", "2", "-y", part], {timeout});
  if (result.error || result.status !== 0 || !fs.existsSync(part) || fs.statSync(part).size < 1) { fs.rmSync(part, {force: true}); throw failed("remote image rendition", result); }
  fs.renameSync(part, destination);
  return {bytes: fs.statSync(destination).size, maxEdge};
}

/** One bounded clip of a remote video read by range requests, source audio dropped. W730: re-encoded (not stream copy) so it starts
 * exactly at startSec; a copy cut snaps to the previous keyframe and would shift every moment recorded in clip time. */
export async function excerptRemoteVideo(url, destination, {startSec, durationSec, maxBytes, timeout = 120_000, run = runMediaProcess} = {}) {
  if (!(Number(durationSec) > 0) || !(Number(startSec) >= 0)) throw new TypeError("remote excerpt needs a positive window");
  const part = `${destination}.part${path.extname(destination) || ".mp4"}`;
  const result = await run(resolveHyperframesBinaries().ffmpegPath, ["-hide_banner", "-loglevel", "error", ...NET, "-ss", String(startSec), "-t", String(durationSec),
    "-i", httpsOnly(url), "-map", "0:v:0", "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-fs", String(maxBytes), "-y", part], {timeout});
  if (result.error || result.status !== 0 || !fs.existsSync(part) || fs.statSync(part).size < 1) { fs.rmSync(part, {force: true}); throw failed("remote excerpt", result); }
  fs.renameSync(part, destination);
  return {bytes: fs.statSync(destination).size, startSec: Number(startSec), durationSec: Number(durationSec)};
}
