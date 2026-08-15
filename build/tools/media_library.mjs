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
export const MEDIA_DIR = path.join(LIBRARY_ROOT, "media");
export const INDEX_FILE = path.join(LIBRARY_ROOT, "index.json");
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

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
  // apply-selections can register many assets in one process. A process-only temp path was
  // reused for every index flush, allowing Defender/indexers to collide with the next rename on
  // Windows. Use a per-call name and absorb only a short bounded window of transient rename
  // errors; never fall back to a direct write that could truncate the shared ledger.
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  let lastError = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    try { fs.renameSync(temp, file); return; }
    catch (error) {
      lastError = error;
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(error?.code) || attempt === 4) break;
      sleep(25 * (attempt + 1));
    }
  }
  try { fs.rmSync(temp, { force: true }); } catch {}
  throw lastError;
}

export function loadIndex() {
  return readJsonSafe(INDEX_FILE, { schemaVersion: 1, entries: [] });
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
    if (!fs.existsSync(path.resolve(CANONICAL_ROOT, entry.localFile))) continue; // file gone -- do not offer a dangling reference
    const entryTags = new Set(entry.subjectTags || []);
    let score = 0;
    for (const tag of wantTags) if (entryTags.has(tag)) score += 1;
    for (const tag of mustShowTags) if (entryTags.has(tag)) score += 2; // mustShow overlap counts double
    if (score >= minScore) scored.push({ ...entry, matchScore: score });
  }
  scored.sort((a, b) => b.matchScore - a.matchScore);
  return scored.slice(0, limit);
}

// Copy a finalized, applied episode asset into the shared library and index it. Call only
// after applySelections() has genuinely committed the file (real review evidence, real
// attestation) -- this function does not itself verify anything, it remembers a verified fact.
export function registerEntry({
  sourceFile, provider, providerId, recordUrl, license, mediaType,
  beatId, allocationId, intendedUse, mustShow = [], verifiedContent, storyFunction = null,
  addedFromProject, addedFromEpisode,
}) {
  if (!fs.existsSync(sourceFile)) throw new Error(`media_library.registerEntry: source file missing: ${sourceFile}`);
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
  const fileHash = crypto.createHash("sha256").update(fs.readFileSync(sourceFile)).digest("hex");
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
    saveIndex(index);
    return existing;
  } // identical bytes already known
  const ext = path.extname(sourceFile) || "";
  const dest = path.join(MEDIA_DIR, `${fileHash.slice(0, 16)}${ext}`);
  if (!fs.existsSync(dest)) fs.copyFileSync(sourceFile, dest);
  const subjectTags = [...new Set([...tagsFor(beatId), ...tagsFor(allocationId), ...tagsFor(intendedUse), ...mustShow.flatMap(tagsFor)])];
  const entry = {
    id: `library:${fileHash.slice(0, 16)}`,
    fileSha256: fileHash,
    localFile: path.relative(CANONICAL_ROOT, dest),
    provider, providerId: providerId != null ? String(providerId) : null, recordUrl: recordUrl || "", license: license || "review-required",
    mediaType, subjectTags, mustShow, intendedUse: intendedUse || "", verifiedContent: verifiedContent || "", storyFunction,
    addedFromProject: addedFromProject || "unknown", addedFromEpisode: addedFromEpisode || "unknown",
    addedAt: new Date().toISOString(), timesReused: 0, lastUsedAt: null,
    ...measureLibraryFile(dest, mediaType),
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
  const absolute = path.resolve(CANONICAL_ROOT, entry.localFile);
  if (fs.existsSync(absolute)) fs.rmSync(absolute, { force: true });
  return { removed: entry, reason: reason || null };
}
