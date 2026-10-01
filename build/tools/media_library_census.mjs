#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import sharp from "sharp";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {stampPlanBinding} from "./lib/plan_binding.mjs";
import {rootDeclarations, assetRole, roleServesItem} from "./lib/media_role.mjs";
import {flagValue, readJson as readSharedJson, renameWithRetry, writeJson as writeSharedJson} from "./lib/files.mjs";
import {applyRightsSnapshot, createRightsSnapshotFromIndex, loadIndex, metadataInventory} from "./media_library.mjs";
import {FLOW_IDS, resolveMediaFlow} from "./lib/media_flow_identity.mjs";
import {MEDIA_LIBRARY_RIGHTS_SNAPSHOT_FILE} from "./lib/media_library_contract.mjs";
const ROOT = process.cwd();
const args = process.argv.slice(2);
const value = flag => {
  const index = args.indexOf(flag);
  if (index < 0) return "";
  const result = flagValue(args, flag);
  if (!result) throw new Error(`missing value for ${flag}`); // don't silently fall back to a default plan
  return result;
};
const PLAN = path.resolve(ROOT, value("--plan") || "build/media_plan.json");
const CONFIG = path.join(ROOT, "build", "config", "media_library_roots.json");
const LIBRARY_INDEX = path.join(ROOT, "build", "media_library", "index.json");
const CREDITED_MANIFEST = path.join(ROOT, "assets", "credited_excerpts", "manifest.json");
const OUT = path.join(ROOT, "assets", "history", "_review", "library_inventory.json");
const runId = String(process.env.STAGE_RUN_ID || "");
const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const hash = input => crypto.createHash("sha256").update(JSON.stringify(input)).digest("hex");
const normalizeRelative = value => path.normalize(String(value || "")).replaceAll("\\", "/").toLowerCase();
const mediaKind = file => {
  const extension = path.extname(file).toLowerCase();
  if (/\.(mp4|mov|webm|m4v|avi|mkv)$/.test(extension)) return "video";
  if (/\.(png|jpe?g|webp|gif|svg|tiff?|avif)$/.test(extension)) return "image";
  if (/\.(mp3|wav|ogg|m4a|aac|flac)$/.test(extension)) return "audio";
  if (/\.pdf$/.test(extension)) return "document";
  return null;
};
const compatible = (wanted, actual) => wanted === "map" ? ["image", "document"].includes(actual) : wanted === "document" ? ["image", "document"].includes(actual) : ["sfx", "ambience", "foley"].includes(wanted) ? actual === "audio" : wanted === actual;
const inside = relative => {
  const resolved = path.resolve(ROOT, relative);
  if (resolved === ROOT || !resolved.startsWith(`${ROOT}${path.sep}`)) throw new Error(`library root escapes project: ${relative}`);
  if (fs.existsSync(resolved)) {
    const real = fs.realpathSync(resolved);
    if (real !== resolved && (real === ROOT || !real.startsWith(`${ROOT}${path.sep}`))) throw new Error(`library root escapes project via symlink: ${relative}`);
  }
  return resolved;
};

verifyGateIntegrity("media_library_census.mjs");
if (!runId) throw new Error("owned-library inventory must run through stage_runner");
for (const file of [PLAN, CONFIG]) if (!fs.existsSync(file)) throw new Error(`missing ${path.relative(ROOT, file)}`);
const plan = readSharedJson(PLAN);
const config = readSharedJson(CONFIG);
if (plan.schemaVersion !== 3 || !Array.isArray(plan.items)) throw new Error("schema-v3 media plan required");
const flow = plan.flowId === undefined ? resolveMediaFlow() : resolveMediaFlow({requestedFlowId: plan.flowId});
if (!flow.ok) throw new Error(`media library flow refused: ${flow.reason.code}`);
const poolFirst = flow.flowId === FLOW_IDS.POOL_FIRST;
if (config.schemaVersion !== 2 || !Array.isArray(config.roots) || !config.roots.length) throw new Error("media library roots config is invalid: schema 2 declares a media role per root");
const declarations = rootDeclarations(config);
for (const declaration of declarations) if (!declaration.role) throw new Error(`media library root "${declaration.path}" declares no media role -- kind compatibility alone once offered decorative backdrops as evidence candidates for every video beat, so an undeclared root fails closed`);
const items = plan.items.filter(item => item.tier === "owned-library");
if (!items.length) throw new Error("media plan has no owned-library rung to inventory");

const excluded = new Set(config.excludeDirectoryNames || []);
const files = [];
const walk = directory => {
  if (!fs.existsSync(directory)) return;
  for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
    const target = path.join(directory, entry.name);
    // Symlinked media (this pipeline uses junctions/symlinks for shared assets elsewhere, see
    // render_chapter.mjs) is neither isDirectory() nor isFile() on the dirent itself -- without
    // following it, a symlinked file or directory is silently dropped from the inventory instead
    // of failing loudly or being counted, which is exactly the kind of silent incompleteness this
    // tool's own fail-closed callers (missing plan/config throws) are meant to avoid elsewhere.
    if (entry.isSymbolicLink()) {
      let stat, real;
      try { stat = fs.statSync(target); real = fs.realpathSync(target); } catch { continue; } // broken symlink target -- skip, not a hard error
      // inside() only vets the configured roots themselves. A symlink/junction NESTED under a root
      // can still point anywhere on the machine, and following it would walk, hash and publish
      // file names/sizes from outside the project into the inventory. Same containment rule, same
      // hard failure as an escaping root -- never a silent skip.
      if (!real.startsWith(`${ROOT}${path.sep}`)) throw new Error(`library symlink escapes project: ${path.relative(ROOT, target)} -> ${real}`);
      if (stat.isDirectory()) { if (!excluded.has(entry.name)) walk(target); }
      else if (stat.isFile() && mediaKind(target)) files.push(target);
    } else if (entry.isDirectory()) { if (!excluded.has(entry.name)) walk(target); }
    else if (entry.isFile() && mediaKind(target)) files.push(target);
  }
};
const searchedRoots = [];
for (const declaration of declarations) { const root = inside(declaration.path); searchedRoots.push({root: path.relative(ROOT, root), exists: fs.existsSync(root), role: declaration.role}); walk(root); }

const inventory = [];
let libraryRecords = poolFirst ? loadIndex({rebuild: true}) : (fs.existsSync(LIBRARY_INDEX) ? loadIndex() : {entries: []});
if (!libraryRecords || !Array.isArray(libraryRecords.entries)) throw new Error("media library index entries must be an array");
let metadataLibrary;
if (poolFirst) {
  const rightsSnapshotPath = inside(MEDIA_LIBRARY_RIGHTS_SNAPSHOT_FILE);
  writeSharedJson(rightsSnapshotPath, createRightsSnapshotFromIndex(libraryRecords));
  const rightsSnapshot = readSharedJson(rightsSnapshotPath);
  applyRightsSnapshot(rightsSnapshot);
  libraryRecords = loadIndex();
  metadataLibrary = metadataInventory(libraryRecords, {requireCurrentRights: true});
} else {
  metadataLibrary = metadataInventory(libraryRecords);
}
const libraryIdentity = poolFirst ? {
  metadataLibraryIndexSha256: libraryRecords.indexSha256,
  rightsSnapshotSha256: libraryRecords.rightsSnapshotSha256,
} : {};
const recordsBySha = new Map();
const recordsByPath = new Map();
for (const record of libraryRecords.entries) {
  if (!record || typeof record !== "object") continue;
  if (typeof record.fileSha256 === "string") recordsBySha.set(record.fileSha256.toLowerCase(), record);
  if (typeof record.sourceSha256 === "string") recordsBySha.set(record.sourceSha256.toLowerCase(), record);
  if (typeof record.localFile === "string" && record.localFile.trim()) recordsByPath.set(normalizeRelative(record.localFile), record);
}
const creditedManifestAssets = fs.existsSync(CREDITED_MANIFEST) ? readSharedJson(CREDITED_MANIFEST).assets : undefined;
if (creditedManifestAssets !== undefined && !Array.isArray(creditedManifestAssets)) throw new Error("credited excerpts manifest.assets must be an array");
const creditedAssets = creditedManifestAssets || [];
for (const file of files.sort()) {
  const kind = mediaKind(file);
  const row = {file: path.relative(ROOT, file), fileSha256: sha(file), bytes: fs.statSync(file).size, kind};
  // Declared by the collection the file lives in, never inferred from its name.
  row.role = assetRole(row.file, declarations);
  row.id = hash({file: row.file, fileSha256: row.fileSha256});
  const credited = creditedAssets.find(entry => path.resolve(ROOT, entry.file || "") === file && entry.fileSha256 === row.fileSha256);
  if (credited) row.creditedExcerpt = credited;
  const record = recordsBySha.get(row.fileSha256.toLowerCase()) || recordsByPath.get(normalizeRelative(row.file));
  const recordedRights = record ? {
    provider: record.provider ?? null,
    providerId: record.providerId ?? null,
    recordUrl: record.recordUrl ?? null,
    license: record.license ?? null,
    rightsStatus: record.rightsStatus ?? null,
    rightsEvidence: record.rightsEvidence ?? null,
    rawRights: record.rawRights ?? null,
    attribution: record.attribution ?? null,
  } : null;
  const creditedRights = credited ? {
    rightsBasis: credited.rightsBasis ?? null,
    rightsEvidence: credited.rightsEvidence ?? null,
    legalReviewId: credited.legalReviewId ?? null,
    sourceUrl: credited.sourceUrl ?? null,
  } : null;
  const hasRights = value => value && Object.entries(value).some(([key, entry]) =>
    !["provider", "providerId", "recordUrl", "sourceUrl"].includes(key) && entry != null && String(entry).trim() !== "");
  if (hasRights(recordedRights)) {
    row.rights = recordedRights;
    row.rightsReason = null;
  } else if (hasRights(creditedRights)) {
    row.rights = creditedRights;
    row.rightsReason = null;
  } else {
    row.rights = null;
    row.rightsReason = record
      ? "matching library record has no recorded license or rights evidence"
      : "no matching rights record in build/media_library/index.json or credited excerpt manifest";
  }
  if (kind === "image") {
    try { const metadata = await sharp(file).metadata(); row.width = metadata.width || null; row.height = metadata.height || null; row.format = metadata.format || null; }
    catch (error) { row.probeError = `image probe failed: ${error.message}`; }
  } else if (["video", "audio"].includes(kind)) {
    const result = spawnSync(process.env.FFPROBE_PATH || "ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type,codec_name,width,height", "-of", "json", file], {encoding: "utf8"});
    if (result.status === 0) { const info = JSON.parse(result.stdout || "{}"); row.durationSec = Number(info.format?.duration || 0); row.streams = info.streams || []; }
    else row.probeError = `ffprobe failed: ${String(result.stderr || "").slice(-300)}`;
  }
  inventory.push(row);
}

// TWO SEPARATE QUESTIONS, RECORDED SEPARATELY (2026-08-08). Kind compatibility asks whether a file
// could technically fill the slot; role compatibility asks whether it is the kind of asset the slot
// calls for. Only what passes both becomes a candidate a critic is asked to judge. Everything
// refused here is refused deterministically with a typed reason, and is never presented later as an
// independent semantic verdict -- because nobody reviewed it.
const candidacy = (item) => {
  const kindMatched = inventory.filter(row => compatible(item.mediaType, row.kind) && !row.probeError);
  const candidateIds = [], deterministicExclusions = [];
  for (const row of kindMatched) {
    const { serves, reason } = roleServesItem(row.role, item);
    if (serves) candidateIds.push(row.id);
    else deterministicExclusions.push({id: row.id, file: row.file, role: row.role, failedDimension: "mediaRole", reason});
  }
  // What the numbers mean is part of the evidence: "40 inventoried, 14 the right kind, 0 the right
  // role" is a stronger and more honest claim than 14 repeated critic rows saying the same thing.
  return {candidateIds, deterministicExclusions, inventoryConsidered: inventory.length, kindCompatibleCount: kindMatched.length};
};

const document = {
  schemaVersion: 1,
  episode: plan.episode,
  plan: path.relative(ROOT, PLAN),
  ...stampPlanBinding(PLAN),
  config: path.relative(ROOT, CONFIG),
  configSha256: sha(CONFIG),
  producerAgent: String(process.env.PRODUCTION_AGENT || "unknown").toLowerCase(),
  producerRunId: runId,
  searchedRoots,
  files: inventory,
  metadataLibrary,
  ...libraryIdentity,
  items: Object.fromEntries(items.map(item => [item.name, {
    beatId: item.beatId,
    allocationId: item.allocationId,
    rung: Number(item.rung),
    mediaType: item.mediaType,
    narrativeContext: item.narrativeContext,
    visualIntent: item.visualIntent,
    mustShow: item.mustShow,
    mustAvoid: item.mustAvoid,
    ...candidacy(item),
  }])),
  generatedAt: new Date().toISOString(),
};
document.batchHash = hash({schemaVersion: document.schemaVersion, episode: document.episode, planSha256: document.planSha256, configSha256: document.configSha256, producerAgent: document.producerAgent, producerRunId: document.producerRunId, searchedRoots: document.searchedRoots, files: document.files, metadataLibrary: document.metadataLibrary, ...libraryIdentity, items: document.items});
fs.mkdirSync(path.dirname(OUT), {recursive: true});
const temporary = `${OUT}.${process.pid}.tmp`;
fs.writeFileSync(temporary, `${JSON.stringify(document, null, 2)}\n`, {flag: "wx"});
renameWithRetry(temporary, OUT, {removeSourceOnFailure: true});
console.log(`OWNED LIBRARY INVENTORY: ${inventory.length} owned-root files plus ${metadataLibrary.length} metadata recipes across ${searchedRoots.length} configured roots -> ${path.relative(ROOT, OUT)}`);
