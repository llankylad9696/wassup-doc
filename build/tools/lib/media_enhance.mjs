/** Optional, config-driven media enhancement boundary. */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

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
  fs.writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, "utf8"); fs.renameSync(temporary, file); return rel(root, file);
}

export function enhanceStillSync({
  sourceFile, sourceWidth, sourceHeight, targetWidth, targetHeight, upscaleRatio, mediaKind = "image", generated = false,
  blackAndWhite = false, root = process.cwd(), outputFile, policy = loadMediaEnhancePolicy(root), realEsrganPath,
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
  const modelDirectory = path.join(rootPath(root), "build", "runtime", "tools", "models"), finalWidth = Math.max(1, Math.round(Number(targetWidth) || Number(sourceWidth) * ratio)), finalHeight = Math.max(1, Math.round(Number(targetHeight) || Number(sourceHeight) * ratio));
  const output = safeOutput(root, outputFile, policy.derivatives?.root || "build/runtime/media-cache/media-enhancement");
  const temporaryUpscale = path.join(os.tmpdir(), `w29-esrgan-${process.pid}-${crypto.randomBytes(5).toString("hex")}.png`);
  const tile = Number(rules.tileSize || 128), cpuTile = Number(rules.cpuTileSize || 64), common = ["-i", source, "-o", temporaryUpscale, "-n", String(rules.model || "realesrgan-x4plus"), "-s", "4", "-t", String(tile), "-m", modelDirectory, "-g", String(rules.gpuId ?? 0)];
  let upscaleRun = run(esrgan, common, {}, runner), computeMode = "vulkan";
  if (upscaleRun.status !== 0 || !fs.existsSync(temporaryUpscale)) {
    fs.rmSync(temporaryUpscale, { force: true }); computeMode = "cpu-fallback";
    upscaleRun = run(esrgan, ["-i", source, "-o", temporaryUpscale, "-n", String(rules.model || "realesrgan-x4plus"), "-s", "4", "-t", String(cpuTile), "-m", modelDirectory, "-g", String(rules.cpuGpuId ?? -1)], {}, runner);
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
  return { sourceFile: original, file: derivative.derivativeFile, derivativeOf: original, reviewedOriginal: original, reviewIdentity, provenance: { ...derivative.provenance, rights: originalRights ? { ...originalRights, carriedFromOriginal: true } : derivative.provenance.rights }, disclosureFlags: [...new Set([...(derivative.provenance.disclosureFlags || []), "ai-upscaled"])], retention: derivative.provenance.retention };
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
