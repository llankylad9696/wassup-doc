// Episode-to-episode reuse keeps metadata and safe re-fetch recipes in immutable records.
// Candidate bytes stay in transient episode storage; only explicitly allow-listed small assets
// use the separate disk-budget exception.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import os from "node:os";
import {probeGeometry} from "./lib/media_geometry.mjs";
import {renameWithRetry, sha256File} from "./lib/files.mjs";
import {redactPersistedSecrets} from "./lib/secret_redaction.mjs";
import {
  MEDIA_LIBRARY_INDEX_SCHEMA_VERSION,
  MEDIA_LIBRARY_INDEX_FILE,
  MEDIA_LIBRARY_LOCK_FILE,
  MEDIA_LIBRARY_RECORDS_DIR,
  canonicalRecordUrl,
  currentRightsState,
  isRegisteredMediaAdapter,
  libraryChannelId,
  mediaLibraryPolicy,
  sha256Canonical,
} from "./lib/media_library_contract.mjs";

/** Measure a library file once, at registration, and remember it on the entry. */
export function measureLibraryFile(absolute, mediaType) {
  const probe = probeGeometry(absolute);
  if (probe.error) return {width: null, height: null, duration: null, geometryError: probe.error};
  return {
    width: probe.width,
    height: probe.height,
    duration: mediaType === "video" && probe.durationSec > 0 ? probe.durationSec : null,
    geometryError: null,
  };
}

export const CANONICAL_ROOT = process.cwd();
export const LIBRARY_ROOT = path.join(CANONICAL_ROOT, "build", "media_library");
export const MEDIA_DIR = path.join(LIBRARY_ROOT, "small-assets");
const LEGACY_MEDIA_DIR = path.join(LIBRARY_ROOT, "media");
export const INDEX_FILE = path.join(CANONICAL_ROOT, MEDIA_LIBRARY_INDEX_FILE);
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function readJsonSafe(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function recordsDirectory(root = CANONICAL_ROOT) {
  const policy = mediaLibraryPolicy(root);
  const target = path.resolve(root, policy.recordsDirectory || MEDIA_LIBRARY_RECORDS_DIR);
  const base = path.resolve(root);
  if (target === base || !target.startsWith(`${base}${path.sep}`)) throw new Error("metadataLibrary.recordsDirectory must remain inside the channel project");
  return target;
}

function lockFile(root = CANONICAL_ROOT) {
  const policy = mediaLibraryPolicy(root);
  const target = path.resolve(root, policy.lockFile || MEDIA_LIBRARY_LOCK_FILE);
  const base = path.resolve(root);
  if (target === base || !target.startsWith(`${base}${path.sep}`)) throw new Error("metadataLibrary.lockFile must remain inside the channel project");
  return target;
}

function pointerRawSha256() {
  if (!fs.existsSync(INDEX_FILE)) return null;
  return crypto.createHash("sha256").update(fs.readFileSync(INDEX_FILE)).digest("hex");
}

function pointerBody(pointer) {
  const {indexSha256: ignored, ...body} = pointer;
  return body;
}

function rightsSnapshotHash(entries) {
  return sha256Canonical(entries.map(entry => ({id: entry.id, sourceSha256: entry.sourceSha256 || null, rightsValidation: entry.rightsValidation || null}))
    .sort((a, b) => a.id.localeCompare(b.id)));
}

function readV3Pointer(pointer) {
  const channelId = libraryChannelId(CANONICAL_ROOT);
  if (pointer.schemaVersion !== MEDIA_LIBRARY_INDEX_SCHEMA_VERSION || pointer.channelId !== channelId ||
      !Number.isSafeInteger(pointer.revision) || pointer.revision < 1 || !Array.isArray(pointer.records) ||
      !Array.isArray(pointer.entries) ||
      !/^[a-f0-9]{64}$/.test(String(pointer.indexSha256 || "")) || sha256Canonical(pointerBody(pointer)) !== pointer.indexSha256) {
    throw new Error("media library metadata index pointer is invalid or belongs to another channel");
  }
  const recordsRoot = recordsDirectory();
  const entries = [];
  const seen = new Set();
  let previousId = "";
  for (const [index, ref] of pointer.records.entries()) {
    if (!ref || typeof ref.id !== "string" || !ref.id || ref.id <= previousId || seen.has(ref.id) ||
        !/^[a-f0-9]{64}$/.test(String(ref.recordSha256 || ""))) {
      throw new Error(`media library pointer record ${index} is malformed or out of order`);
    }
    previousId = ref.id;
    seen.add(ref.id);
    const recordFile = path.join(recordsRoot, `${ref.recordSha256}.json`);
    let record;
    try { record = JSON.parse(fs.readFileSync(recordFile, "utf8")); }
    catch { throw new Error(`media library pointer references a missing or invalid metadata record: ${ref.recordSha256}`); }
    if (record.channelId !== channelId || record.entry?.id !== ref.id || sha256Canonical(record) !== ref.recordSha256) {
      throw new Error(`media library metadata record failed its channel/content hash check: ${ref.recordSha256}`);
    }
    entries.push({...record.entry, recordSha256: ref.recordSha256});
  }
  if (pointer.rightsSnapshotSha256 !== rightsSnapshotHash(entries)) throw new Error("media library rights snapshot hash does not match its immutable records");
  if (sha256Canonical(pointer.entries) !== sha256Canonical(entries)) throw new Error("media library index metadata does not match its immutable records");
  return {
    schemaVersion: MEDIA_LIBRARY_INDEX_SCHEMA_VERSION,
    channelId,
    revision: pointer.revision,
    indexSha256: pointer.indexSha256,
    rightsSnapshotSha256: pointer.rightsSnapshotSha256,
    records: pointer.records,
    entries,
  };
}

function readIndexSnapshot() {
  if (!fs.existsSync(INDEX_FILE)) return {schemaVersion: MEDIA_LIBRARY_INDEX_SCHEMA_VERSION, entries: [], revision: 0, channelId: libraryChannelId(CANONICAL_ROOT), rawSha256: null};
  // Parse and hash ONE read: re-reading the file for the hash let a writer publishing in between make the
  // compare-and-swap expect the newer pointer while entries came from the older one (lost update, 2026-10-04).
  let raw, bytes;
  try { bytes = fs.readFileSync(INDEX_FILE); raw = JSON.parse(bytes.toString("utf8")); }
  catch { throw new Error("media library index is malformed"); }
  const rawSha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  if (raw.schemaVersion === MEDIA_LIBRARY_INDEX_SCHEMA_VERSION) return {...readV3Pointer(raw), rawSha256};
  // An empty schema-1 index (channels created before W103, e.g. titanic-works 2026-09-25) is an empty library, not a
  // corrupt one: S12 died on it after W103 shipped (2026-09-28). Non-empty schema-1 indexes still fail closed.
  const emptyV1 = raw.schemaVersion === 1 && Array.isArray(raw.entries) && raw.entries.length === 0;
  if ((raw.schemaVersion === 2 || emptyV1) && Array.isArray(raw.entries)) {
    return {...raw, entries: raw.entries, revision: 0, channelId: libraryChannelId(CANONICAL_ROOT), rawSha256, legacy: true};
  }
  throw new Error("media library index schema is unsupported");
}

function ownerAlive(lock) {
  if (!Number.isInteger(lock?.pid) || lock.host !== os.hostname()) return true;
  try { process.kill(lock.pid, 0); return true; }
  catch (error) { return error?.code !== "ESRCH"; }
}

function withIndexLock(action) {
  const file = lockFile();
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const token = crypto.randomUUID();
  const owner = {pid: process.pid, host: os.hostname(), token, createdAt: new Date().toISOString()};
  let acquired = false;
  const ownerFile = path.join(file, "owner.json");
  // A directory creation is the atomic claim. Unlike an open(wx) file removed at release, the
  // directory remains present until the owner has finished the read-modify-write transaction, so
  // Windows delete-pending behavior cannot let a second writer enter during lock-file deletion.
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    let created = false;
    try {
      fs.mkdirSync(file);
      created = true;
      fs.writeFileSync(ownerFile, `${JSON.stringify(owner)}\n`, {flag: "wx"});
      acquired = true;
      break;
    } catch (error) {
      if (created) {
        try { fs.rmSync(file, {recursive: true, force: true}); } catch {}
        // The prior owner's lock directory or owner.json can still be delete-pending on Windows
        // (EPERM/EACCES/EBUSY/EEXIST, or ENOENT inside a directory being removed): contention, so retry.
        if (["EPERM", "EACCES", "EBUSY", "EEXIST", "ENOENT"].includes(error?.code)) { sleep(10); continue; }
        throw error;
      }
      if (error?.code === "EEXIST" || error?.code === "ENOTDIR" || ["EPERM", "EACCES", "EBUSY"].includes(error?.code)) {
        // Read both layouts so an interrupted upgrade can still wait for or recover the old file lock.
        let current = null;
        let stat = null;
        try {
          stat = fs.statSync(file);
          current = stat.isDirectory() ? readJsonSafe(path.join(file, "owner.json"), null) : readJsonSafe(file, null);
        } catch {}
        let stale = false;
        try { stale = !current ? Date.now() - stat.mtimeMs > 30000 : !ownerAlive(current); } catch {}
        if (stale) { try { fs.rmSync(file, {recursive: true, force: true}); } catch {} continue; }
        sleep(10);
        continue;
      }
      throw error;
    }
  }
  if (!acquired) throw new Error("timed out waiting for the media library metadata index lock");
  try { return action(); }
  finally {
    const current = readJsonSafe(ownerFile, null);
    if (current?.token === token) {
      try { fs.unlinkSync(ownerFile); } catch (error) { if (error?.code !== "ENOENT") throw error; }
      fs.rmdirSync(file);
    }
  }
}

function cleanMetadata(value, depth = 0) {
  if (depth > 8) return null;
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    if (/^data:/i.test(value) || value.length > 4096) return "[omitted]";
    return value.replace(/https?:\/\/[^\s"'<>]+/gi, match => {
      const safe = canonicalRecordUrl(match.replace(/[),.;]+$/, ""));
      return safe || "[omitted-url]";
    });
  }
  if (Array.isArray(value)) return value.slice(0, 128).map(child => cleanMetadata(child, depth + 1));
  if (typeof value !== "object") return null;
  const denied = /(?:source.?url|download|signed|cookie|credential|authorization|token|secret|local.?file|local.?path|media.?bytes|thumbnail|preview|binary|^file$|^path$)/i;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !denied.test(key))
    .slice(0, 128)
    .map(([key, child]) => [key.slice(0, 128), cleanMetadata(child, depth + 1)]));
}

function canonicalRecipe({provider, providerId, recordUrl, sourceSha256}) {
  const adapterId = String(provider || "").trim().toLowerCase();
  const providerItemId = providerId == null ? "" : String(providerId).trim();
  const canonicalUrl = canonicalRecordUrl(recordUrl);
  if (!canonicalUrl || !providerItemId || !isRegisteredMediaAdapter(adapterId, CANONICAL_ROOT)) return null;
  return {
    adapterId,
    providerItemId,
    recordUrl: canonicalUrl,
    // Compatibility names are consumed by the legacy S12 re-fetch adapter; both are stable IDs.
    provider: adapterId,
    providerId: providerItemId,
    sha256: sourceSha256,
  };
}

function hasRefetchRecipe(value) {
  return Boolean(value && typeof value === "object" && value.adapterId && value.providerItemId &&
    canonicalRecordUrl(value.recordUrl) && /^[a-f0-9]{64}$/.test(String(value.sha256 || "")));
}

function metadataRecord(entry) {
  const safeEntry = redactPersistedSecrets(cleanMetadata(entry));
  delete safeEntry.recordSha256;
  delete safeEntry.localFile;
  delete safeEntry.ownedRootFile;
  delete safeEntry.sourceUrl;
  delete safeEntry.downloadLocation;
  if (!hasRefetchRecipe(safeEntry.refetchRecipe)) safeEntry.refetchRecipe = null;
  return {channelId: libraryChannelId(CANONICAL_ROOT), entry: safeEntry};
}

function writeImmutableRecord(entry) {
  const record = metadataRecord(entry);
  const encoded = `${JSON.stringify(record, null, 2)}\n`;
  const policy = mediaLibraryPolicy(CANONICAL_ROOT);
  if (Buffer.byteLength(encoded) > policy.maxRecordBytes) throw new Error(`media library metadata record exceeds ${policy.maxRecordBytes} bytes`);
  const recordSha256 = sha256Canonical(record);
  const directory = recordsDirectory();
  fs.mkdirSync(directory, {recursive: true});
  const file = path.join(directory, `${recordSha256}.json`);
  if (fs.existsSync(file)) {
    const old = JSON.parse(fs.readFileSync(file, "utf8"));
    if (sha256Canonical(old) !== recordSha256 || JSON.stringify(old) !== JSON.stringify(record)) throw new Error(`immutable media library record collision: ${recordSha256}`);
    return recordSha256;
  }
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, encoded, {flag: "wx"});
  renameWithRetry(temp, file, {removeSourceOnFailure: true});
  return recordSha256;
}

function atomicWritePointer(pointer) {
  const temp = `${INDEX_FILE}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.mkdirSync(path.dirname(INDEX_FILE), {recursive: true});
  fs.writeFileSync(temp, `${JSON.stringify(pointer, null, 2)}\n`, {flag: "wx"});
  renameWithRetry(temp, INDEX_FILE, {removeSourceOnFailure: true});
}

function revisionClaimFile(revision) {
  return `${INDEX_FILE}.revision-${revision}.claim`;
}

function claimRevision(revision) {
  const claim = revisionClaimFile(revision);
  const temp = `${claim}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({pid: process.pid, host: os.hostname(), token: crypto.randomUUID()}), {flag: "wx"});
  try {
    try {
      fs.linkSync(temp, claim);
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      const owner = readJsonSafe(claim, null);
      if (ownerAlive(owner)) throw new Error("media library pointer compare-and-swap failed; immutable records left for rebuild");
      fs.rmSync(claim, {force: true});
      try { fs.linkSync(temp, claim); }
      catch (retryError) {
        if (retryError?.code === "EEXIST") throw new Error("media library pointer compare-and-swap failed; immutable records left for rebuild");
        throw retryError;
      }
    }
  } finally {
    fs.rmSync(temp, {force: true});
  }
  return claim;
}

function publishIndex(entries, previous) {
  const expectedRawSha256 = previous.rawSha256;
  const refs = entries.map(entry => ({id: entry.id, recordSha256: writeImmutableRecord(entry)}))
    .sort((a, b) => a.id.localeCompare(b.id));
  const recordEntries = refs.map(ref => {
    const record = JSON.parse(fs.readFileSync(path.join(recordsDirectory(), `${ref.recordSha256}.json`), "utf8"));
    return {...record.entry, recordSha256: ref.recordSha256};
  });
  const body = {
    schemaVersion: MEDIA_LIBRARY_INDEX_SCHEMA_VERSION,
    channelId: libraryChannelId(CANONICAL_ROOT),
    revision: Number(previous.revision || 0) + 1,
    parentIndexSha256: previous.indexSha256 || expectedRawSha256 || null,
    rightsSnapshotSha256: rightsSnapshotHash(recordEntries),
    records: refs,
    entries: recordEntries,
  };
  const pointer = {...body, indexSha256: sha256Canonical(body)};
  const claim = revisionClaimFile(pointer.revision);
  let claimed = false;
  try {
    if (pointerRawSha256() !== expectedRawSha256) throw new Error("media library pointer compare-and-swap failed; immutable records left for rebuild");
    claimRevision(pointer.revision);
    claimed = true;
    // The exclusive revision claim makes this compare-and-publish sequence linearizable even if
    // Windows briefly allows two writers past the delete-pending index lock.
    if (pointerRawSha256() !== expectedRawSha256) throw new Error("media library pointer compare-and-swap failed; immutable records left for rebuild");
    atomicWritePointer(pointer);
  } finally {
    if (claimed) fs.rmSync(claim, {force: true});
  }
  return readIndexSnapshot();
}

const CAS_CONFLICT = "media library pointer compare-and-swap failed";
// The lock serialises writers, but Windows delete-pending lock files can briefly let two writers overlap. The
// pointer compare-and-swap still prevents a lost update; on a conflict, re-read and re-apply (bounded) instead
// of failing the registration (seen under parallel load, 2026-09-28).
function updateEntries(mutator) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return withIndexLock(() => {
        const current = readIndexSnapshot();
        const entries = current.entries.map(entry => ({...entry}));
        const result = mutator(entries, current);
        return {result, index: publishIndex(entries, current)};
      });
    } catch (error) {
      if (attempt >= 20 || !String(error?.message || "").startsWith(CAS_CONFLICT)) throw error;
      sleep(10 * attempt);
    }
  }
}

function scanImmutableRecords() {
  const directory = recordsDirectory();
  if (!fs.existsSync(directory)) return [];
  const channelId = libraryChannelId(CANONICAL_ROOT);
  const newest = new Map();
  for (const name of fs.readdirSync(directory).filter(value => value.endsWith(".json")).sort()) {
    const match = name.match(/^([a-f0-9]{64})\.json$/);
    if (!match) throw new Error(`unexpected file in media library metadata records: ${name}`);
    let record;
    try { record = JSON.parse(fs.readFileSync(path.join(directory, name), "utf8")); }
    catch { throw new Error(`immutable media library record is malformed: ${name}`); }
    const actual = sha256Canonical(record);
    if (actual !== match[1] || record.channelId !== channelId || typeof record.entry?.id !== "string") {
      throw new Error(`immutable media library record failed its hash or channel check: ${name}`);
    }
    const prior = newest.get(record.entry.id);
    const revision = String(record.entry.updatedAt || record.entry.addedAt || "");
    const priorRevision = String(prior?.entry.updatedAt || prior?.entry.addedAt || "");
    if (!prior || revision > priorRevision || (revision === priorRevision && actual > prior.recordSha256)) newest.set(record.entry.id, {entry: record.entry, recordSha256: actual});
  }
  return [...newest.values()].map(row => ({...row.entry, recordSha256: row.recordSha256})).sort((a, b) => a.id.localeCompare(b.id));
}

/** Rebuild a stale/missing pointer from immutable metadata records, recovering committed orphans. */
export function rebuildMetadataIndex() {
  return withIndexLock(() => {
    let previous;
    try {
      previous = readIndexSnapshot();
      if (!previous.legacy && previous.revision > 0) return previous;
    } catch {
      previous = {schemaVersion: MEDIA_LIBRARY_INDEX_SCHEMA_VERSION, entries: [], revision: 0, channelId: libraryChannelId(CANONICAL_ROOT), rawSha256: pointerRawSha256()};
    }
    const entries = previous.legacy ? previous.entries : scanImmutableRecords();
    if (previous.legacy && entries.length) {
      // Imported local paths and direct media URLs are deliberately not carried into the new index.
      for (const entry of entries) {
        delete entry.localFile;
        delete entry.ownedRootFile;
        delete entry.sourceUrl;
        delete entry.downloadLocation;
        entry.refetchRecipe = canonicalRecipe({provider: entry.provider, providerId: entry.providerId, recordUrl: entry.recordUrl, sourceSha256: entry.sourceSha256 || entry.fileSha256}) || null;
        entry.rightsValidation ||= {status: "unknown", sourceReachable: false, reason: "legacy-rights-not-revalidated"};
      }
    }
    return publishIndex(entries, previous);
  });
}

export function loadIndex({rebuild = false} = {}) {
  if (fs.existsSync(LEGACY_MEDIA_DIR)) fs.rmSync(LEGACY_MEDIA_DIR, {recursive: true, force: true});
  if (rebuild) return rebuildMetadataIndex();
  return readIndexSnapshot();
}

/** Build the canonical S10 input from the current immutable library index without refreshing or inventing rights. */
export function createRightsSnapshotFromIndex(index = loadIndex()) {
  if (!index || !Array.isArray(index.entries) || typeof index.channelId !== "string" || !/^[a-f0-9]{64}$/i.test(String(index.indexSha256 || ""))) {
    throw new Error("cannot create a rights snapshot from an invalid or unbound media library index");
  }
  return {
    schemaVersion: 1,
    channelId: index.channelId,
    sourceIndexSha256: index.indexSha256,
    entries: index.entries.map(entry => {
      if (!entry || typeof entry.id !== "string" || !entry.id) throw new Error("media library index contains an entry without an id");
      const rights = entry.rightsValidation || {};
      return {
        id: entry.id,
        sourceReachable: rights.sourceReachable === true,
        status: rights.status || "unknown",
        rightsRecordUrl: rights.rightsRecordUrl || null,
        checkedAt: rights.checkedAt || null,
        recheckAt: rights.recheckAt || null,
        expiresAt: rights.expiresAt ?? null,
        evidenceSha256: rights.evidenceSha256 || null,
        sourceContentSha256: rights.sourceContentSha256 || null,
      };
    }),
  };
}

// Same generic-word exclusion idea as provider_clients.mjs's relevanceTerms(): anchor matching
// on real subject nouns, not framing/scene words that are shared by every query.
const STOPWORDS = new Set([
  "close", "up", "shot", "shots", "view", "photo", "photos", "image", "images", "video", "videos",
  "kitchen", "pantry", "home", "jar", "jars", "bottle", "bottles", "tin", "tins", "bowl", "bowls",
  "container", "containers", "texture", "background", "closeup", "clean", "plating", "hand", "hands",
  "holding", "pouring", "scene", "setting", "indoor", "indoors", "table", "counter", "surface",
  "macro", "footage", "clip", "clips", "stock", "product", "products", "food", "foods", "fresh",
  "item", "beat", "the", "and", "for", "with", "that", "this", "from",
]);

export function tagsFor(text) {
  return [...new Set(String(text || "").toLowerCase().split(/[^a-z0-9]+/).filter(term => term.length >= 4 && !STOPWORDS.has(term)))];
}

function metadataRow(record) {
  return {
    id: record.id,
    fileSha256: record.fileSha256,
    sourceSha256: record.sourceSha256 || record.refetchRecipe?.sha256 || null,
    mediaType: record.mediaType,
    provider: record.provider ?? null,
    providerId: record.providerId ?? record.refetchRecipe?.providerId ?? null,
    sourceUrl: record.refetchRecipe?.recordUrl || record.recordUrl || null,
    recordUrl: record.refetchRecipe?.recordUrl || record.recordUrl || null,
    refetchRecipe: hasRefetchRecipe(record.refetchRecipe) ? record.refetchRecipe : null,
    smallAssetPath: record.smallAssetPath || null,
    assetClass: record.assetClass || null,
    subjectTags: record.subjectTags || [],
    mustShow: record.mustShow || [],
    intendedUse: record.intendedUse || "",
    license: record.license || null,
    rightsEvidence: record.rightsEvidence || null,
    rightsEvidenceSha256: record.rightsEvidenceSha256 || null,
    rightsStatus: record.rightsStatus || null,
    attribution: record.attribution || "",
    width: record.width ?? null,
    height: record.height ?? null,
    duration: record.duration ?? null,
  };
}

export function metadataInventory(index = loadIndex(), {requireCurrentRights = false, now = Date.now()} = {}) {
  if (!Array.isArray(index?.entries)) throw new Error("media library index entries must be an array");
  const policy = mediaLibraryPolicy(CANONICAL_ROOT);
  const included = index.entries.filter(record => {
    if (!record.id || !record.fileSha256 || !hasRefetchRecipe(record.refetchRecipe)) return false;
    if (requireCurrentRights && !currentRightsState(record, {now, maxAgeHours: policy.rightsMaxAgeHours}).available) return false;
    return true;
  });
  return included.map(record => {
    const row = metadataRow(record);
    if (requireCurrentRights) Object.assign(row, {
      recordSha256: record.recordSha256,
      rightsValidation: record.rightsValidation,
      rightsSnapshotSha256: index.rightsSnapshotSha256,
    });
    return row;
  });
}

// Score a library entry against a requested beat's tags/mustShow/mediaType. This remains a
// ranking hint; exact-use review and current rights checks stay downstream.
export function findMatches({tags = [], mustShow = [], mediaType}, {minScore = 2, limit = 5, requireCurrentRights = false, now = Date.now()} = {}) {
  const index = loadIndex();
  const policy = mediaLibraryPolicy(CANONICAL_ROOT);
  const wantTags = new Set(tags);
  const mustShowTags = new Set(mustShow.flatMap(tagsFor));
  const scored = [];
  for (const entry of index.entries) {
    if (mediaType && entry.mediaType !== mediaType) continue;
    if (!hasRefetchRecipe(entry.refetchRecipe)) continue;
    if (requireCurrentRights && !currentRightsState(entry, {now, maxAgeHours: policy.rightsMaxAgeHours}).available) continue;
    const entryTags = new Set(entry.subjectTags || []);
    let score = 0;
    for (const tag of wantTags) if (entryTags.has(tag)) score += 1;
    for (const tag of mustShowTags) if (entryTags.has(tag)) score += 2;
    if (score >= minScore) scored.push({...entry, matchScore: score});
  }
  scored.sort((a, b) => b.matchScore - a.matchScore || a.id.localeCompare(b.id));
  return scored.slice(0, limit);
}

function smallAssetTarget(assetClass, mediaType, byteSize, fileHash, extension) {
  if (assetClass == null) return null;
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
      if (row.isDirectory() && !row.isSymbolicLink()) collectTree(child);
      else if (row.isFile()) persistedFiles.set(path.resolve(child).toLowerCase(), fs.statSync(child).size);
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
  const existingPath = path.join(smallDir, `${fileHash}${extension}`);
  if (existingBytes + (fs.existsSync(existingPath) ? 0 : byteSize) > maxTotalBytes) throw new Error(`media_library refuses asset; total small-asset cap ${maxTotalBytes} bytes would be exceeded`);
  fs.mkdirSync(smallDir, {recursive: true});
  return {directory: smallDir, existingPath};
}

// S16 registration stores the applied content hash and a safe re-fetch recipe. It never copies
// candidate bytes into the persistent metadata library.
export function registerEntry({
  sourceFile, provider, providerId, recordUrl, license, mediaType,
  beatId, allocationId, intendedUse, mustShow = [], verifiedContent, storyFunction = null,
  addedFromProject, addedFromEpisode, sourceUrl = "", sourceSha256 = null,
  rightsEvidence = null, rightsStatus = null, attribution = "", assetClass = null,
  downloadLocation = "",
}) {
  if (!fs.existsSync(sourceFile)) throw new Error(`media_library.registerEntry: source file missing: ${sourceFile}`);
  const fileHash = sha256File(sourceFile);
  const byteSize = fs.statSync(sourceFile).size;
  const recipeSha = /^[a-f0-9]{64}$/i.test(String(sourceSha256 || "")) ? String(sourceSha256).toLowerCase() : fileHash;
  const recipe = canonicalRecipe({provider, providerId, recordUrl, sourceSha256: recipeSha});
  let smallAssetPath = null;
  if (assetClass != null) {
    if (addedFromEpisode) throw new Error("episode candidate bytes cannot use persistent small-asset storage");
    const destination = smallAssetTarget(assetClass, mediaType, byteSize, fileHash, path.extname(sourceFile));
    const existingPath = destination.existingPath;
    if (!fs.existsSync(existingPath)) fs.copyFileSync(sourceFile, existingPath);
    smallAssetPath = path.relative(CANONICAL_ROOT, existingPath).replaceAll("\\", "/");
  }
  const safeRightsEvidence = rightsEvidence == null ? null : redactPersistedSecrets(cleanMetadata(rightsEvidence));
  const rightsEvidenceSha256 = safeRightsEvidence == null ? null : sha256Canonical(safeRightsEvidence);
  const newSubjectTags = [...new Set([...tagsFor(beatId), ...tagsFor(allocationId), ...tagsFor(intendedUse), ...mustShow.flatMap(tagsFor)])];
  const id = `library:${fileHash.slice(0, 16)}`;
  const {result: saved} = updateEntries(entries => {
    const existing = entries.find(entry => entry.id === id);
    if (existing) {
      existing.timesReused = Number(existing.timesReused || 0) + 1;
      existing.subjectTags = [...new Set([...(existing.subjectTags || []), ...newSubjectTags])];
      existing.mustShow = [...new Set([...(existing.mustShow || []), ...mustShow.map(value => String(value))])];
      existing.refetchRecipe ||= recipe;
      existing.sourceSha256 ||= recipeSha;
      existing.rightsEvidence ||= safeRightsEvidence;
      existing.rightsEvidenceSha256 ||= rightsEvidenceSha256;
      existing.rightsStatus ||= rightsStatus;
      existing.license ||= license || "review-required";
      existing.attribution ||= String(attribution || "");
      if (smallAssetPath) { existing.smallAssetPath = smallAssetPath; existing.assetClass = assetClass; }
      existing.updatedAt = new Date().toISOString();
      return {...existing};
    }
    const entry = {
      id,
      fileSha256: fileHash,
      sourceSha256: recipeSha,
      refetchRecipe: recipe,
      ...(smallAssetPath ? {smallAssetPath, assetClass} : {}),
      provider: provider || null,
      providerId: providerId == null ? null : String(providerId),
      recordUrl: canonicalRecordUrl(recordUrl),
      license: license || "review-required",
      rightsEvidence: safeRightsEvidence,
      rightsEvidenceSha256,
      rightsStatus: rightsStatus || null,
      rightsValidation: {status: "unknown", sourceReachable: false, reason: "not-revalidated"},
      attribution: String(attribution || ""),
      mediaType,
      subjectTags: newSubjectTags,
      mustShow: mustShow.map(value => String(value)),
      intendedUse: String(intendedUse || ""),
      verifiedContent: String(verifiedContent || ""),
      storyFunction: storyFunction == null ? null : String(storyFunction),
      addedFromProject: addedFromProject || "unknown",
      addedFromEpisode: addedFromEpisode || "unknown",
      addedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      timesReused: 0,
      lastUsedAt: null,
      bytes: byteSize,
      ...measureLibraryFile(sourceFile, mediaType),
    };
    entries.push(entry);
    return {...entry};
  });
  return saved;
}

export function recordReuse(id) {
  const {result: updated} = updateEntries(entries => {
    const entry = entries.find(row => row.id === id);
    if (!entry) return null;
    entry.timesReused = Number(entry.timesReused || 0) + 1;
    entry.lastUsedAt = new Date().toISOString();
    entry.updatedAt = entry.lastUsedAt;
    return {...entry};
  });
  return updated;
}

/** Remove a rejected record; immutable history remains harmless and recoverable. */
export function removeEntry(id, reason) {
  const {result: removed} = updateEntries(entries => {
    const at = entries.findIndex(row => row.id === id);
    if (at < 0) return null;
    return entries.splice(at, 1)[0];
  });
  if (!removed) return false;
  const absolute = removed.smallAssetPath ? path.resolve(CANONICAL_ROOT, removed.smallAssetPath) : null;
  if (absolute && absolute.startsWith(`${MEDIA_DIR}${path.sep}`) && fs.existsSync(absolute)) fs.rmSync(absolute, {force: true});
  return {removed, reason: reason || null};
}

function updateRightsEntry(id, rightsValidation) {
  const {result: updated} = updateEntries(entries => {
    const entry = entries.find(row => row.id === id);
    if (!entry) throw new Error(`media library rights record is missing: ${id}`);
    entry.rightsValidation = rightsValidation;
    entry.updatedAt = new Date().toISOString();
    return {...entry};
  });
  return updated;
}

function rightsValidationFromSnapshot(entry, snapshot, instant) {
  const checkedAt = snapshot?.checkedAt || instant.toISOString();
  const checkedMs = Date.parse(checkedAt);
  const recheckAt = snapshot?.recheckAt || "";
  const expiresAt = snapshot?.expiresAt ?? null;
  const evidenceSha256 = /^[a-f0-9]{64}$/.test(String(snapshot?.evidenceSha256 || ""))
    ? String(snapshot.evidenceSha256)
    : snapshot?.evidence == null ? null : sha256Canonical(redactPersistedSecrets(cleanMetadata(snapshot.evidence)));
  const sourceContentSha256 = String(snapshot?.sourceContentSha256 || "").toLowerCase();
  let status = String(snapshot?.status || "unknown").toLowerCase();
  let reason = null;
  const rightsRecordUrl = canonicalRecordUrl(snapshot?.rightsRecordUrl);
  if (snapshot?.sourceReachable !== true) { status = "unavailable"; reason = "rights-source-unreachable"; }
  else if (!rightsRecordUrl) { status = "unavailable"; reason = "rights-record-url-invalid"; }
  else if (!hasRefetchRecipe(entry.refetchRecipe) || !isRegisteredMediaAdapter(entry.refetchRecipe.adapterId, CANONICAL_ROOT)) { status = "unavailable"; reason = "refetch-adapter-unavailable"; }
  else if (sourceContentSha256 !== String(entry.sourceSha256 || "").toLowerCase()) { status = "unavailable"; reason = "source-hash-drift"; }
  else if (expiresAt != null && (!Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= instant.getTime())) { status = "expired"; reason = "rights-expired"; }
  else if (!Number.isFinite(checkedMs) || checkedMs > instant.getTime() || !Number.isFinite(Date.parse(recheckAt)) || Date.parse(recheckAt) <= instant.getTime() ||
      instant.getTime() - checkedMs > mediaLibraryPolicy(CANONICAL_ROOT).rightsMaxAgeHours * 60 * 60 * 1000) { status = "unavailable"; reason = "rights-check-stale"; }
  else if (!/^[a-f0-9]{64}$/.test(String(evidenceSha256 || ""))) { status = "unavailable"; reason = "rights-evidence-missing"; }
  else if (!currentRightsState({sourceSha256: entry.sourceSha256, rightsValidation: {status, sourceReachable: true, rightsRecordUrl, checkedAt, recheckAt, expiresAt, evidenceSha256, sourceContentSha256}}, {now: instant.getTime(), maxAgeHours: mediaLibraryPolicy(CANONICAL_ROOT).rightsMaxAgeHours}).available) {
    status = "unavailable";
    reason = "rights-check-invalid";
  }
  return {
    status,
    sourceReachable: snapshot?.sourceReachable === true,
    rightsRecordUrl,
    checkedAt: Number.isFinite(checkedMs) ? new Date(checkedMs).toISOString() : instant.toISOString(),
    recheckAt: Number.isFinite(Date.parse(recheckAt)) ? new Date(recheckAt).toISOString() : null,
    expiresAt: expiresAt == null ? null : Number.isFinite(Date.parse(expiresAt)) ? new Date(expiresAt).toISOString() : String(expiresAt),
    evidenceSha256,
    sourceContentSha256: /^[a-f0-9]{64}$/.test(sourceContentSha256) ? sourceContentSha256 : null,
    ...(reason ? {reason} : {}),
  };
}

/** Bind a current publisher/rights check; unreachable, stale, expired, or changed bytes stay unavailable. */
export function revalidateLibraryRights(id, snapshot, {now = new Date()} = {}) {
  const instant = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(instant.getTime())) throw new TypeError("rights validation time is invalid");
  let updated;
  const {index} = updateEntries((entries, current) => {
    const entry = entries.find(row => row.id === id);
    if (!entry) throw new Error(`media library entry is missing: ${id}`);
    const validation = rightsValidationFromSnapshot(entry, snapshot, instant);
    entry.rightsValidation = validation;
    entry.updatedAt = instant.toISOString();
    updated = {...entry};
    return true;
  });
  return {entry: updated, ...currentRightsState(updated, {now: instant.getTime(), maxAgeHours: mediaLibraryPolicy(CANONICAL_ROOT).rightsMaxAgeHours}), rightsSnapshotSha256: index.rightsSnapshotSha256};
}

/** Apply a hash-bound current-rights snapshot; every referenced library row must exist. */
export function applyRightsSnapshot(snapshot, {now = new Date()} = {}) {
  const current = loadIndex();
  if (snapshot?.schemaVersion !== 1 || snapshot.channelId !== current.channelId ||
      snapshot.sourceIndexSha256 !== current.indexSha256 || !Array.isArray(snapshot.entries) || snapshot.entries.length !== current.entries.length) {
    throw new Error("media library rights snapshot is missing, stale, or belongs to another channel");
  }
  const ids = new Set();
  for (const row of snapshot.entries) {
    if (!row || typeof row.id !== "string" || ids.has(row.id) || !current.entries.some(entry => entry.id === row.id)) throw new Error("media library rights snapshot contains an invalid, duplicate, or unknown entry id");
    ids.add(row.id);
  }
  const instant = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(instant.getTime())) throw new TypeError("rights validation time is invalid");
  const byId = new Map(snapshot.entries.map(row => [row.id, row]));
  const {index: refreshed} = updateEntries((entries, lockedCurrent) => {
    if (lockedCurrent.indexSha256 !== snapshot.sourceIndexSha256) throw new Error("media library rights snapshot compare-and-swap failed; rebuild from the current index");
    for (const entry of entries) {
      entry.rightsValidation = rightsValidationFromSnapshot(entry, byId.get(entry.id), instant);
      entry.updatedAt = instant.toISOString();
    }
    return true;
  });
  return {channelId: refreshed.channelId, indexSha256: refreshed.indexSha256, rightsSnapshotSha256: refreshed.rightsSnapshotSha256, count: snapshot.entries.length};
}

/** Materialize a saved safe recipe into transient episode storage and verify current bytes. */
export async function refetchLibraryEntry(entry, {destination, root = CANONICAL_ROOT, fetcher, requireCurrentRights = false, rightsVerifier} = {}) {
  const base = path.resolve(root), target = path.resolve(base, destination || "");
  if (!destination || target === base || !target.startsWith(`${base}${path.sep}`)) throw new Error("media library re-fetch destination must remain inside the project");
  const recipe = entry?.refetchRecipe;
  if (!hasRefetchRecipe(recipe)) throw new Error("media library entry has no registered safe re-fetch recipe");
  if (requireCurrentRights) {
    if (typeof rightsVerifier !== "function") throw new Error("current rights revalidation adapter is required before re-fetch");
    const checked = await rightsVerifier({...recipe});
    const verdict = revalidateLibraryRights(entry.id, checked);
    if (!verdict.available) throw new Error(`media library entry unavailable after rights revalidation: ${verdict.reason}`);
  }
  fs.mkdirSync(path.dirname(target), {recursive: true});
  const budget = readJsonSafe(path.join(base, "build", "config", "disk_budget.json"), {});
  const smallRoot = path.resolve(base, budget.smallAssetPersistence?.libraryPath || "build/media_library/small-assets");
  const localPaths = requireCurrentRights ? [] : [
    entry.smallAssetPath && path.resolve(base, entry.smallAssetPath).startsWith(`${smallRoot}${path.sep}`) ? entry.smallAssetPath : null,
  ].filter(Boolean).map(file => path.resolve(base, file)).filter(file => file.startsWith(`${base}${path.sep}`));
  const local = localPaths.find(file => fs.existsSync(file));
  try {
    if (local) fs.copyFileSync(local, target);
    else {
      if (typeof fetcher !== "function") throw new Error(`media library adapter ${recipe.adapterId} needs a re-fetch handler`);
      await fetcher({...recipe}, target);
    }
  } catch (error) {
    if (requireCurrentRights && /(?:unreachable|not found|gone|rights)/i.test(String(error?.message || ""))) {
      updateRightsEntry(entry.id, {...entry.rightsValidation, status: "unavailable", sourceReachable: false, reason: "rights-source-unreachable", checkedAt: new Date().toISOString(), recheckAt: null});
    }
    throw error;
  }
  const actual = sha256File(target);
  const expected = String(recipe.sha256 || entry.sourceSha256 || "").toLowerCase();
  if (expected && /^[a-f0-9]{64}$/.test(expected) && actual !== expected) {
    fs.rmSync(target, {force: true});
    updateRightsEntry(entry.id, {...entry.rightsValidation, status: "unavailable", sourceReachable: true, reason: "source-hash-drift", checkedAt: new Date().toISOString(), recheckAt: null, sourceContentSha256: actual});
    throw new Error(`media library re-fetch hash mismatch for ${entry.id || "entry"}`);
  }
  return {file: target, sha256: actual, bytes: fs.statSync(target).size, provider: recipe.adapterId, providerId: recipe.providerItemId};
}
