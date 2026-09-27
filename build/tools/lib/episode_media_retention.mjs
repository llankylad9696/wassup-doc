import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const MEDIA_EXTENSIONS = new Set([
  ".3g2", ".3gp", ".aac", ".aif", ".aiff", ".avi", ".avif", ".bmp", ".bin", ".caf", ".exr",
  ".fbx", ".flac", ".gif", ".glb", ".gltf", ".hdr", ".heic", ".heif", ".jpg", ".jpeg",
  ".m4a", ".m4v", ".mkv", ".mov", ".mp3", ".mp4", ".mpeg", ".mpg", ".obj", ".ogg", ".opus",
  ".pdf", ".png", ".stl", ".svg", ".tif", ".tiff", ".usdz", ".wav", ".webm", ".webp",
]);
const rel = value => String(value).replaceAll("\\", "/");

function readJson(root, relative) {
  try { return JSON.parse(fs.readFileSync(path.join(root, relative), "utf8")); }
  catch { return null; }
}

function within(root, relative) {
  const base = path.resolve(root), target = path.resolve(base, relative);
  return target !== base && target.startsWith(`${base}${path.sep}`) ? target : null;
}

function rootDeclarations(root) {
  const config = readJson(root, "build/config/media_library_roots.json");
  return (config?.roots || []).map(row => rel(typeof row === "string" ? row : row?.path || "")).filter(Boolean);
}

function persistedSmallAssets(root) {
  const config = readJson(root, "build/config/disk_budget.json") || {};
  const policy = config.smallAssetPersistence || {};
  const maxFileBytes = Number(policy.maxFileBytes), maxTotalBytes = Number(policy.maxTotalBytes);
  if (!Number.isSafeInteger(maxFileBytes) || !Number.isSafeInteger(maxTotalBytes)) return new Set();
  const files = new Map();
  let total = 0;
  const add = (relative, assetClass, mediaType) => {
    const allowed = policy.allowedClasses?.[assetClass];
    if (!Array.isArray(allowed) || !allowed.includes(mediaType) || typeof relative !== "string") return;
    const target = within(root, relative);
    if (!target) return;
    let stat;
    try { stat = fs.lstatSync(target); } catch { return; }
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maxFileBytes) return;
    const key = target.toLowerCase();
    if (files.has(key) || total + stat.size > maxTotalBytes) return;
    files.set(key, stat.size);
    total += stat.size;
  };
  const index = readJson(root, "build/media_library/index.json");
  for (const entry of index?.entries || []) add(entry?.smallAssetPath, entry?.assetClass, entry?.mediaType);
  for (const manifestRelative of policy.externalManifestPaths || []) {
    if (!within(root, manifestRelative)) continue;
    const manifest = readJson(root, manifestRelative);
    const visit = value => {
      if (!value || typeof value !== "object") return;
      if (Array.isArray(value)) { for (const child of value) visit(child); return; }
      const assetClass = typeof value.assetClass === "string" ? value.assetClass : "";
      for (const [key, child] of Object.entries(value)) {
        if (key === "file" && typeof child === "string" && assetClass) add(child, assetClass, "audio");
        else if (child && typeof child === "object") visit(child);
      }
    };
    visit(manifest);
  }
  return new Set(files.keys());
}

function isOwnedRootPath(relative, declarations) {
  const candidate = rel(relative).toLowerCase();
  return declarations.some(root => {
    const prefix = root.toLowerCase().replace(/\/$/, "");
    return candidate === prefix || candidate.startsWith(`${prefix}/`);
  });
}

function collectMediaReferences(value, out = new Set(), seen = new Set()) {
  if (!value || typeof value !== "object" || seen.has(value)) return out;
  seen.add(value);
  if (Array.isArray(value)) { for (const child of value) collectMediaReferences(child, out, seen); return out; }
  for (const [key, child] of Object.entries(value)) {
    if (typeof child === "string" && /^(?:file|path|localPath|mediaPath|artifactPath|outputFile|localPreview|localStrip|localWaveform|localTurntableContactSheet|previewFile|stripFile)$/i.test(key) && MEDIA_EXTENSIONS.has(path.extname(child).toLowerCase())) out.add(child);
    else if (child && typeof child === "object") collectMediaReferences(child, out, seen);
  }
  return out;
}

function assertEpisode(value) {
  const episode = String(value || "").toUpperCase();
  if (!/^EP\d{3}$/.test(episode)) throw new Error(`invalid episode for media cleanup: ${value}`);
  return episode;
}

function fileRemoval(root, value, episode, declarations, smallAssets, removed) {
  let relative = rel(value);
  if (path.isAbsolute(value)) {
    const base = path.resolve(root), absolute = path.resolve(value);
    if (absolute === base || !absolute.startsWith(`${base}${path.sep}`)) return;
    relative = rel(path.relative(base, absolute));
  }
  const target = within(root, relative);
  if (!target || new RegExp(`^videos/${episode}/${episode}_FINAL\\.(?:mp4|mov|mkv)$`, "i").test(relative) || isOwnedRootPath(relative, declarations) || smallAssets.has(target.toLowerCase()) || !MEDIA_EXTENSIONS.has(path.extname(relative).toLowerCase())) return;
  let cursor = path.resolve(root);
  for (const part of path.relative(path.resolve(root), target).split(path.sep)) {
    cursor = path.join(cursor, part);
    let stat;
    try { stat = fs.lstatSync(cursor); } catch (error) { if (error.code === "ENOENT") return; throw error; }
    if (stat.isSymbolicLink()) return;
  }
  const stat = fs.lstatSync(target);
  if (!stat.isFile()) return;
  fs.rmSync(target, {force: true});
  removed.push({path: relative, bytes: stat.size});
}

function walkMediaFiles(root, relative, episode, declarations, smallAssets, removed) {
  const target = within(root, relative);
  if (!target) return;
  let stat;
  try { stat = fs.lstatSync(target); } catch (error) { if (error.code === "ENOENT") return; throw error; }
  if (stat.isSymbolicLink()) return;
  if (stat.isFile()) { fileRemoval(root, relative, episode, declarations, smallAssets, removed); return; }
  if (!stat.isDirectory()) return;
  for (const entry of fs.readdirSync(target, {withFileTypes: true})) {
    if (entry.isSymbolicLink()) continue;
    const child = `${rel(relative).replace(/\/$/, "")}/${entry.name}`;
    if (entry.isDirectory()) walkMediaFiles(root, child, episode, declarations, smallAssets, removed);
    else if (entry.isFile()) fileRemoval(root, child, episode, declarations, smallAssets, removed);
  }
}

/** Purge episode-owned media bytes; keep JSON/text evidence, declared owned roots, small assets and final MP4. */
export function purgeEpisodeMedia({root = process.cwd(), episode} = {}) {
  const base = path.resolve(root), ep = assertEpisode(episode), removed = [], declarations = rootDeclarations(base), smallAssets = persistedSmallAssets(base);
  const candidateSheet = readJson(base, "assets/history/_review/candidates.json");
  const candidatesCurrent = String(candidateSheet?.episode || "").toUpperCase() === ep;
  const references = new Set();
  const addBound = (relative, requiredEpisode = true) => {
    const doc = readJson(base, relative);
    if (!doc || (requiredEpisode && String(doc.episode || "").toUpperCase() !== ep)) return null;
    for (const value of collectMediaReferences(doc)) references.add(value);
    return doc;
  };
  addBound("assets/history/history_manifest.json");
  addBound("assets/generated/generated_image_manifest.json");
  addBound("assets/audio/music/music_manifest.json");
  const sfxManifest = addBound("assets/audio/sfx/generated_sfx_manifest.json");
  addBound("assets/audio/sfx/ambience_manifest.json");
  addBound("assets/audio/music/_review/candidates.json");
  addBound("assets/audio/sfx/_review/candidates.json");
  addBound("build/render_plan.json");
  const plan = addBound("build/media_plan.json");
  if (plan) for (const item of plan.items || []) {
    for (const field of ["file", "outputFile", "mediaPath"]) if (typeof item?.[field] === "string") references.add(item[field]);
  }
  if (candidatesCurrent) for (const value of collectMediaReferences(candidateSheet)) references.add(value);
  // These are episode working stores, not durable libraries. Their media can be re-fetched from
  // the recipes retained in JSON evidence; purge their bytes at each close/terminal sweep.
  for (const relative of [
    "assets/history", "assets/generated", "assets/audio/music", "assets/audio/sfx", "assets/audio/narration",
    "build/runtime/media-cache", "build/task_cache/generated_images",
  ]) walkMediaFiles(base, relative, ep, declarations, smallAssets, removed);
  const sfxPlan = readJson(base, "build/sfx_generation_plan.json");
  if (String(sfxPlan?.episode || "").toUpperCase() === ep) for (const cue of sfxPlan.cues || []) {
    if (String(cue?.mode || cue?.source || "generated-sfx").toLowerCase().replaceAll("_", "-") !== "generated-sfx") continue;
    const name = String(cue.name || "").replace(/[^a-z0-9_-]+/gi, "_").replace(/^_+|_+$/g, "").slice(0, 100);
    if (name) fileRemoval(base, `assets/audio/sfx/${name}.mp3`, ep, declarations, smallAssets, removed);
  }
  if (sfxManifest) for (const cue of sfxManifest.cues || []) if (cue.file) references.add(cue.file);
  for (const value of references) fileRemoval(base, value, ep, declarations, smallAssets, removed);
  for (const relative of [
    `videos/${ep}`, `videos/${ep}/renders`, `videos/${ep}/chapters`, `videos/${ep}/build`,
    `build/runtime/episode-media/${ep}`, `build/runtime/audio-stems/${ep}`,
  ]) walkMediaFiles(base, relative, ep, declarations, smallAssets, removed);
  walkMediaFiles(base, "build/media_library/small-assets", ep, declarations, smallAssets, removed);
  // Prior releases stored every applied selection as a durable library copy. Those bytes are not
  // allow-listed and are no longer authoritative once the index has a re-fetch recipe.
  walkMediaFiles(base, "build/media_library/media", ep, declarations, smallAssets, removed);
  const unique = new Map(removed.map(row => [row.path, row]));
  const rows = [...unique.values()].sort((a, b) => a.path.localeCompare(b.path));
  const digest = crypto.createHash("sha256").update(rows.map(row => `${row.path}\0${row.bytes}`).join("\n")).digest("hex");
  return {episode: ep, filesRemoved: rows.length, bytesFreed: rows.reduce((sum, row) => sum + row.bytes, 0), removedPathsSha256: digest, removedPaths: rows.map(row => row.path)};
}

/** Terminal/closed-job sweep hook. It acts only on episodes named by terminal job evidence or S30. */
export function purgeTerminalEpisodeMedia({root = process.cwd()} = {}) {
  const base = path.resolve(root), episodes = new Set(), jobsRoot = path.join(base, "production", "jobs");
  if (fs.existsSync(jobsRoot)) for (const entry of fs.readdirSync(jobsRoot, {withFileTypes: true})) {
    if (!entry.isDirectory()) continue;
    const job = readJson(base, `production/jobs/${entry.name}/job.json`), status = String(job?.state?.status || "").toLowerCase();
    if (["completed", "failed-nonretryable", "closed"].includes(status) && /^EP\d{3}$/i.test(job?.episode || "")) episodes.add(String(job.episode).toUpperCase());
  }
  if (fs.existsSync(path.join(base, "production", "completed"))) for (const entry of fs.readdirSync(path.join(base, "production", "completed"), {withFileTypes: true})) {
    if (!entry.isDirectory()) continue;
    const job = readJson(base, `production/completed/${entry.name}/job.json`);
    if (/^EP\d{3}$/i.test(job?.episode || "")) episodes.add(String(job.episode).toUpperCase());
  }
  const close = readJson(base, "build/project_close.json");
  if (close?.status === "complete" && /^EP\d{3}$/i.test(close.episode || "")) episodes.add(String(close.episode).toUpperCase());
  return [...episodes].sort().map(episode => purgeEpisodeMedia({root: base, episode}));
}
