/** Optional, config-driven media enhancement boundary. */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {renameWithRetry} from "./files.mjs";

const text = (value) => String(value ?? "").trim();
const sha256File = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const rootPath = (root) => path.resolve(root || process.cwd());
const rel = (root, file) => path.relative(rootPath(root), path.resolve(file)).replaceAll("\\", "/");

export class MediaEnhancementError extends Error {
  constructor(code, message, details = {}) { super(message); this.name = "MediaEnhancementError"; this.code = code; this.details = details; }
}

export function loadMediaEnhancePolicy(root = process.cwd()) {
  const file = path.join(rootPath(root), "build", "config", "media_enhance_policy.json");
  if (!fs.existsSync(file)) throw new MediaEnhancementError("MEDIA_ENHANCE_POLICY_MISSING", `missing ${rel(root, file)}`);
  const policy = JSON.parse(fs.readFileSync(file, "utf8"));
  if (policy.schemaVersion !== 1) throw new MediaEnhancementError("MEDIA_ENHANCE_POLICY_INVALID", "unsupported media enhancement policy schema");
  return policy;
}

function safeOutput(root, file, fallbackDirectory, extension = ".png") {
  const base = rootPath(root);
  const requested = file ? path.resolve(file) : path.join(base, fallbackDirectory, `${crypto.randomBytes(8).toString("hex")}${extension}`);
  if (!requested.startsWith(`${base}${path.sep}`)) throw new MediaEnhancementError("DERIVATIVE_PATH_OUTSIDE_ROOT", "media derivative must stay inside the repository root", { file });
  fs.mkdirSync(path.dirname(requested), { recursive: true });
  return requested;
}

function binary(root, requested, fallback) {
  const candidate = requested || process.env[fallback];
  if (candidate) return candidate;
  const bundled = process.platform === "win32" ? path.join(rootPath(root), "node_modules", "ffmpeg-static", "ffmpeg.exe") : path.join(rootPath(root), "node_modules", "ffmpeg-static", "ffmpeg");
  return fs.existsSync(bundled) ? bundled : "ffmpeg";
}

function sourceIsGenerated(sourceFile, mediaKind = "") { return /(^|[\\/])assets[\\/]generated([\\/]|$)/i.test(sourceFile) || /generated|ai-generated|synthetic/i.test(String(mediaKind)); }
function documentLike(mediaKind = "") { return /document|scan|screenshot|label|newspaper|chart|map|blueprint|transcript/i.test(String(mediaKind)); }
function run(command, args, options = {}, runner = spawnSync) { return runner(command, args, { encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 8 * 1024 * 1024, ...options }); }

function derivativeSidecar(root, output, record) {
  const file = `${output}.provenance.json`, temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, "utf8"); renameWithRetry(temporary, file, {removeSourceOnFailure: true}); return rel(root, file);
}

export function enhanceStillSync({
  sourceFile, sourceWidth, sourceHeight, targetWidth, targetHeight, upscaleRatio, mediaKind = "image", generated = false,
  blackAndWhite = false, root = process.cwd(), outputFile, policy = loadMediaEnhancePolicy(root), realEsrganPath,
  modelDirectory = path.join(rootPath(root), "build", "runtime", "tools", "models"),
  ffmpegPath, runner = spawnSync, originalRights = null, sourceUrl = null, provider = null,
} = {}) {
  const startedAt = Date.now();
  const source = path.resolve(sourceFile || "");
  if (!fs.existsSync(source)) throw new MediaEnhancementError("SOURCE_MISSING", `source is missing: ${sourceFile}`);
  const ratio = Number(upscaleRatio), sourceSha256 = sha256File(source), rules = policy.upscale || {};
  if (policy.enabled !== true || rules.enabled !== true) return { status: "disabled", sourceFile: rel(root, source), sourceSha256 };
  if (!(ratio > Number(rules.minRatioExclusive ?? 1.25))) return { status: "not-needed", sourceFile: rel(root, source), sourceSha256, ratio };
  if (ratio > Number(rules.maxRatioInclusive ?? 4)) return { status: "outside-supported-range", sourceFile: rel(root, source), sourceSha256, ratio, reason: "upscale ratio exceeds 4x" };
  if ((generated || sourceIsGenerated(sourceFile, mediaKind)) && rules.rejectGenerated !== false) return { status: "rejected", sourceFile: rel(root, source), sourceSha256, ratio, reason: "generated images are not upscaled" };
  if (documentLike(mediaKind) && ratio > Number(rules.documentMaxRatioInclusive ?? 2)) return { status: "rejected", sourceFile: rel(root, source), sourceSha256, ratio, reason: "documents and text scans are not upscaled beyond 2x" };
  if (!(Number(sourceWidth) > 0 && Number(sourceHeight) > 0)) throw new MediaEnhancementError("SOURCE_GEOMETRY_MISSING", "source dimensions are required for an exact derivative target");
  const esrgan = realEsrganPath || path.join(rootPath(root), "build", "runtime", "tools", process.platform === "win32" ? "realesrgan-ncnn-vulkan.exe" : "realesrgan-ncnn-vulkan");
  if (!fs.existsSync(esrgan) && !realEsrganPath) return { status: "unavailable", sourceFile: rel(root, source), sourceSha256, ratio, reason: "Real-ESRGAN portable binary is missing" };
  const modelRoot = path.resolve(modelDirectory), finalWidth = Math.max(1, Math.round(Number(targetWidth) || Number(sourceWidth) * ratio)), finalHeight = Math.max(1, Math.round(Number(targetHeight) || Number(sourceHeight) * ratio));
  const output = safeOutput(root, outputFile, policy.derivatives?.root || "build/runtime/media-cache/media-enhancement");
  const temporaryUpscale = path.join(os.tmpdir(), `w29-esrgan-${process.pid}-${crypto.randomBytes(5).toString("hex")}.png`);
  const tile = Number(rules.tileSize || 128), cpuTile = Number(rules.cpuTileSize || 64), common = ["-i", source, "-o", temporaryUpscale, "-n", String(rules.model || "realesrgan-x4plus"), "-s", "4", "-t", String(tile), "-m", modelRoot, "-g", String(rules.gpuId ?? 0)];
  let upscaleRun = run(esrgan, common, {}, runner), computeMode = "vulkan";
  if (upscaleRun.status !== 0 || !fs.existsSync(temporaryUpscale)) {
    fs.rmSync(temporaryUpscale, { force: true }); computeMode = "cpu-fallback";
    upscaleRun = run(esrgan, ["-i", source, "-o", temporaryUpscale, "-n", String(rules.model || "realesrgan-x4plus"), "-s", "4", "-t", String(cpuTile), "-m", modelRoot, "-g", String(rules.cpuGpuId ?? -1)], {}, runner);
  }
  if (upscaleRun.status !== 0 || !fs.existsSync(temporaryUpscale)) { fs.rmSync(temporaryUpscale, { force: true }); return { status: "unavailable", sourceFile: rel(root, source), sourceSha256, ratio, reason: `Real-ESRGAN failed: ${text(upscaleRun.stderr).slice(-500) || `exit ${upscaleRun.status}`}`, computeMode }; }
  const finish = run(binary(root, ffmpegPath, "FFMPEG_PATH"), ["-v", "error", "-i", temporaryUpscale, "-vf", `scale=${finalWidth}:${finalHeight}:flags=lanczos${blackAndWhite ? ",format=gray" : ""}`, "-frames:v", "1", "-y", output], {}, runner);
  fs.rmSync(temporaryUpscale, { force: true });
  if (finish.status !== 0 || !fs.existsSync(output)) return { status: "unavailable", sourceFile: rel(root, source), sourceSha256, ratio, reason: `exact-size finishing pass failed: ${text(finish.stderr).slice(-500) || `exit ${finish.status}`}`, computeMode };
  const derivativeSha256 = sha256File(output), provenance = {
    schemaVersion: 1, kind: "media-derivative", sourceFile: rel(root, source), derivativeFile: rel(root, output), originalSha256: sourceSha256,
    derivativeSha256, tool: "Real-ESRGAN ncnn-vulkan", model: String(rules.model || "realesrgan-x4plus"), version: String(rules.toolVersion || "configured"),
    scale: Number(ratio.toFixed(4)), engineScale: 4, computeMode, disclosureFlags: ["ai-upscaled"],
    preservedColorMode: blackAndWhite ? "black-and-white" : "source",
    rights: originalRights ? { ...originalRights, carriedFromOriginal: true } : null, sourceUrl, provider,
    runtimeMs: Date.now() - startedAt,
    retention: { lifetimeClass: policy.derivatives?.lifetimeClass || "cache", evictAfter: policy.derivatives?.evictAfter || "render" },
    refetchRecipe: { sourceFile: rel(root, source), sourceSha256, sourceUrl, provider, disclosure: "ai-upscaled" },
  };
  const sidecarFile = policy.derivatives?.sidecar === false ? null : derivativeSidecar(root, output, provenance);
  return { status: "enhanced", sourceFile: rel(root, source), sourceSha256, derivativeFile: rel(root, output), derivativeSha256, provenance, sidecarFile, renderFile: rel(root, output) };
}

export const prepareMediaEnhancementForGeometry = enhanceStillSync;

export const WATERMARK_MUST_AVOID = "A persistent third-party watermark, broadcaster/network logo, or source bug; do not mistake authentic scene signage or the subject's own real-world logo for a watermark.";
export function withWatermarkMustAvoid(mustAvoid = []) {
  const existing = Array.isArray(mustAvoid) ? mustAvoid.map(value => String(value || "").trim()).filter(Boolean) : [];
  return [...new Set([...existing, WATERMARK_MUST_AVOID])];
}
export function watermarkReviewStatus({mustAvoid = [], mustAvoidEvidence = []} = {}) {
  if (!Array.isArray(mustAvoid) || !mustAvoid.includes(WATERMARK_MUST_AVOID)) return {status: "not-required", reason: "the selected media plan has no bound watermark review requirement"};
  const evidence = (Array.isArray(mustAvoidEvidence) ? mustAvoidEvidence : []).filter(row => row?.exclusion === WATERMARK_MUST_AVOID);
  if (evidence.length && evidence.every(row => row.verifiedAbsent === true && String(row.evidence || "").trim().length >= 12)) return {status: "pass", evidence: evidence.map(row => String(row.evidence).trim())};
  return {status: "fail", reason: evidence.length ? "the independent reviewer did not verify watermark/logo absence for every selected use" : "the selected visual has no hash-bound independent watermark/logo review"};
}

/**
 * Materialization seam for W24. The caller supplies already-reviewed rows; this function never
 * searches, selects, or replaces a row without retaining its reviewed original identity.
 */
export async function applyConfiguredMediaEnhancements({ root = process.cwd(), mediaRows = [], policy = loadMediaEnhancePolicy(root), reviewLedger = null, stillFocusByFile = {}, renderWidth = 1920, renderHeight = 1080, runner = spawnSync } = {}) {
  if (policy.enabled !== true) return { rows: mediaRows.map((row) => structuredClone(row)), applied: [], skipped: [{ reason: "disabled" }] };
  const rows = [], applied = [], skipped = [];
  for (const sourceRow of Array.isArray(mediaRows) ? mediaRows : []) {
    const row = structuredClone(sourceRow || {}), sourceFile = row.file || row.sourceFile;
    if (!sourceFile) { skipped.push({ allocationId: row.allocationId || null, reason: "source-file-missing" }); rows.push(row); continue; }
    const absolute = path.resolve(rootPath(root), sourceFile);
    if (!fs.existsSync(absolute)) { skipped.push({ allocationId: row.allocationId || null, reason: "source-file-missing", sourceFile }); rows.push(row); continue; }
    const geometry = row.geometry || row.mediaGeometry || {};
    const kind = row.mediaKind || row.assetClass || row.mediaType || "image";
    const originalSha256 = sha256File(absolute);
    if (row.sourceSha256 && String(row.sourceSha256).toLowerCase() !== originalSha256) throw new MediaEnhancementError("REVIEWED_SOURCE_HASH_MISMATCH", `reviewed source hash changed for ${sourceFile}`, { expected: row.sourceSha256, actual: originalSha256 });
    if (reviewLedger && row.reviewedOriginalSha256 && String(row.reviewedOriginalSha256).toLowerCase() !== originalSha256) throw new MediaEnhancementError("REVIEWED_ORIGINAL_HASH_MISMATCH", `review ledger original hash changed for ${sourceFile}`);
    const needsUpscale = Number(geometry.upscaleRatio ?? row.upscaleRatio ?? 1);
    if (policy.upscale?.enabled === true && needsUpscale > Number(policy.upscale.minRatioExclusive ?? 1.25) && needsUpscale <= Number(policy.upscale.maxRatioInclusive ?? 4) && !/video|document|screenshot|label|evidence/i.test(String(kind)) && !sourceIsGenerated(sourceFile, kind)) {
      const scale = Math.max(1, Number(geometry.requiredScale || needsUpscale));
      const result = enhanceStillSync({ sourceFile: absolute, sourceWidth: Number(geometry.width || row.width), sourceHeight: Number(geometry.height || row.height), targetWidth: Math.ceil(Number(geometry.targetWidth || renderWidth) * (Number(geometry.width || row.width) / Number(geometry.targetWidth || renderWidth)) * scale), targetHeight: Math.ceil(Number(geometry.targetHeight || renderHeight) * (Number(geometry.height || row.height) / Number(geometry.targetHeight || renderHeight)) * scale), upscaleRatio: needsUpscale, mediaKind: kind, root, policy, runner, originalRights: row.rights || row.provenance?.rights || null, sourceUrl: row.sourceUrl || row.recordUrl || null, provider: row.provider || row.sourceProvider || null, outputFile: row.derivativeOutputFile });
      if (result.status === "enhanced") {
        row.sourceFile = sourceFile; row.sourceSha256 = originalSha256; row.file = result.derivativeFile; row.derivativeOf = sourceFile; row.derivativeSha256 = result.derivativeSha256; row.provenance = result.provenance; row.disclosureFlags = [...new Set([...(row.disclosureFlags || []), "ai-upscaled"])] ; row.retention = result.provenance.retention; row.reviewedOriginal = { file: sourceFile, sha256: originalSha256, reviewLedger: reviewLedger || null }; applied.push({ allocationId: row.allocationId || null, type: "upscale", sourceFile, derivativeFile: result.derivativeFile });
      } else skipped.push({ allocationId: row.allocationId || null, type: "upscale", status: result.status, reason: result.reason || result.status });
    }
    rows.push(row);
  }
  return { rows, applied, skipped };
}

export function registerDerivative({ original, derivative, originalRights = null, reviewIdentity = null } = {}) {
  if (!derivative?.provenance || derivative.provenance.originalSha256 !== derivative.sourceSha256) throw new MediaEnhancementError("DERIVATIVE_PROVENANCE_INVALID", "derivative registration requires a hash-bound original");
  return { sourceFile: original, file: derivative.derivativeFile, derivativeOf: original, reviewedOriginal: original, reviewIdentity, provenance: { ...derivative.provenance, rights: originalRights ? { ...originalRights, carriedFromOriginal: true } : derivative.provenance.rights }, disclosureFlags: [...new Set(Array.isArray(derivative.provenance.disclosureFlags) ? derivative.provenance.disclosureFlags : ["ai-upscaled"])], retention: derivative.provenance.retention };
}

export async function evictMediaEnhancementDerivatives({ root = process.cwd(), episode = null, dryRun = false, recipeByPath = null } = {}) {
  const { recordDiskBudgetLedger, loadDiskBudgetConfig } = await import("./disk_budget.mjs");
  const base = path.join(rootPath(root), "build", "runtime", "media-cache");
  const roots = ["media-enhancement", "film-restore", "depth"].map((name) => path.join(base, name));
  const candidates = [];
  for (const directory of roots) {
    if (!fs.existsSync(directory)) continue;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isFile() && !entry.name.endsWith(".provenance.json") && !entry.name.endsWith(".json")) candidates.push(file);
      if (entry.isFile() && entry.name.endsWith(".provenance.json")) candidates.push(file);
    }
  }
  const evicted = [], failures = [];
  if (!dryRun) for (const file of candidates) {
    try { const relative = rel(root, file), bytes = fs.statSync(file).size, recordFile = `${file}.provenance.json`; const recipe = typeof recipeByPath === "function" ? recipeByPath(relative) : null; fs.rmSync(file, { force: true }); evicted.push({ path: relative, bytes, lifetime: "cache", retentionState: recipe ? "evicted-with-recipe" : "evicted", ...(recipe ? { refetchRecipe: recipe } : {}) }); if (file.endsWith(".provenance.json") && fs.existsSync(recordFile)) fs.rmSync(recordFile, { force: true }); } catch (error) { failures.push({ path: rel(root, file), error: error.message }); }
  }
  if (!dryRun && (evicted.length || failures.length)) recordDiskBudgetLedger(root, { operation: "media-enhancement-eviction", stage: "render-complete", episode, status: failures.length ? "blocked" : "completed", freedBytes: evicted.reduce((sum, item) => sum + item.bytes, 0), evicted, failures }, loadDiskBudgetConfig(root));
  return { root: rootPath(root), dryRun, candidates, evicted, failures, freedBytes: evicted.reduce((sum, item) => sum + item.bytes, 0), ok: failures.length === 0 };
}

function lumaFrames(frames, width, height) {
  if (!Array.isArray(frames) || !frames.length || !(width > 0 && height > 0)) throw new MediaEnhancementError("RESTORE_FRAMES_INVALID", "restoration detection requires sampled grayscale frames and dimensions");
  const size = width * height;
  return frames.map((frame) => {
    const values = frame instanceof Uint8Array ? frame : Uint8Array.from(frame || []);
    if (values.length !== size) throw new MediaEnhancementError("RESTORE_FRAME_SIZE_INVALID", "sampled grayscale frame does not match declared geometry");
    return values;
  });
}

export function detectLetterboxCrop(frames, width, height, { threshold = 18, maximumCropFraction = 0.22, darkCoverage = 0.94 } = {}) {
  const samples = lumaFrames(frames, width, height);
  const rowMean = y => samples.reduce((sum, frame) => {
    let line = 0;
    for (let x = 0; x < width; x++) line += frame[y * width + x];
    return sum + line / width;
  }, 0) / samples.length;
  const colMean = x => samples.reduce((sum, frame) => {
    let line = 0;
    for (let y = 0; y < height; y++) line += frame[y * width + x];
    return sum + line / height;
  }, 0) / samples.length;
  const darkRows = y => rowMean(y) <= threshold;
  const darkCols = x => colMean(x) <= threshold;
  let top = 0, bottom = height - 1, left = 0, right = width - 1;
  while (top < height * maximumCropFraction && darkRows(top)) top++;
  while (bottom > height * (1 - maximumCropFraction) && darkRows(bottom)) bottom--;
  while (left < width * maximumCropFraction && darkCols(left)) left++;
  while (right > width * (1 - maximumCropFraction) && darkCols(right)) right--;
  const crop = { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
  const cropFraction = 1 - (crop.width * crop.height) / (width * height);
  const changed = top > 0 || bottom < height - 1 || left > 0 || right < width - 1;
  return {
    detected: changed && cropFraction <= maximumCropFraction * 1.6,
    crop: changed ? crop : { x: 0, y: 0, width, height },
    cropFraction: Number(cropFraction.toFixed(4)),
    bars: { top, bottom: height - 1 - bottom, left, right: width - 1 - right },
    threshold,
  };
}

function regionPixels(frame, width, box) {
  const values = [];
  for (let y = box.y; y < box.y + box.height; y++) {
    for (let x = box.x; x < box.x + box.width; x++) values.push(frame[y * width + x]);
  }
  return values;
}

function meanAbsoluteDifference(a, b) {
  if (!a.length) return 0;
  let total = 0;
  for (let index = 0; index < a.length; index++) total += Math.abs(a[index] - b[index]);
  return total / a.length;
}

function edgeDensity(values, width, height, threshold = 20) {
  let edges = 0, pixels = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = y * width + x;
    if (x + 1 < width) { pixels++; if (Math.abs(values[at] - values[at + 1]) > threshold) edges++; }
    if (y + 1 < height) { pixels++; if (Math.abs(values[at] - values[at + width]) > threshold) edges++; }
  }
  return pixels ? edges / pixels : 0;
}

export function detectPersistentOverlays(frames, width, height, { stableDifference = 2.5, minimumEdgeDensity = 0.025 } = {}) {
  const samples = lumaFrames(frames, width, height);
  if (samples.length < 2) return [];
  const regions = [
    { type: "corner-logo", corner: "top-left", x: 0, y: 0, width: Math.ceil(width * 0.22), height: Math.ceil(height * 0.18) },
    { type: "corner-logo", corner: "top-right", x: Math.floor(width * 0.78), y: 0, width: Math.ceil(width * 0.22), height: Math.ceil(height * 0.18) },
    { type: "corner-logo", corner: "bottom-left", x: 0, y: Math.floor(height * 0.82), width: Math.ceil(width * 0.22), height: Math.ceil(height * 0.18) },
    { type: "corner-logo", corner: "bottom-right", x: Math.floor(width * 0.78), y: Math.floor(height * 0.82), width: Math.ceil(width * 0.22), height: Math.ceil(height * 0.18) },
    { type: "news-ticker", corner: "bottom-band", x: 0, y: Math.floor(height * 0.84), width, height: Math.ceil(height * 0.16) },
  ].map(region => ({ ...region, width: Math.min(region.width, width - region.x), height: Math.min(region.height, height - region.y) }));
  const results = [];
  for (const region of regions) {
    const first = regionPixels(samples[0], width, region);
    const temporalDifference = samples.slice(1).reduce((sum, frame) => sum + meanAbsoluteDifference(first, regionPixels(frame, width, region)), 0) / (samples.length - 1);
    const density = edgeDensity(first, region.width, region.height);
    if (temporalDifference <= stableDifference && density >= minimumEdgeDensity) results.push({
      type: region.type, corner: region.corner, x: region.x, y: region.y, width: region.width, height: region.height,
      temporalDifference: Number(temporalDifference.toFixed(3)), edgeDensity: Number(density.toFixed(4)),
    });
  }
  return results;
}

export function chooseOverlayTreatment(overlay, { crop } = {}) {
  if (!overlay || !Number.isFinite(overlay.x) || !Number.isFinite(overlay.y)) throw new MediaEnhancementError("RESTORE_OVERLAY_INVALID", "overlay treatment requires a detected rectangle");
  const cropRemovesOverlay = crop && (
    overlay.x + overlay.width <= crop.x || overlay.y + overlay.height <= crop.y ||
    overlay.x >= crop.x + crop.width || overlay.y >= crop.y + crop.height
  );
  if (cropRemovesOverlay) return { action: "crop", reason: "existing letterbox crop removes the overlay" };
  return { action: "blur", filter: "delogo", reason: "cropping would remove too much archival picture area" };
}

function parseProbeJson(result, label) {
  if (result.status !== 0) throw new MediaEnhancementError("RESTORE_PROBE_FAILED", label + " failed: " + text(result.stderr || result.error?.message));
  try { return JSON.parse(result.stdout); } catch { throw new MediaEnhancementError("RESTORE_PROBE_INVALID", label + " returned invalid JSON"); }
}

export function enhanceArchivalVideo({
  sourceFile, outputFile = null, root = process.cwd(), provider = null, sourceUrl = null, originalRights = null,
  ffmpegPath = null, ffprobePath = null, realEsrganPath = null, runner = spawnSync, sampledFrames = null,
} = {}) {
  const startedAt = Date.now();
  const source = path.resolve(sourceFile || "");
  if (!fs.existsSync(source)) throw new MediaEnhancementError("SOURCE_MISSING", "archival video source is missing: " + sourceFile);
  const ffmpeg = ffmpegPath || binary(root, null, "FFMPEG_PATH");
  const ffprobe = ffprobePath || (process.platform === "win32" ? path.join(rootPath(root), "node_modules", "ffprobe-static", "bin", "win32", process.arch === "ia32" ? "ia32" : "x64", "ffprobe.exe") : "ffprobe");
  const probe = parseProbeJson(run(ffprobe, ["-v", "error", "-show_streams", "-show_format", "-of", "json", source], {}, runner), "ffprobe");
  const video = (probe.streams || []).find(stream => stream.codec_type === "video");
  if (!video) throw new MediaEnhancementError("RESTORE_VIDEO_STREAM_MISSING", "archival source has no video stream");
  const width = Number(video.width), height = Number(video.height), duration = Number(probe.format?.duration || 0);
  const filterParts = [], steps = [];
  const fieldOrder = String(video.field_order || "").toLowerCase();
  if (fieldOrder && !["progressive", "unknown", ""].includes(fieldOrder)) {
    filterParts.push("bwdif=mode=send_frame");
    steps.push({ id: "deinterlace", filter: "bwdif=mode=send_frame", sourceFieldOrder: fieldOrder, status: "applied" });
  } else steps.push({ id: "deinterlace", status: "skipped", reason: "source is progressive or field order is unavailable" });

  const frameBuffers = sampledFrames;
  const frameGeometry = { width: 160, height: 90 };
  if (Array.isArray(frameBuffers) && frameBuffers.length) {
    const crop = detectLetterboxCrop(frameBuffers, frameGeometry.width, frameGeometry.height);
    let appliedCrop = { x: 0, y: 0, width, height, cropFraction: 0 };
    if (crop.detected && crop.crop.width > 2 && crop.crop.height > 2) {
      const scaledCrop = {
        x: Math.max(0, Math.floor(crop.crop.x * width / frameGeometry.width)),
        y: Math.max(0, Math.floor(crop.crop.y * height / frameGeometry.height)),
        width: Math.min(width, Math.floor(crop.crop.width * width / frameGeometry.width)),
        height: Math.min(height, Math.floor(crop.crop.height * height / frameGeometry.height)),
        cropFraction: crop.cropFraction,
      };
      appliedCrop = scaledCrop;
      filterParts.push("crop=" + scaledCrop.width + ":" + scaledCrop.height + ":" + scaledCrop.x + ":" + scaledCrop.y);
      steps.push({ id: "letterbox-crop", status: "applied", detection: crop, scaledCrop });
    } else steps.push({ id: "letterbox-crop", status: "skipped", detection: crop });
    for (const overlay of detectPersistentOverlays(frameBuffers, frameGeometry.width, frameGeometry.height)) {
      const treatment = chooseOverlayTreatment(overlay, { crop: crop.detected ? crop.crop : { x: 0, y: 0, width: frameGeometry.width, height: frameGeometry.height } });
      if (treatment.action === "blur") {
        const x = Math.max(0, Math.round(overlay.x * width / frameGeometry.width) - appliedCrop.x);
        const y = Math.max(0, Math.round(overlay.y * height / frameGeometry.height) - appliedCrop.y);
        const w = Math.max(2, Math.round(overlay.width * width / frameGeometry.width)), h = Math.max(2, Math.round(overlay.height * height / frameGeometry.height));
        filterParts.push("delogo=x=" + x + ":y=" + y + ":w=" + w + ":h=" + h + ":show=0");
      }
      steps.push({ id: "persistent-overlay", status: treatment.action === "blur" ? "blurred" : "crop-requested", detection: overlay, treatment });
    }
  } else steps.push({ id: "overlay-and-letterbox-detection", status: "skipped", reason: "no current sampled frames were supplied" });

  const optionalUpscale = width < 720
    ? (realEsrganPath && fs.existsSync(realEsrganPath)
      ? { status: "available-not-run", binary: realEsrganPath, reason: "video-frame upscale remains an explicit optional adapter" }
      : { status: "unavailable", reason: "Real-ESRGAN adapter is not installed" })
    : { status: "not-needed", sourceWidth: width };
  steps.push({ id: "realesrgan-upscale", ...optionalUpscale });
  if (width < 720 && optionalUpscale.status === "available-not-run") steps.push({ id: "upscale-decision", status: "skipped", reason: "frame-sequence upscaling must be explicitly invoked through the configured Real-ESRGAN adapter" });

  if (!filterParts.length) filterParts.push("null");
  const destination = safeOutput(root, outputFile, "build/runtime/media-cache/film-restore", ".mp4");
  const temporary = destination + "." + crypto.randomBytes(4).toString("hex") + ".tmp.mp4";
  try {
    const result = run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-i", source, "-vf", filterParts.join(","), "-map", "0:v:0", "-map", "0:a?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-y", temporary], {}, runner);
    if (result.status !== 0 || !fs.existsSync(temporary)) throw new MediaEnhancementError("RESTORE_RENDER_FAILED", text(result.stderr || result.error?.message || "ffmpeg failed"));
    renameWithRetry(temporary, destination, {removeSourceOnFailure: true});
  } finally { fs.rmSync(temporary, { force: true }); }
  const originalSha256 = sha256File(source), derivativeSha256 = sha256File(destination);
  const provenance = {
    schemaVersion: 1, kind: "media-derivative", sourceFile: rel(root, source), derivativeFile: rel(root, destination),
    originalSha256, derivativeSha256, provider, sourceUrl, rights: originalRights ? { ...originalRights, carriedFromOriginal: true } : null,
    tool: "FFmpeg archival restoration", toolVersion: "ffmpeg-static/project-pinned", runtimeMs: Date.now() - startedAt,
    source: { width, height, durationSeconds: duration, fieldOrder },
    steps, filters: filterParts, retention: { lifetimeClass: "cache", evictAfter: "render" },
    refetchRecipe: { sourceUrl, provider, sourceSha256: originalSha256 },
  };
  derivativeSidecar(root, destination, provenance);
  return { status: "restored", sourceFile: rel(root, source), renderFile: rel(root, destination), provenance };
}
