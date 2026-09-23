/** Deterministic, measured archival-film restoration derivative. */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const text = (value) => String(value ?? "").trim();
const hashFile = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const rootPath = (root) => path.resolve(root || process.cwd());
const rel = (root, file) => path.relative(rootPath(root), path.resolve(file)).replaceAll("\\", "/");
export class FilmRestoreError extends Error { constructor(code, message, details = {}) { super(message); this.name = "FilmRestoreError"; this.code = code; this.details = details; } }

function ffmpegDefault(root) { const bundled = process.platform === "win32" ? path.join(rootPath(root), "node_modules", "ffmpeg-static", "ffmpeg.exe") : path.join(rootPath(root), "node_modules", "ffmpeg-static", "ffmpeg"); return process.env.FFMPEG_PATH || (fs.existsSync(bundled) ? bundled : "ffmpeg"); }
function ffprobeDefault(root) { const bundled = process.platform === "win32" ? path.join(rootPath(root), "node_modules", "ffprobe-static", "bin", "win32", "x64", "ffprobe.exe") : path.join(rootPath(root), "node_modules", "ffprobe-static", "bin", process.platform, process.arch, "ffprobe"); return process.env.FFPROBE_PATH || (fs.existsSync(bundled) ? bundled : "ffprobe"); }
function run(command, args, options = {}, runner = spawnSync) { return runner(command, args, { encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 64 * 1024 * 1024, ...options }); }

export function probeFilm({ file, ffprobePath, root = process.cwd(), runner = spawnSync } = {}) {
  const result = run(ffprobePath || ffprobeDefault(root), ["-v", "error", "-show_entries", "format=duration:stream=avg_frame_rate,r_frame_rate,codec_type", "-of", "json", file], {}, runner);
  if (result.status !== 0) throw new FilmRestoreError("FILM_PROBE_FAILED", text(result.stderr).slice(-500) || "ffprobe failed");
  let parsed; try { parsed = JSON.parse(text(result.stdout)); } catch { throw new FilmRestoreError("FILM_PROBE_INVALID", "ffprobe returned invalid JSON"); }
  const stream = (parsed.streams || []).find((row) => row.codec_type === "video"); if (!stream) throw new FilmRestoreError("FILM_VIDEO_STREAM_MISSING", "archival source has no video stream");
  const parseRate = (value) => { const [a, b] = String(value || "").split("/").map(Number); return Number.isFinite(a) && Number.isFinite(b) && b ? a / b : Number(value) || 0; };
  return { durationSec: Number(parsed.format?.duration) || 0, fps: parseRate(stream.avg_frame_rate || stream.r_frame_rate), sourceFps: parseRate(stream.r_frame_rate || stream.avg_frame_rate) };
}

function frameMetrics(buffer, width, height) {
  const frameSize = width * height, frames = Math.floor(buffer.length / frameSize), means = []; let gradient = 0, noise = 0;
  for (let frame = 0; frame < frames; frame += 1) { const offset = frame * frameSize; let sum = 0; for (let i = 0; i < frameSize; i += 1) sum += buffer[offset + i]; means.push(sum / frameSize); for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) { const i = offset + y * width + x, c = buffer[i]; gradient += Math.abs(c - buffer[i - 1]) + Math.abs(c - buffer[i + 1]) + Math.abs(c - buffer[i - width]) + Math.abs(c - buffer[i + width]); noise += Math.abs(4 * c - buffer[i - 1] - buffer[i + 1] - buffer[i - width] - buffer[i + width]); } }
  let flicker = 0; for (let i = 1; i < means.length; i += 1) flicker += Math.abs(means[i] - means[i - 1]); const denominator = Math.max(1, frames * (width - 2) * (height - 2));
  return { frames, gradient: gradient / denominator, noise: noise / denominator, flicker: means.length > 1 ? flicker / (means.length - 1) : 0, meanLuminance: means.length ? means.reduce((a, b) => a + b, 0) / means.length : 0 };
}

export function measureFilmMetrics({ file, ffmpegPath, root = process.cwd(), runner = spawnSync, sampleFps = 3, maxFrames = 24 } = {}) {
  const width = 64, height = 36, result = run(ffmpegPath || ffmpegDefault(root), ["-v", "error", "-i", file, "-vf", `fps=${sampleFps},scale=${width}:${height},format=gray`, "-frames:v", String(maxFrames), "-f", "rawvideo", "-pix_fmt", "gray", "-"], { encoding: "buffer", maxBuffer: width * height * maxFrames + 1024 }, runner);
  if (result.status !== 0 || !result.stdout?.length) throw new FilmRestoreError("FILM_METRICS_FAILED", text(result.stderr).slice(-500) || "could not sample film frames"); return frameMetrics(result.stdout, width, height);
}

export function compareFilmMetrics(before, after, { gradientFloor = 0.82 } = {}) {
  const gradientRatio = after.gradient / Math.max(before.gradient, 0.0001), noiseRatio = after.noise / Math.max(before.noise, 0.0001), flickerRatio = after.flicker / Math.max(before.flicker, 0.0001);
  const score = (metrics) => metrics.gradient - metrics.noise * 0.35 - metrics.flicker * 0.5, scoreBefore = score(before), scoreAfter = score(after);
  const improvedNoiseOrFlicker = after.noise <= before.noise * 0.98 || after.flicker <= before.flicker * 0.98;
  return { improved: improvedNoiseOrFlicker && gradientRatio >= gradientFloor && scoreAfter >= scoreBefore * 0.98, gradientRatio, noiseRatio, flickerRatio, scoreBefore, scoreAfter, before, after };
}

export function restoreFilm({ sourceFile, root = process.cwd(), outputFile, compositionFps = 30, motionModerate = false, optionalSharpen = true, policy = null, ffmpegPath, ffprobePath, runner = spawnSync, measure = measureFilmMetrics, originalRights = null, sourceUrl = null, provider = null } = {}) {
  const startedAt = Date.now();
  const source = path.resolve(sourceFile || ""); if (!fs.existsSync(source)) throw new FilmRestoreError("FILM_SOURCE_MISSING", `source is missing: ${sourceFile}`);
  const config = policy || { filmRestore: {} }, rules = config.filmRestore || {}; if (config.enabled === false || rules.enabled === false) return { status: "disabled", sourceFile: rel(root, source), originalSha256: hashFile(source) };
  const probe = probeFilm({ file: source, ffprobePath, root, runner }), before = measure({ file: source, ffmpegPath, root, runner });
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "w29-film-")), transformFile = path.join(temporaryRoot, "transforms.trf"), intermediate = path.join(temporaryRoot, "restored.mp4");
  try {
    const ffmpeg = ffmpegPath || ffmpegDefault(root), filterParts = []; let vidstab = false; const filtersProbe = run(ffmpeg, ["-hide_banner", "-filters"], {}, runner);
    if (filtersProbe.status === 0 && /libvidstab/i.test(text(filtersProbe.stdout))) { const detect = run(ffmpeg, ["-v", "error", "-i", source, "-vf", `vidstabdetect=shakiness=5:accuracy=15:result=${transformFile.replaceAll("\\", "/")}`, "-f", "null", "-"], {}, runner); vidstab = detect.status === 0 && fs.existsSync(transformFile); }
    filterParts.push(vidstab ? `vidstabtransform=input=${transformFile.replaceAll("\\", "/")}:smoothing=10:optzoom=1` : "deshake=rx=32:ry=32:edge=mirror"); filterParts.push(String(rules.denoise || "hqdn3d=1.5:1.5:6:6")); filterParts.push(String(rules.deflicker || "deflicker=mode=am"));
    if (probe.fps > 0 && probe.fps < Number(rules.minterpolateWhenSourceFpsBelow || 20) && motionModerate) filterParts.push(`minterpolate=fps=${Number(compositionFps)}:mi_mode=mci`); else filterParts.push(`fps=${Number(compositionFps)}`); if (optionalSharpen && rules.sharpen) filterParts.push(String(rules.sharpen));
    const rendered = run(ffmpeg, ["-v", "error", "-i", source, "-vf", filterParts.join(","), "-map", "0:v:0", "-map", "0:a?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-y", intermediate], {}, runner);
    if (rendered.status !== 0 || !fs.existsSync(intermediate)) return { status: "failed", sourceFile: rel(root, source), originalSha256: hashFile(source), runtimeMs: Date.now() - startedAt, reason: text(rendered.stderr).slice(-500) || `ffmpeg exit ${rendered.status}`, chain: filterParts, vidstab };
    const after = measure({ file: intermediate, ffmpegPath, root, runner }), comparison = compareFilmMetrics(before, after, { gradientFloor: Number(rules.qualityGradientFloor || 0.82) }); if (!comparison.improved) return { status: "rejected-not-better", sourceFile: rel(root, source), originalSha256: hashFile(source), runtimeMs: Date.now() - startedAt, metrics: comparison, chain: filterParts, vidstab };
    const destination = path.resolve(outputFile || path.join(rootPath(root), "build/runtime/media-cache/film-restore", `${hashFile(source).slice(0, 24)}.mp4`)); if (!destination.startsWith(`${rootPath(root)}${path.sep}`)) throw new FilmRestoreError("FILM_DERIVATIVE_OUTSIDE_ROOT", "film derivative must stay inside repository root"); fs.mkdirSync(path.dirname(destination), { recursive: true }); fs.copyFileSync(intermediate, destination);
    const originalSha256 = hashFile(source), derivativeSha256 = hashFile(destination), provenance = { schemaVersion: 1, kind: "media-derivative", sourceFile: rel(root, source), derivativeFile: rel(root, destination), originalSha256, derivativeSha256, tool: "FFmpeg archival restoration chain", version: "ffmpeg-static/project-pinned", runtimeMs: Date.now() - startedAt, chain: filterParts, vidstab, frameRate: Number(compositionFps), metrics: comparison, rights: originalRights ? { ...originalRights, carriedFromOriginal: true } : null, sourceUrl, provider, retention: { lifetimeClass: "cache", evictAfter: "render" }, refetchRecipe: { sourceFile: rel(root, source), sourceSha256: originalSha256, sourceUrl, provider } };
    fs.writeFileSync(`${destination}.provenance.json`, `${JSON.stringify(provenance, null, 2)}\n`); return { status: "restored", sourceFile: rel(root, source), renderFile: rel(root, destination), provenance, metrics: comparison };
  } finally { fs.rmSync(temporaryRoot, { recursive: true, force: true }); }
}
