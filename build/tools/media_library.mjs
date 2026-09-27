// EPISODE-TO-EPISODE MEDIA REUSE LIBRARY (2026-07-17, user-directed; repointed self-contained
// 2026-07-22 per user directive -- Wassup Doc no longer references a parent/sibling project).
//
// After a candidate is genuinely independently reviewed and applied to an episode, remember it
// here so a future beat with the same subject can reuse the exact same file instead of
// re-searching, re-stripping, and re-reviewing external providers from scratch. This does not
// bypass review: a library match is offered back into the normal candidate pool (see
// fetch_history_media.mjs) and still goes through the same selection schema. It only removes
// the redundant *search* when a verified answer already exists.
//
// CANONICAL_ROOT was previously the shared TQP hyper parent path (cross-project reuse with
// sibling channels). Those siblings are retired and Wassup Doc is now a standalone project
// with its own git repo -- this library is now self-contained inside it. Durability is
// preserved by reset_episode.mjs's own explicit mediaRoots allowlist (assets/stock, archive,
// history, openmedia, generated, cutouts, sfx, bgm) -- build/media_library was never on that
// list and still isn't, so reset never touches it, regardless of which ROOT it lives under.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { probeGeometry } from "./lib/media_geometry.mjs";
import {renameWithRetry} from "./lib/files.mjs";

/**
 * Measure a library file once, at registration, and remember it on the entry.
 *
 * Library candidates are the ONE provider whose bytes are already on local disk when they enter a
 * candidate pool, so their width and duration are knowable for free -- yet they were the only
 * candidates offered with width/height/duration null. Every deterministic gate that consumes those
 * fields (the minWidth floor, the video slot-coverage arithmetic) therefore had no input to judge
 * and silently skipped them, so a library clip too short for its slot reached a paid reviewer and
 * failed later at selection. Same shape as the minWidth propagation defect: a hard requirement
 * cannot be enforced upstream if its decision input never arrives.
 */
export function measureLibraryFile(absolute, mediaType) {
  const probe = probeGeometry(absolute);
  if (probe.error) return { width: null, height: null, duration: null, geometryError: probe.error };
  return {
    width: probe.width,
    height: probe.height,
    // Only a video has a duration worth reporting. ffprobe gives a single-frame still a nominal
    // frame-length duration (0.04s at 25fps), and passing that on would describe every image as a
    // clip far too short for any slot.
    duration: mediaType === "video" && probe.durationSec > 0 ? probe.durationSec : null,
    geometryError: null,
  };
}

export const CANONICAL_ROOT = process.cwd();
export const LIBRARY_ROOT = path.join(CANONICAL_ROOT, "build", "media_library");
export const MEDIA_DIR = path.join(LIBRARY_ROOT, "small-assets");
const LEGACY_MEDIA_DIR = path.join(LIBRARY_ROOT, "media");
export const INDEX_FILE = path.join(LIBRARY_ROOT, "index.json");
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function declaredOwnedRoots(root = CANONICAL_ROOT) {
  const config = readJsonSafe(path.join(root, "build", "config", "media_library_roots.json"), {});
  return (config.roots || []).map(row => typeof row === "string" ? row : row?.path).filter(Boolean)
    .map(relative => path.resolve(root, relative)).filter(absolute => absolute.startsWith(`${path.resolve(root)}${path.sep}`));
}

function isDeclaredOwnedPath(file, root = CANONICAL_ROOT) {
  const absolute = path.resolve(root, file || "");
  return declaredOwnedRoots(root).some(directory => absolute.startsWith(`${directory}${path.sep}`));
}

// Same generic-word exclusion idea as provider_clients.mjs's relevanceTerms(): anchor matching
// on real subject nouns, not framing/scene words that are shared by every query.
const STOPWORDS = new Set([
  "close","up","shot","shots","view","photo","photos","image","images","video","videos",
  "kitchen","pantry","home","jar","jars","bottle","bottles","tin","tins","bowl","bowls",
  "container","containers","texture","background","closeup","clean","plating","hand","hands",
  "holding","pouring","scene","setting","indoor","indoors","table","counter","surface",
  "macro","footage","clip","clips","stock","product","products","food","foods","fresh",
  "item","beat","the","and","for","with","that","this","from",
]);

export function tagsFor(text) {
  return [...new Set(String(text || "").toLowerCase().split(/[^a-z0-9]+/).filter(term => term.length >= 4 && !STOPWORDS.has(term)))];
}

function readJsonSafe(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  renameWithRetry(temp, file, {removeSourceOnFailure: true});
}

export function loadIndex() {
  const index = readJsonSafe(INDEX_FILE, { schemaVersion: 2, entries: [] });
  if (!Array.isArray(index.entries)) return {schemaVersion: 2, entries: []};
  let changed = index.schemaVersion !== 2;
  for (const entry of index.entries) {
    if (!entry || typeof entry !== "object") continue;
    if (!entry.refetchRecipe && (entry.provider || entry.providerId || entry.recordUrl || entry.sourceUrl)) {
      entry.refetchRecipe = {
        kind: "provider", provider: entry.provider || null,
        providerId: entry.providerId != null ? String(entry.providerId) : null,
        sourceUrl: entry.sourceUrl || entry.directUrl || entry.recordUrl || "",
        recordUrl: entry.recordUrl || "", sha256: entry.sourceSha256 || null,
      };
      changed = true;
    }
    if (Object.hasOwn(entry, "localFile")) {
      if (!entry.refetchRecipe && isDeclaredOwnedPath(entry.localFile)) {
        entry.refetchRecipe = {kind: "owned-root", localFile: entry.localFile, sha256: entry.sourceSha256 || entry.fileSha256};
      }
      delete entry.localFile;
      changed = true;
    }
  }
  if (fs.existsSync(LEGACY_MEDIA_DIR)) fs.rmSync(LEGACY_MEDIA_DIR, {recursive: true, force: true});
  if (changed) { index.schemaVersion = 2; saveIndex(index); }
  return index;
}

function saveIndex(index) {
  writeJsonAtomic(INDEX_FILE, index);
}

// Score a library entry against a requested beat's tags/mustShow/mediaType. Purely a ranking
// heuristic to surface candidates for review -- the actual accept/reject decision still runs
// through review.mjs's validateSelection like any other candidate.
export function findMatches({ tags = [], mustShow = [], mediaType }, { minScore = 2, limit = 5 } = {}) {
  const index = loadIndex();
  const wantTags = new Set(tags);
  const mustShowTags = new Set(mustShow.flatMap(tagsFor));
  const scored = [];
  for (const entry of index.entries) {
    if (mediaType && entry.mediaType !== mediaType) continue;
    if (!entry.smallAssetPath && !entry.ownedRootFile && !hasRefetchRecipe(entry.refetchRecipe)) continue;
    const entryTags = new Set(entry.subjectTags || []);
    let score = 0;
    for (const tag of wantTags) if (entryTags.has(tag)) score += 1;
    for (const tag of mustShowTags) if (entryTags.has(tag)) score += 2; // mustShow overlap counts double
    if (score >= minScore) scored.push({ ...entry, matchScore: score });
  }
  scored.sort((a, b) => b.matchScore - a.matchScore);
  return scored.slice(0, limit);
}

function hasRefetchRecipe(value) {
  return Boolean(value && typeof value === "object" && (value.sourceUrl || value.providerId || value.localFile));
}

export function metadataInventory(index = loadIndex()) {
  return index.entries.map(record => ({
    id: record.id,
    fileSha256: record.fileSha256,
    sourceSha256: record.sourceSha256 || record.refetchRecipe?.sha256 || null,
    mediaType: record.mediaType,
    provider: record.provider ?? null,
    providerId: record.providerId ?? record.refetchRecipe?.providerId ?? null,
    sourceUrl: record.refetchRecipe?.sourceUrl || record.sourceUrl || record.recordUrl || null,
    refetchRecipe: record.refetchRecipe || null,
    smallAssetPath: record.smallAssetPath || null,
    assetClass: record.assetClass || null,
    subjectTags: record.subjectTags || [],
    mustShow: record.mustShow || [],
    intendedUse: record.intendedUse || "",
    license: record.license || null,
    rightsEvidence: record.rightsEvidence || null,
    rightsStatus: record.rightsStatus || null,
    attribution: record.attribution || "",
    width: record.width ?? null,
    height: record.height ?? null,
    duration: record.duration ?? null,
  })).filter(row => row.id && row.fileSha256 && row.refetchRecipe);
}

// Copy a finalized, applied episode asset into the shared library and index it. Call only
// after applySelections() has genuinely committed the file (real review evidence, real
// attestation) -- this function does not itself verify anything, it remembers a verified fact.
export function registerEntry({
  sourceFile, provider, providerId, recordUrl, license, mediaType,
  beatId, allocationId, intendedUse, mustShow = [], verifiedContent, storyFunction = null,
  addedFromProject, addedFromEpisode, sourceUrl = "", sourceSha256 = null,
  rightsEvidence = null, rightsStatus = null, attribution = "", assetClass = null,
  downloadLocation = "",
}) {
  if (!fs.existsSync(sourceFile)) throw new Error(`media_library.registerEntry: source file missing: ${sourceFile}`);
  const fileHash = crypto.createHash("sha256").update(fs.readFileSync(sourceFile)).digest("hex");
  const byteSize = fs.statSync(sourceFile).size;
  const recipeSha = /^[a-f0-9]{64}$/i.test(String(sourceSha256 || "")) ? String(sourceSha256).toLowerCase() : fileHash;
  const recipe = {
    kind: provider === "owned-library" ? "owned-root" : "provider",
    provider: provider || null,
    providerId: providerId != null ? String(providerId) : null,
    sourceUrl: sourceUrl || "",
    recordUrl: recordUrl || "",
    downloadLocation: downloadLocation || "",
    sha256: recipeSha,
  };
  let smallAssetPath = null;
  if (assetClass != null) {
    const config = readJsonSafe(path.join(CANONICAL_ROOT, "build", "config", "disk_budget.json"), {});
    const persistence = config.smallAssetPersistence || {};
    const allowedTypes = persistence.allowedClasses?.[assetClass];
    const maxFileBytes = Number(persistence.maxFileBytes), maxTotalBytes = Number(persistence.maxTotalBytes);
    const smallDir = path.resolve(CANONICAL_ROOT, persistence.libraryPath || "build/media_library/small-assets");
    if (smallDir === CANONICAL_ROOT || !smallDir.startsWith(`${CANONICAL_ROOT}${path.sep}`)) throw new Error("disk_budget.json small-asset libraryPath must remain inside the project");
    if (!Array.isArray(allowedTypes) || !allowedTypes.includes(mediaType)) throw new Error(`media_library refuses persistent binary class ${assetClass} for ${mediaType}`);
    if (!Number.isSafeInteger(maxFileBytes) || !Number.isSafeInteger(maxTotalBytes)) throw new Error("disk_budget.json small-asset persistence caps are invalid");
    if (byteSize > maxFileBytes) throw new Error(`media_library refuses ${byteSize}-byte asset; per-file cap is ${maxFileBytes}`);
    const persistedFiles = new Map();
    const collectTree = directory => {
      if (!fs.existsSync(directory)) return;
      for (const row of fs.readdirSync(directory, {withFileTypes: true})) {
        const child = path.join(directory, row.name);
        try {
          if (row.isDirectory() && !row.isSymbolicLink()) collectTree(child);
          else if (row.isFile()) persistedFiles.set(path.resolve(child).toLowerCase(), fs.statSync(child).size);
        } catch {}
      }
    };
    collectTree(smallDir);
    for (const manifestRelative of persistence.externalManifestPaths || []) {
      const manifest = readJsonSafe(path.resolve(CANONICAL_ROOT, manifestRelative), null);
      const visit = value => {
        if (!value || typeof value !== "object") return;
        if (Array.isArray(value)) { for (const child of value) visit(child); return; }
        for (const [key, child] of Object.entries(value)) {
          if (key === "file" && typeof child === "string") {
            const file = path.resolve(CANONICAL_ROOT, child);
            if (file.startsWith(`${CANONICAL_ROOT}${path.sep}`)) try { if (fs.statSync(file).isFile()) persistedFiles.set(file.toLowerCase(), fs.statSync(file).size); } catch {}
          } else if (child && typeof child === "object") visit(child);
        }
      };
      visit(manifest);
    }
    const existingBytes = [...persistedFiles.values()].reduce((sum, bytes) => sum + bytes, 0);
    const existingPath = path.join(smallDir, `${fileHash}${path.extname(sourceFile)}`);
    if (existingBytes + (fs.existsSync(existingPath) ? 0 : byteSize) > maxTotalBytes) throw new Error(`media_library refuses asset; total small-asset cap ${maxTotalBytes} bytes would be exceeded`);
    fs.mkdirSync(smallDir, {recursive: true});
    if (!fs.existsSync(existingPath)) fs.copyFileSync(sourceFile, existingPath);
    smallAssetPath = path.relative(CANONICAL_ROOT, existingPath).replaceAll("\\", "/");
  }
  const index = loadIndex();
  const existing = index.entries.find(entry => entry.fileSha256 === fileHash);
  if (existing) {
    // Increment, don't clamp to 1: registerEntry's dedupe branch is the ONLY reuse-counting path
    // actually wired up (recordReuse() has no callers), so a third registration of the same bytes
    // has to read 2, not stay stuck at whatever the second one set.
    existing.timesReused = Number(existing.timesReused || 0) + 1;
    // MERGE METADATA ON REUSE (fix): the same bytes can legitimately be reused for a different
    // beat/subject -- previously the existing entry's subjectTags/mustShow were never updated, so
    // a later findMatches() call for the new subject would silently miss this file. Merge in the
    // new call's tags/mustShow instead of discarding them.
    const newSubjectTags = [...new Set([...tagsFor(beatId), ...tagsFor(allocationId), ...tagsFor(intendedUse), ...mustShow.flatMap(tagsFor)])];
    existing.subjectTags = [...new Set([...(existing.subjectTags || []), ...newSubjectTags])];
    existing.mustShow = [...new Set([...(existing.mustShow || []), ...mustShow])];
    existing.refetchRecipe ||= recipe;
    existing.sourceSha256 ||= recipeSha;
    if (smallAssetPath) { existing.smallAssetPath = smallAssetPath; existing.assetClass = assetClass; }
    existing.rightsEvidence ||= rightsEvidence;
    saveIndex(index);
    return existing;
  } // identical bytes already known
  const subjectTags = [...new Set([...tagsFor(beatId), ...tagsFor(allocationId), ...tagsFor(intendedUse), ...mustShow.flatMap(tagsFor)])];
  const entry = {
    id: `library:${fileHash.slice(0, 16)}`,
    fileSha256: fileHash,
    sourceSha256: recipeSha,
    refetchRecipe: recipe,
    ...(smallAssetPath ? {smallAssetPath, assetClass} : {}),
    provider, providerId: providerId != null ? String(providerId) : null, recordUrl: recordUrl || "", sourceUrl: sourceUrl || "", license: license || "review-required",
    rightsEvidence, rightsStatus, attribution, downloadLocation,
    mediaType, subjectTags, mustShow, intendedUse: intendedUse || "", verifiedContent: verifiedContent || "", storyFunction,
    addedFromProject: addedFromProject || "unknown", addedFromEpisode: addedFromEpisode || "unknown",
    addedAt: new Date().toISOString(), timesReused: 0, lastUsedAt: null,
    bytes: byteSize,
    ...measureLibraryFile(sourceFile, mediaType),
  };
  index.entries.push(entry);
  saveIndex(index);
  return entry;
}

export function recordReuse(id) {
  const index = loadIndex();
  const entry = index.entries.find(row => row.id === id);
  if (!entry) return null;
  entry.timesReused = (entry.timesReused || 0) + 1;
  entry.lastUsedAt = new Date().toISOString();
  saveIndex(index);
  return entry;
}

// Remove an entry the project has determined is incorrect (wrong subject, revoked rights,
// superseded by a better verified pick, etc). Deletes both the index row and the cached file.
export function removeEntry(id, reason) {
  const index = loadIndex();
  const at = index.entries.findIndex(row => row.id === id);
  if (at < 0) return false;
  const [entry] = index.entries.splice(at, 1);
  saveIndex(index);
  const absolute = entry.smallAssetPath ? path.resolve(CANONICAL_ROOT, entry.smallAssetPath) : null;
  if (absolute && fs.existsSync(absolute)) fs.rmSync(absolute, { force: true });
  return { removed: entry, reason: reason || null };
}

/** Materialize a metadata-only library row into transient episode storage using its saved recipe. */
export async function refetchLibraryEntry(entry, {destination, root = CANONICAL_ROOT, fetcher} = {}) {
  const base = path.resolve(root), target = path.resolve(base, destination || "");
  if (!destination || target === base || !target.startsWith(`${base}${path.sep}`)) throw new Error("media library re-fetch destination must remain inside the project");
  const recipe = entry?.refetchRecipe;
  if (!hasRefetchRecipe(recipe)) throw new Error("media library entry has no usable re-fetch recipe");
  fs.mkdirSync(path.dirname(target), {recursive: true});
  const budget = readJsonSafe(path.join(base, "build", "config", "disk_budget.json"), {});
  const smallRoot = path.resolve(base, budget.smallAssetPersistence?.libraryPath || "build/media_library/small-assets");
  const localPaths = [
    entry.smallAssetPath && path.resolve(base, entry.smallAssetPath).startsWith(`${smallRoot}${path.sep}`) ? entry.smallAssetPath : null,
    isDeclaredOwnedPath(recipe.localFile, base) ? recipe.localFile : null,
    isDeclaredOwnedPath(entry.ownedRootFile, base) ? entry.ownedRootFile : null,
  ].filter(Boolean).map(file => path.resolve(base, file)).filter(file => file.startsWith(`${base}${path.sep}`));
  const local = localPaths.find(file => fs.existsSync(file));
  if (local) fs.copyFileSync(local, target);
  else {
    if (typeof fetcher !== "function") throw new Error(`media library provider ${recipe.provider || "unknown"} needs a re-fetch adapter`);
    await fetcher({...recipe}, target);
  }
  const actual = crypto.createHash("sha256").update(fs.readFileSync(target)).digest("hex");
  const expected = String(recipe.sha256 || entry.sourceSha256 || "").toLowerCase();
  if (expected && /^[a-f0-9]{64}$/.test(expected) && actual !== expected) {
    fs.rmSync(target, {force: true});
    throw new Error(`media library re-fetch hash mismatch for ${entry.id || "entry"}`);
  }
  return {file: target, sha256: actual, bytes: fs.statSync(target).size, provider: recipe.provider || null, providerId: recipe.providerId || null};
}
