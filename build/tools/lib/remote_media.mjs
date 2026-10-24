// W729 (user 2026-10-24: "intelligently handle long oversized media for review and use without downloading some large file
// first"). EP001 P05 deferred 224 NARA scans (21 MB originals declared as their own thumbnail) and NASA SVS films (the MP4 declared
// as its thumbnail) as PROVIDER_CONTENT_TOO_LARGE. A remote video is read with HTTP range requests through ffmpeg: its duration,
// a few review frames, or one bounded clip, never the whole file. Callers own the policy (how many frames, which window).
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
export async function sampleRemoteVideoFrames(url, destinationBase, {frames = 6, maxEdge = 1280, durationMs = null, timeout = 60_000, run = runMediaProcess} = {}) {
  const source = httpsOnly(url), total = durationMs ?? await remoteVideoDurationMs(source, {timeout, run}), out = [];
  fs.mkdirSync(path.dirname(destinationBase), {recursive: true});
  await Promise.all(Array.from({length: frames}, async (_, i) => {
    const at = (total / 1000) * (i + 0.5) / frames, file = `${destinationBase}-${i}.jpg`, part = `${file}.part.jpg`;
    if (fs.existsSync(file) && fs.statSync(file).size > 0) { out[i] = file; return; }
    const result = await run(resolveHyperframesBinaries().ffmpegPath, ["-hide_banner", "-loglevel", "error", ...NET, "-noaccurate_seek", "-ss", at.toFixed(3), "-i", source,
      "-frames:v", "1", "-vf", `scale='min(${maxEdge},iw)':'min(${maxEdge},ih)':force_original_aspect_ratio=decrease`, "-q:v", "3", "-y", part], {timeout});
    if (result.error || result.status !== 0 || !fs.existsSync(part) || fs.statSync(part).size < 1) { fs.rmSync(part, {force: true}); throw failed("remote frame sample", result); }
    fs.renameSync(part, file); out[i] = file;
  }));
  return out;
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

/** One bounded clip of a remote video (stream copy, source audio dropped) read by range requests. */
export async function excerptRemoteVideo(url, destination, {startSec, durationSec, maxBytes, timeout = 120_000, run = runMediaProcess} = {}) {
  if (!(Number(durationSec) > 0) || !(Number(startSec) >= 0)) throw new TypeError("remote excerpt needs a positive window");
  const part = `${destination}.part${path.extname(destination) || ".mp4"}`;
  const result = await run(resolveHyperframesBinaries().ffmpegPath, ["-hide_banner", "-loglevel", "error", ...NET, "-ss", String(startSec), "-t", String(durationSec),
    "-i", httpsOnly(url), "-map", "0:v:0", "-c", "copy", "-an", "-movflags", "+faststart", "-fs", String(maxBytes), "-y", part], {timeout});
  if (result.error || result.status !== 0 || !fs.existsSync(part) || fs.statSync(part).size < 1) { fs.rmSync(part, {force: true}); throw failed("remote excerpt", result); }
  fs.renameSync(part, destination);
  return {bytes: fs.statSync(destination).size, startSec: Number(startSec), durationSec: Number(durationSec)};
}
