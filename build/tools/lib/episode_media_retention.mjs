import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {clearAuthorization, requireClearAuthorization} from "./episode_clear_gate.mjs";
import {readJson as readStreamJson} from "./files.mjs";
import {FINAL_WATCHTHROUGH_DIRECTORY, FINAL_WATCHTHROUGH_PASS, atomicJson, finalWatchthroughSheetPath, validateFinalWatchthroughBundle, safeProjectFile, sha256File} from "./final_watchthrough.mjs";

const MEDIA_EXTENSIONS = new Set([
  ".3g2", ".3gp", ".aac", ".aif", ".aiff", ".avi", ".avif", ".bmp", ".bin", ".caf", ".exr",
  ".fbx", ".flac", ".gif", ".glb", ".gltf", ".hdr", ".heic", ".heif", ".jpg", ".jpeg",
  ".m4a", ".m4v", ".mkv", ".mov", ".mp3", ".mp4", ".mpeg", ".mpg", ".obj", ".ogg", ".opus",
  ".pdf", ".png", ".stl", ".svg", ".tif", ".tiff", ".usdz", ".wav", ".webm", ".webp",
]);
const rel = value => String(value).replaceAll("\\", "/");
// W583: a Windows lock (player, AV, indexer) on one purge target is retried with short backoff (5 tries, ~4.5 s); a lock
// that outlasts it leaves that file for a resumed purge while siblings are still removed, then the purge fails as a
// retryable TRANSPORT_FAILURE instead of a raw EBUSY/EPERM (unknown code -> SCHEMA_MISMATCH BLOCKED non-retryable).
const LOCKED = new Set(["EBUSY", "EPERM", "EACCES"]);
export const PURGE_LOCK_RETRY = Object.freeze({attempts: 5, baseDelayMs: 300});
function removeLocked(file, {directory = false, attempts = PURGE_LOCK_RETRY.attempts, baseDelayMs = PURGE_LOCK_RETRY.baseDelayMs} = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try { if (directory) fs.rmdirSync(file); else fs.rmSync(file, {force: false}); return true; }
    catch (error) {
      if (error?.code === "ENOENT") return true;
      if (!LOCKED.has(error?.code)) throw error;
      if (attempt >= attempts) return false;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, baseDelayMs * 2 ** (attempt - 1));
    }
  }
}
const lockedFailure = (label, paths, retry) => Object.assign(new Error(`${label} stayed locked after ${retry.attempts} tries: ${paths.join(", ")}`), {code: "TRANSPORT_FAILURE", retryable: true, lockedPaths: paths});

function readJson(root, relative) {
  try { return readStreamJson(path.join(root, relative)); }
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
  requireClearAuthorization({root, episode: assertEpisode(episode)});
  const base = path.resolve(root), ep = assertEpisode(episode), removed = [], declarations = rootDeclarations(base), smallAssets = persistedSmallAssets(base);
  const thumbnailPackage=readJson(base,`videos/${ep}/thumbnails/package.json`);
  if(thumbnailPackage){
    if(thumbnailPackage.episode!==ep||!Array.isArray(thumbnailPackage.thumbnails))throw new Error("confirmed clear refuses malformed final thumbnail metadata");
    for(const row of thumbnailPackage.thumbnails){const file=within(base,row.path);if(!file)throw new Error("confirmed clear refuses unsafe final thumbnail path");smallAssets.add(file.toLowerCase());}
  }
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
  // Only identity-bound stores may be swept. Global media roots can contain another episode's
  // unconfirmed bytes, so their exact paths must come from current episode evidence below.
  for (const relative of [
    `build/runtime/episode-media/${ep}`, `build/runtime/audio-stems/${ep}`,
    `build/runtime/media-cache/${ep}`,
  ]) walkMediaFiles(base, relative, ep, declarations, smallAssets, removed);
  const episodeNamedRoots=["assets/history","assets/generated","assets/audio/music","assets/audio/sfx","assets/audio/narration","build/runtime/media-cache","build/task_cache/generated_images"];
  const walkNamed=relative=>{
    const target=within(base,relative);if(!target||!fs.existsSync(target))return;
    const stat=fs.lstatSync(target);if(stat.isSymbolicLink())return;
    if(stat.isDirectory()){for(const entry of fs.readdirSync(target))walkNamed(`${relative}/${entry}`);return;}
    if(stat.isFile()&&relative.toUpperCase().includes(ep))fileRemoval(base,relative,ep,declarations,smallAssets,removed);
  };
  for(const relative of episodeNamedRoots)walkNamed(relative);
  const sfxPlan = readJson(base, "build/sfx_generation_plan.json");
  if (String(sfxPlan?.episode || "").toUpperCase() === ep) for (const cue of sfxPlan.cues || []) {
    if (String(cue?.mode || cue?.source || "generated-sfx").toLowerCase().replaceAll("_", "-") !== "generated-sfx") continue;
    const name = String(cue.name || "").replace(/[^a-z0-9_-]+/gi, "_").replace(/^_+|_+$/g, "").slice(0, 100);
    if (name) fileRemoval(base, `assets/audio/sfx/${name}.mp3`, ep, declarations, smallAssets, removed);
  }
  if (sfxManifest) for (const cue of sfxManifest.cues || []) if (cue.file) references.add(cue.file);
  for (const value of references) fileRemoval(base, value, ep, declarations, smallAssets, removed);
  walkMediaFiles(base, `videos/${ep}`, ep, declarations, smallAssets, removed);
  const unique = new Map(removed.map(row => [row.path, row]));
  const rows = [...unique.values()].sort((a, b) => a.path.localeCompare(b.path));
  const digest = crypto.createHash("sha256").update(rows.map(row => `${row.path}\0${row.bytes}`).join("\n")).digest("hex");
  return {episode: ep, filesRemoved: rows.length, bytesFreed: rows.reduce((sum, row) => sum + row.bytes, 0), removedPathsSha256: digest, removedPaths: rows.map(row => row.path)};
}

/** Terminal/closed-job sweep hook. It acts only on episodes named by terminal job evidence or S30. */
export const ABANDONED_FAILED_JOB_MS = 7 * 24 * 60 * 60 * 1000;
export function purgeTerminalEpisodeMedia({root = process.cwd()} = {}) {
  const base = path.resolve(root), episodes = new Set(), jobsRoot = path.join(base, "production", "jobs");
  if (fs.existsSync(jobsRoot)) for (const entry of fs.readdirSync(jobsRoot, {withFileTypes: true})) {
    if (!entry.isDirectory()) continue;
    const job = readJson(base, `production/jobs/${entry.name}/job.json`), status = String(job?.state?.status || "").toLowerCase();
    // failed-nonretryable is routinely reopened when a fix is adopted; purging it deleted Video 1's 619 S14 review
    // artifacts on every ship/watcher sweep while it was parked (2026-09-29). Only an abandoned one (no update for
    // ABANDONED_FAILED_JOB_MS) is terminal.
    const updatedMs = Date.parse(job?.state?.updatedAt || job?.state?.failure?.recordedAt || "");
    const abandoned = status === "failed-nonretryable" && Number.isFinite(updatedMs) && Date.now() - updatedMs > ABANDONED_FAILED_JOB_MS;
    if ((["completed", "closed"].includes(status) || abandoned) && /^EP\d{3}$/i.test(job?.episode || "")) episodes.add(String(job.episode).toUpperCase());
  }
  if (fs.existsSync(path.join(base, "production", "completed"))) for (const entry of fs.readdirSync(path.join(base, "production", "completed"), {withFileTypes: true})) {
    if (!entry.isDirectory()) continue;
    const job = readJson(base, `production/completed/${entry.name}/job.json`);
    if (/^EP\d{3}$/i.test(job?.episode || "")) episodes.add(String(job.episode).toUpperCase());
  }
  const close = readJson(base, "build/project_close.json");
  if (close?.status === "complete" && /^EP\d{3}$/i.test(close.episode || "")) episodes.add(String(close.episode).toUpperCase());
  return [...episodes].sort().map(episode => {
    const gate = clearAuthorization({root: base, episode});
    return gate.authorized ? purgeEpisodeMedia({root: base, episode}) : {episode, status: "NOT_AUTHORIZED", reason: gate.reason, filesRemoved: 0, bytesFreed: 0};
  });
}


export function episodeMediaPurgeReceiptPath(episode) {
  return `build/runtime/episode-media-retention/${String(episode || "").toUpperCase()}.json`;
}

export function readEpisodeMediaPurgeReceipt({root = process.cwd(), episode} = {}) {
  const relative = episodeMediaPurgeReceiptPath(episode), file = safeProjectFile(root, relative, "episode-media purge receipt");
  if (!fs.existsSync(file)) return null;
  if (!fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink()) throw new Error("episode-media purge receipt is not a regular project file");
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function expectedPurgeArtifacts({root, episode, completion} = {}) {
  const ep = String(episode || "").toUpperCase(), uploadRelative = `videos/${ep}/${ep}_UPLOAD_1440P.mp4`, upload = completion?.uploadMaster;
  if (upload?.path !== uploadRelative || !/^[a-f0-9]{64}$/i.test(String(upload?.sha256 || ""))) throw new Error("S30 completion does not name the exact transient 1440p upload master");
  const watchBinding = completion?.finalWatchthrough?.reviewSheet, expectedSheet = finalWatchthroughSheetPath(ep);
  if (watchBinding?.path !== expectedSheet || !/^[a-f0-9]{64}$/i.test(String(watchBinding?.sha256 || ""))) throw new Error("S30 completion does not bind the current final-watch-through sheet");
  const sheetFile = safeProjectFile(root, expectedSheet, "final watch-through sheet");
  if (!fs.existsSync(sheetFile) || sha256File(sheetFile) !== watchBinding.sha256) throw new Error("final watch-through sheet changed after S29 completion");
  const sheet = JSON.parse(fs.readFileSync(sheetFile, "utf8"));
  if (sheet.episode !== ep || !Array.isArray(sheet.samples) || !sheet.samples.length) throw new Error("final watch-through sheet is not current for the S30 episode");
  const samples = sheet.samples.flatMap(sample => [...(sample.frames || []).map(frame => ({path: frame.path, sha256: frame.sha256})), ...(sample.audio?.path ? [{path: sample.audio.path, sha256: sample.audio.sha256}] : [])]);
  if (!samples.length || samples.some(item => typeof item.path !== "string" || !item.path.startsWith(`videos/${ep}/${FINAL_WATCHTHROUGH_DIRECTORY}/`) ||
      !/\.(?:png|jpe?g|wav)$/i.test(item.path) || !/^[a-f0-9]{64}$/i.test(String(item.sha256 || "")))) throw new Error("final watch-through sheet names invalid transient sampled media");
  const artifacts = [{path: uploadRelative, sha256: upload.sha256}, ...samples];
  if (new Set(artifacts.map(row => row.path)).size !== artifacts.length) throw new Error("S30 transient-media purge list contains duplicate paths");
  return {artifacts, sheet, sheetFile, sampleDirectory: `videos/${ep}/${FINAL_WATCHTHROUGH_DIRECTORY}`};
}

function inspectPurgeReceipt({root, episode, completion, receipt, deliveryCompleteSha256} = {}) {
  const ep = String(episode || "").toUpperCase(), status = receipt?.status;
  if (!/^EP\d{3}$/.test(ep) || completion?.episode !== ep || completion?.status !== "production-delivery-complete" ||
      receipt?.schemaVersion !== 1 || receipt.episode !== ep || !["PURGING", "PURGED"].includes(status) ||
      receipt.deliveryCompleteSha256 !== deliveryCompleteSha256) throw new Error("S30 purge receipt is not bound to the current delivery completion");
  const expected = expectedPurgeArtifacts({root, episode: ep, completion}), actual = Array.isArray(receipt.artifacts) ? receipt.artifacts : [];
  const normalized = rows => rows.map(row => `${row.path}\0${row.sha256}`).sort();
  if (JSON.stringify(normalized(actual)) !== JSON.stringify(normalized(expected.artifacts))) throw new Error("S30 purge receipt does not exactly match the completion-bound upload master and sampled frames");
  const expectedByName = new Map(expected.artifacts.filter(row => row.path.startsWith(`${expected.sampleDirectory}/`)).map(row => [path.basename(row.path), row]));
  const sampleDirectory = safeProjectFile(root, expected.sampleDirectory, "final watch-through transient folder");
  if (fs.existsSync(sampleDirectory)) {
    const stat = fs.lstatSync(sampleDirectory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("S30 final watch-through folder is not a regular directory");
    const discovered = fs.readdirSync(sampleDirectory, {withFileTypes: true});
    if (discovered.some(entry => !entry.isFile() || entry.isSymbolicLink() || !expectedByName.has(entry.name))) throw new Error("S30 final watch-through folder contains unexpected or non-file media");
    if (status === "PURGED" && discovered.length) throw new Error("S30 purge receipt claims completion while transient frames remain");
  } else if (status === "PURGING" && !fs.existsSync(path.dirname(sampleDirectory))) {
    // A recursive external removal is never used; only accept a missing parent after a durable receipt.
  }
  for (const row of expected.artifacts) {
    const file = safeProjectFile(root, row.path, "transient episode media");
    if (!fs.existsSync(file)) {
      if (status === "PURGED") continue;
      continue; // PURGING records the exact pre-delete hashes and can resume a partial unlink.
    }
    if (status === "PURGED") throw new Error(`S30 purge receipt claims completion while transient media remains: ${row.path}`);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || sha256File(file) !== row.sha256) throw new Error(`S30 transient episode media changed after purge intent: ${row.path}`);
  }
  if (status === "PURGED" && fs.existsSync(sampleDirectory)) throw new Error("S30 purge receipt claims completion while the sampled-frame folder remains");
  return {...receipt, expectedArtifacts: expected.artifacts, sampleDirectory: expected.sampleDirectory,
    purgedFrameHashes: Object.fromEntries(expected.artifacts.filter(row => row.path.startsWith(`${expected.sampleDirectory}/`)).map(row => [row.path, row.sha256]))};
}

export function validateEpisodeMediaPurgeReceipt({root = process.cwd(), episode, completion, receipt, deliveryCompleteSha256} = {}) {
  return inspectPurgeReceipt({root, episode, completion, receipt, deliveryCompleteSha256});
}

export function purgeTransientEpisodeMedia({root = process.cwd(), episode, completion, lockRetry = PURGE_LOCK_RETRY} = {}) {
  const ep = String(episode || "").toUpperCase(), completionRelative = "build/delivery_complete.json";
  requireClearAuthorization({root, episode: ep});
  if (!/^EP\d{3}$/.test(ep) || completion?.episode !== ep || completion?.status !== "production-delivery-complete") throw new Error("transient episode media purge requires a current delivery completion");
  const completionFile = safeProjectFile(root, completionRelative, "delivery completion");
  if (!fs.existsSync(completionFile) || JSON.parse(fs.readFileSync(completionFile, "utf8")).episode !== ep) throw new Error("S30 requires the persisted current S29 delivery completion");
  const deliveryCompleteSha256 = sha256File(completionFile), receiptRelative = episodeMediaPurgeReceiptPath(ep), receiptFile = safeProjectFile(root, receiptRelative, "episode-media purge receipt");
  let receipt = readEpisodeMediaPurgeReceipt({root, episode: ep});
  if (receipt) {
    receipt = inspectPurgeReceipt({root, episode: ep, completion, receipt, deliveryCompleteSha256});
    if (receipt.status === "PURGED") return receipt;
  } else {
    const {artifacts, sampleDirectory} = expectedPurgeArtifacts({root, episode: ep, completion}), uploadRelative = `videos/${ep}/${ep}_UPLOAD_1440P.mp4`;
    const mediaPassFile = safeProjectFile(root, "build/final_media_pass.json", "final media pass");
    if (!fs.existsSync(mediaPassFile)) throw new Error("S30 cannot purge an upload master without its retained final-media evidence");
    const mediaPass = JSON.parse(fs.readFileSync(mediaPassFile, "utf8"));
    if (mediaPass.uploadMaster?.path !== uploadRelative || mediaPass.uploadMaster?.sha256 !== completion.uploadMaster.sha256) throw new Error("1440p upload master no longer matches the S29 final-media evidence");
    const watchthrough = validateFinalWatchthroughBundle({root, episode: ep, finalSha256: completion.final?.sha256});
    if (watchthrough.sheetRelative !== completion.finalWatchthrough.reviewSheet.path || watchthrough.sheetSha256 !== completion.finalWatchthrough.reviewSheet.sha256) throw new Error("final watch-through sheet is not the S29-bound review sheet");
    for (const row of artifacts) {
      const file = safeProjectFile(root, row.path, "transient episode media");
      if (!fs.existsSync(file) || !fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink() || sha256File(file) !== row.sha256) throw new Error(`S30 transient episode media changed before purge: ${row.path}`);
    }
    const sampleDirectoryFile = safeProjectFile(root, sampleDirectory, "final watch-through transient folder");
    if (!fs.existsSync(sampleDirectoryFile) || !fs.lstatSync(sampleDirectoryFile).isDirectory() || fs.lstatSync(sampleDirectoryFile).isSymbolicLink()) throw new Error("final watch-through transient folder is missing before S30 purge");
    const expectedNames = new Set(artifacts.filter(row => row.path.startsWith(`${sampleDirectory}/`)).map(row => path.basename(row.path)));
    const discovered = fs.readdirSync(sampleDirectoryFile, {withFileTypes: true});
    if (discovered.length !== expectedNames.size || discovered.some(entry => !entry.isFile() || entry.isSymbolicLink() || !expectedNames.has(entry.name))) throw new Error("S30 final watch-through folder contains missing or unexpected media");
    receipt = {schemaVersion: 1, episode: ep, status: "PURGING", deliveryCompleteSha256,
      artifacts: artifacts.map(row => ({...row, bytes: fs.statSync(safeProjectFile(root, row.path)).size})),
      sampleDirectory, intentRecordedAt: new Date().toISOString()};
    atomicJson(root, receiptRelative, receipt);
  }
  receipt = inspectPurgeReceipt({root, episode: ep, completion, receipt, deliveryCompleteSha256});
  if (receipt.status === "PURGED") return receipt;
  const locked = [];
  for (const row of receipt.expectedArtifacts) {
    const file = safeProjectFile(root, row.path, "transient episode media");
    if (!fs.existsSync(file)) continue;
    if (!fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink() || sha256File(file) !== row.sha256) throw new Error(`S30 transient episode media changed before resumed purge: ${row.path}`);
    if (!removeLocked(file, lockRetry)) { locked.push(row.path); continue; } // W583
    if (fs.existsSync(file)) throw new Error(`S30 could not purge transient episode media: ${row.path}`);
  }
  if (locked.length) throw lockedFailure("S30 transient episode media", locked, lockRetry);
  const sampleDirectory = safeProjectFile(root, receipt.sampleDirectory, "final watch-through transient folder");
  if (fs.existsSync(sampleDirectory)) {
    if (!fs.lstatSync(sampleDirectory).isDirectory() || fs.lstatSync(sampleDirectory).isSymbolicLink() || fs.readdirSync(sampleDirectory).length) throw new Error("S30 sampled-frame directory changed during purge");
    if (!removeLocked(sampleDirectory, {...lockRetry, directory: true})) throw lockedFailure("S30 sampled-frame directory", [receipt.sampleDirectory], lockRetry);
  }
  receipt = {...receipt, status: "PURGED", purgedAt: new Date().toISOString()};
  delete receipt.expectedArtifacts; delete receipt.purgedFrameHashes;
  atomicJson(root, receiptRelative, receipt);
  return inspectPurgeReceipt({root, episode: ep, completion, receipt, deliveryCompleteSha256});
}

/** Resume-safe P13 purge for explicit run-owned media paths under M or chapter work. */
export function purgeP13RunMedia({root = process.cwd(), episode, runId, paths = [], pauseAfterDeletes = null, receiptPath:receiptOverride = null, lockRetry = PURGE_LOCK_RETRY} = {}) {
  const ep=assertEpisode(episode);
  if(typeof runId!=="string"||!/^[-a-zA-Z0-9_.]+$/.test(runId)||!Array.isArray(paths)||!paths.length)throw new TypeError("P13 purge requires a runId and explicit non-empty media path list");
  const base=path.resolve(root),workPrefix=`videos/${ep}/_work/${runId}/`,casPrefix=`videos/${ep}/_work/cas/`,chapterPrefix=`videos/${ep}/chapters/`,runPrefix=`build/runtime/pipeline/${ep}/runs/${runId}/`,receiptPath=receiptOverride||`build/runtime/pipeline/${ep}/runs/${runId}/finalization/purge.json`;
  for(const value of paths){
    const relative=rel(value),isCasMetadata=relative.startsWith(casPrefix)&&/^(?:sources|moments|remote-moments)\//.test(relative.slice(casPrefix.length));
    if(typeof value!=="string"||(!relative.startsWith(workPrefix)&&!relative.startsWith(casPrefix)&&!relative.startsWith(chapterPrefix)&&!relative.startsWith(runPrefix))||relative.split("/").some(part=>!part||part==="."||part==="..")||/\.(?:json|md|txt|srt|vtt)$/i.test(relative)&&!isCasMetadata||relative===`videos/${ep}/${ep}_FINAL.mp4`)
      throw new Error(`P13 purge path is outside the run-owned media scope: ${relative}`);
  }
  const casRoot=path.join(base,"videos",ep,"_work","cas");
  for(const value of paths){
    const relative=rel(value),file=safeProjectFile(base,relative,"P13 transient media");
    assertNoReparsePath(base,file,"P13 transient media");
  }
  assertNoReparseTree(base,casRoot,"P13 episode CAS");
  requireClearAuthorization({root: base, episode: ep});
  const receiptFile=safeProjectFile(base,receiptPath,"P13 purge receipt"),prior=fs.existsSync(receiptFile)?JSON.parse(fs.readFileSync(receiptFile,"utf8")):null;
  if(prior&&(!Array.isArray(prior.artifacts)||prior.schemaVersion!==1||prior.episode!==ep||prior.runId!==runId))throw Object.assign(new Error("P13 purge checkpoint identity is stale"),{code:"STALE_CHECKPOINT"});
  const skipRefs=new Set([normalizePath(receiptPath),normalizePath(`build/runtime/pipeline/${ep}/runs/${runId}/finalization/run_media_purge.json`)]);
  const casCandidates=casGarbageCandidates(base,ep),casCandidatePaths=new Set(casCandidates.map(row=>normalizePath(row.relative))),referenced=referencedCasPaths(base,ep,casCandidates,skipRefs);
  const candidatePaths=new Set(paths);
  for(const row of casCandidates)if(!referenced.has(normalizePath(row.relative)))candidatePaths.add(row.relative);
  for(const row of prior?.artifacts||[]){
    if(row.path.startsWith(casPrefix)&&referenced.has(normalizePath(row.path)))throw Object.assign(new Error("P13 CAS references changed after purge intent"),{code:"STALE_CHECKPOINT"});
    if(row.path.startsWith(casPrefix))candidatePaths.add(row.path);
  }
  const scopes=[`videos/${ep}/_work`,`videos/${ep}/chapters`,`build/runtime/pipeline/${ep}/runs/${runId}`],tracked=new Set(scopes.flatMap(scope=>[...trackedFiles(base,scope)]));
  const rows=[...candidatePaths].map(value=>{
    const relative=rel(value),isCas=relative.startsWith(casPrefix),isCasMetadata=isCas&&casCandidatePaths.has(normalizePath(relative));
    if(typeof value!=="string"||(!relative.startsWith(workPrefix)&&!isCas&&!relative.startsWith(chapterPrefix)&&!relative.startsWith(runPrefix))||relative.split("/").some(part=>!part||part==="."||part==="..")||/\.(?:json|md|txt|srt|vtt)$/i.test(relative)&&!isCasMetadata||relative===`videos/${ep}/${ep}_FINAL.mp4`)
      throw new Error(`P13 purge path is outside the run-owned media scope: ${relative}`);
    if(isCas&&referenced.has(normalizePath(relative)))return null;
    if(tracked.has(normalizePath(relative)))throw new Error(`P13 refuses to remove a tracked project file: ${relative}`);
    const file=safeProjectFile(base,relative,"P13 transient media");
    if(!fs.existsSync(file)){
      const saved=prior?.artifacts?.find(row=>row.path===relative);
      if(!saved)throw new Error(`P13 transient media is missing without a resumable purge record: ${relative}`);
      return {path:relative,sha256:saved.sha256,bytes:saved.bytes};
    }
    assertRealInside(base,file,"P13 transient media");
    if(!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink())throw new Error(`P13 transient media is unsafe: ${relative}`);
    return {path:relative,sha256:sha256File(file),bytes:fs.statSync(file).size};
  }).filter(Boolean).sort((a,b)=>a.path.localeCompare(b.path));
  if(new Set(rows.map(row=>row.path)).size!==rows.length)throw new Error("P13 purge paths contain duplicates");
  const same=(a,b)=>JSON.stringify(a.map(row=>[row.path,row.sha256,row.bytes]).sort())===JSON.stringify(b.map(row=>[row.path,row.sha256,row.bytes]).sort());
  let receipt=prior;
  if(receipt){if(receipt.schemaVersion!==1||receipt.episode!==ep||receipt.runId!==runId||!same(receipt.artifacts||[],rows))throw Object.assign(new Error("P13 purge checkpoint is stale for the current run and path set"),{code:"STALE_CHECKPOINT"});}
  else {receipt={schemaVersion:1,episode:ep,runId,status:"PURGING",artifacts:rows,intentRecordedAt:new Date().toISOString(),purgedPaths:[]};atomicJson(base,receiptPath,receipt);}
  let deleted=0;const purged=new Set(receipt.purgedPaths||[]),locked=[];
  for(const row of receipt.artifacts){
    const file=safeProjectFile(base,row.path,"P13 transient media");
    if(fs.existsSync(file)){
      assertRealInside(base,file,"P13 transient media");
      if(!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink()||sha256File(file)!==row.sha256)throw Object.assign(new Error(`P13 transient media changed after purge intent: ${row.path}`),{code:"STALE_CHECKPOINT"});
      if(!removeLocked(file,lockRetry)){locked.push(row.path);continue;} // W583: siblings still purge; the receipt resumes this one
      if(fs.existsSync(file))throw new Error(`P13 could not purge transient media: ${row.path}`);
    }
    purged.add(row.path);receipt={...receipt,purgedPaths:[...purged].sort(),updatedAt:new Date().toISOString()};atomicJson(base,receiptPath,receipt);deleted++;
    if(Number.isInteger(pauseAfterDeletes)&&deleted>=pauseAfterDeletes)throw Object.assign(new Error("P13 purge paused after durable progress"),{code:"PURGE_INTERRUPTED"});
  }
  if(locked.length)throw lockedFailure("P13 transient media",locked,lockRetry);
  receipt={...receipt,status:"PURGED",purgedAt:new Date().toISOString()};atomicJson(base,receiptPath,receipt);
  return {...receipt,receiptPath,receiptSha256:sha256File(safeProjectFile(base,receiptPath,"P13 purge receipt"))};
}

// Storage HARD RULE (2026-10-18: 49.7 GB of EP001 media sat in three superseded runs that P13 never purges, because P13 only
// removes its own run). Once the current run has committed P05, a superseded run's file is released when no episode record names it
// or the current run holds identical bytes (P05 then serves the current copy, p05_pair.mjs); a file an episode cache still names
// stays until the user-confirmed episode clear (W569).
// Only videos/<EP>/_work/run-v1-<hash> directories other than current.json's run are touched; links are unlinked, never followed.
const RUN_DIR = /^run-v1-[a-f0-9]{64}$/;
const fileSha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const HASH_FILE = /^[a-f0-9]{64}\.[^.]+$/i;
const CAS_MEDIA_EXTENSIONS = new Set([...MEDIA_EXTENSIONS, ".geojson", ".pmtiles", ".woff2"]);
const normalizePath = value => rel(value).replace(/^\.\//, "").toLowerCase();
function assertRealInside(base, target, label) {
  const root = path.resolve(base), file = path.resolve(target);
  if (file === root || !file.startsWith(`${root}${path.sep}`)) throw new Error(`${label} is outside the project`);
  const rootReal = fs.realpathSync(root), fileReal = fs.realpathSync(file), relative = path.relative(rootReal, fileReal);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error(`${label} realpath is outside the project`);
  return fileReal;
}
function assertNoReparsePath(base, target, label) {
  const root=path.resolve(base),file=path.resolve(target);
  if(file===root||!file.startsWith(`${root}${path.sep}`))throw new Error(`${label} is outside the project`);
  let cursor=root;
  for(const part of path.relative(root,file).split(path.sep)){
    cursor=path.join(cursor,part);
    if(!fs.existsSync(cursor))break;
    const stat=fs.lstatSync(cursor);
    if(stat.isSymbolicLink())throw new Error(`${label} contains a reparse point: ${path.relative(root,cursor)}`);
    assertRealInside(root,cursor,label);
    if(cursor!==file&&!stat.isDirectory())throw new Error(`${label} contains a non-directory path component: ${path.relative(root,cursor)}`);
  }
}
function assertNoReparseTree(base, directory, label) {
  if (!fs.existsSync(directory)) return [];
  const root = path.resolve(base), target = path.resolve(directory);
  assertRealInside(root, target, label);
  const files = [];
  const visit = current => {
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink()) throw new Error(`${label} contains a reparse point: ${path.relative(root, current)}`);
    assertRealInside(root, current, label);
    if (stat.isDirectory()) for (const name of fs.readdirSync(current)) visit(path.join(current, name));
    else if (stat.isFile()) files.push(current);
    else throw new Error(`${label} contains a non-file entry: ${path.relative(root, current)}`);
  };
  visit(target);
  return files;
}
function trackedFiles(root, scope) {
  const base = path.resolve(root);
  if (!fs.existsSync(path.join(base, ".git"))) return new Set();
  const result = spawnSync("git", ["-c", `safe.directory=${base}`, "-C", base, "ls-files", "-z", "--", scope], {encoding: "buffer", shell: false, windowsHide: true});
  if (result.error || result.status !== 0) throw new Error(`cannot establish tracked-file safety for ${scope}`);
  return new Set(String(result.stdout || "").split("\0").filter(Boolean).map(normalizePath));
}
function jsonReferences(root, episode, skipFiles = new Set()) {
  const base = path.resolve(root), pipeline = path.join(base, "build", "runtime", "pipeline", episode);
  const delivery = path.join(base, "videos", episode, "delivery"), pathRefs = new Set(), hashRefs = new Set(), keyRefs = new Set(), files = [];
  for (const directory of [pipeline, delivery]) files.push(...assertNoReparseTree(base, directory, "episode records"));
  const walk = value => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) { for (const child of value) walk(child); return; }
    for (const [key, child] of Object.entries(value)) {
      if (typeof child === "string") {
        const normalized = normalizePath(child);
        if (normalized.includes(`/videos/${episode.toLowerCase()}/_work/cas/`) || normalized.startsWith(`videos/${episode.toLowerCase()}/_work/cas/`)) pathRefs.add(normalized);
        if (/hash|sha256/i.test(key) && /^[a-f0-9]{64}$/i.test(child)) hashRefs.add(child.toLowerCase());
        if (/^(?:source)?(?:recipe)?key$/i.test(key) && /^[a-f0-9]{32,64}$/i.test(child)) keyRefs.add(child.toLowerCase());
      } else if (child && typeof child === "object") walk(child);
    }
  };
  for (const file of files) {
    const relative = normalizePath(path.relative(base, file));
    if (skipFiles.has(relative) || !/\.jsonl?$/.test(file)) continue;
    const text = fs.readFileSync(file, "utf8");
    if (file.endsWith(".jsonl")) {
      for (const line of text.split(/\r?\n/)) if (line.trim()) walk(JSON.parse(line));
    } else walk(JSON.parse(text));
  }
  return {pathRefs, hashRefs, keyRefs};
}
function casGarbageCandidates(base, episode) {
  const casRelative = `videos/${episode}/_work/cas`, casRoot = path.join(base, casRelative), files = assertNoReparseTree(base, casRoot, "episode CAS");
  const rows = files.map(file => ({file, relative: rel(path.relative(base, file)), tail: rel(path.relative(casRoot, file))}));
  return rows.filter(row => {
    const parts = row.tail.split("/");
    if (parts[0] === "sources") return parts.length === 2 && parts[1].endsWith(".json");
    if (["moments", "remote-moments"].includes(parts[0])) return true;
    if (parts[0] === "previews") return parts.length === 2 && CAS_MEDIA_EXTENSIONS.has(path.extname(row.file).toLowerCase());
    return parts.length === 1 && HASH_FILE.test(parts[0]);
  });
}
function referencedCasPaths(base, episode, candidates, skipFiles = new Set()) {
  const refs = jsonReferences(base, episode, skipFiles), referenced = new Set(), momentSources = new Map();
  for (const row of candidates) {
    const normalized = normalizePath(row.relative);
    if (refs.pathRefs.has(normalized)) referenced.add(normalized);
    const parts = row.tail.split("/");
    if (parts.length === 1 && HASH_FILE.test(parts[0]) && refs.hashRefs.has(parts[0].slice(0, 64).toLowerCase())) referenced.add(normalized);
    if ((parts[0] === "moments" || parts[0] === "remote-moments") && parts.at(-1) === "index.json") {
      try { const index = JSON.parse(fs.readFileSync(row.file, "utf8")); const sourceHash = String(index.sourceHash || index.contentSha256 || "").toLowerCase(); if (/^[a-f0-9]{64}$/.test(sourceHash)) momentSources.set(parts.slice(0, -1).join("/"), sourceHash); }
      catch { throw new Error(`episode CAS index is malformed: ${row.relative}`); }
    }
    if (parts[0] === "sources" && parts.length === 2) {
      try { const source = JSON.parse(fs.readFileSync(row.file, "utf8")); if (refs.hashRefs.has(String(source.sha256 || "").toLowerCase()) || refs.keyRefs.has(String(source.key || "").toLowerCase())) referenced.add(normalized); }
      catch { throw new Error(`episode CAS source record is malformed: ${row.relative}`); }
    }
  }
  for (const row of candidates) {
    const parts = row.tail.split("/"), sourceHash = momentSources.get(parts.slice(0, -1).join("/"));
    if (sourceHash && refs.hashRefs.has(sourceHash)) referenced.add(normalizePath(row.relative));
  }
  return referenced;
}
export function purgeSupersededRunMedia({root = process.cwd(), dryRun = false, allowPreP05 = false, lockRetry = PURGE_LOCK_RETRY} = {}) {
  const base = path.resolve(root), pipelineRoot = path.join(base, "build", "runtime", "pipeline"), results = [];
  if (!fs.existsSync(pipelineRoot)) return results;
  for (const episode of fs.readdirSync(pipelineRoot).filter(name => /^EP\d{3}$/.test(name)).sort()) {
    const current = readJson(base, `build/runtime/pipeline/${episode}/current.json`)?.runId;
    const p05 = readJson(base, `build/runtime/pipeline/${episode}/receipts/P05.json`);
    const work = path.join(base, "videos", episode, "_work");
    if (!RUN_DIR.test(current || "") || (!allowPreP05 && p05?.runId !== current) || !fs.existsSync(work)) continue;
    const pipelineEpisode = path.join(pipelineRoot, episode);
    // Scan all affected roots before deciding what can be unlinked. A link could hide a cache reference or redirect deletion.
    assertNoReparseTree(base, pipelineEpisode, "episode pipeline records");
    assertNoReparseTree(base, work, "episode work storage");
    const currentDir = path.join(work, current);
    const runs = fs.readdirSync(work, {withFileTypes: true}).filter(entry => entry.isDirectory() && RUN_DIR.test(entry.name) && entry.name !== current).map(entry => entry.name).sort();
    assertNoReparseTree(base, currentDir, "current episode run");
    for (const run of runs) assertNoReparseTree(base, path.join(work, run), "superseded episode run");
    // W569: every cache and record of the episode stays usable until the user confirms the episode clear, so a superseded-run file that
    // ANY episode record outside the superseded runs' own artifacts names (P05 cache entries, model calls, receipts, plans, the current
    // run) is kept unless the current run holds identical bytes; only unreferenced files and exact duplicates are released.
    const referenced = new Set(), supersededRunDirs = new Set(runs.map(run => path.join(pipelineRoot, episode, "runs", run)));
    const scan = dir => {
      for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        const full = path.join(dir, entry.name);
        if (entry.isSymbolicLink()) throw new Error(`episode record path contains a reparse point: ${path.relative(base, full)}`);
        if (entry.isDirectory()) { if (!supersededRunDirs.has(full)) scan(full); continue; }
        if (!/\.jsonl?$/.test(entry.name)) continue;
        for (const match of fs.readFileSync(full, "utf8").matchAll(/_work(?:\\|\/)+(run-v1-[a-f0-9]{64})(?:\\|\/)+([^"'\s]+)/g)) referenced.add(normalizePath(`${match[1]}/${match[2]}`));
      }
    };
    scan(path.join(pipelineRoot, episode));
    const tracked = trackedFiles(base, `videos/${episode}/_work`);
    let filesRemoved = 0, bytesFreed = 0, kept = 0;
    const locked = [];
    const remove = (target, run, relative) => {
      const stat = fs.lstatSync(target);
      if (stat.isSymbolicLink()) throw new Error(`superseded episode run contains a reparse point: ${path.relative(base, target)}`);
      assertRealInside(base, target, "superseded episode media");
      if (stat.isDirectory()) {
        for (const name of fs.readdirSync(target)) remove(path.join(target, name), run, `${relative}/${name}`);
        if (!dryRun && !removeLocked(target, {directory: true, ...lockRetry})) locked.push(rel(path.relative(base, target)));
        return;
      }
      const relativeKey = normalizePath(`${run}/${relative}`), copy = path.join(currentDir, ...relative.split(/[\\/]/));
      if (tracked.has(normalizePath(path.relative(base, target))) || referenced.has(relativeKey) && !(()=>{try{const other=fs.lstatSync(copy);return other.isFile()&&!other.isSymbolicLink()&&other.size===stat.size&&fileSha(target)===fileSha(copy);}catch{return false;}})()) { kept += 1; return; }
      if (dryRun || removeLocked(target, lockRetry)) { filesRemoved += 1; bytesFreed += stat.size; } else locked.push(rel(path.relative(base, target)));
    };
    for (const run of runs) {
      const dir = path.join(work, run);
      const beforeKept=kept;
      for (const name of fs.readdirSync(dir)) remove(path.join(dir,name),run,name);
      if (!dryRun && kept===beforeKept && fs.existsSync(dir) && !fs.readdirSync(dir).length) removeLocked(dir, {directory: true, ...lockRetry});
    }
    const result = {episode, currentRunId: current, supersededRuns: runs, filesRemoved, bytesFreed, kept, dryRun, status: locked.length ? "LOCKED" : "PURGED", lockedPaths: locked};
    if (!dryRun && runs.length) atomicJson(base, `build/runtime/episode-media-retention/${episode}.superseded.json`, {schemaVersion: 1, at: new Date().toISOString(), ...result});
    results.push(result);
  }
  return results;
}
