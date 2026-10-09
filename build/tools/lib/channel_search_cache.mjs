import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {VALIDATE_ONCE_CEILING_MS} from "./validate_once_policy.mjs";

const CACHE_RELATIVE = path.join("build", "runtime", "provider-search-cache");
const MAX_ENTRY_BYTES = 1_000_000;
const MAX_TOTAL_BYTES = 32 * 1024 * 1024;
const MAX_EVICTION_SCANS = 2_000;
// W454B5: identity-bound reuse up to the validate-once ceiling (DECISIONS "Revalidation"); archives keep 30 days.
const DEFAULT_TTLS = Object.freeze({archive: 30 * 24 * 60 * 60 * 1000, stock: VALIDATE_ONCE_CEILING_MS, default: VALIDATE_ONCE_CEILING_MS});
const OMIT_KEYS = new Set(["requestJson", "env", "telemetry", "signal", "abortSignal", "requestDeadlineMs", "cache", "cacheRoot"]);

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}

function stableSearchOptions(options = {}) {
  const clean = {};
  for (const [key, value] of Object.entries(options)) {
    if (OMIT_KEYS.has(key) || typeof value === "function" || value === undefined) continue;
    clean[key] = value;
  }
  return canonical(clean);
}

function realChannelRoot(root) {
  const resolved = path.resolve(root);
  const marker = path.join(resolved, "build", "channel_project.json");
  if (!fs.existsSync(marker)) return null;
  try {
    const doc = JSON.parse(fs.readFileSync(marker, "utf8"));
    return doc && (doc.slug || doc.channelId || doc.channel) ? resolved : null;
  } catch { return null; }
}

function cacheDirectory(root) {
  const channelRoot = realChannelRoot(root);
  if (!channelRoot) return null;
  const dir = path.resolve(channelRoot, CACHE_RELATIVE);
  if (path.dirname(dir) !== path.join(channelRoot, "build", "runtime")) throw new Error("channel provider-search cache path escaped runtime directory");
  for (const part of [path.join(channelRoot, "build"), path.join(channelRoot, "build", "runtime"), dir]) {
    try {
      const stat = fs.lstatSync(part);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("channel provider-search cache path contains a symlink or non-directory");
    } catch (error) { if (error?.code !== "ENOENT") throw error; }
  }
  return dir;
}

function safeJson(value) {
  if (value === null || typeof value === "boolean" || typeof value === "number") return true;
  if (typeof value === "string") {
    if (/^data:(?:image|audio|video)\//i.test(value)) return false;
    try {
      const url = new URL(value);
      if ([...url.searchParams.keys()].some(key => /^(?:key|api[_-]?key|token|access[_-]?token|auth|signature)$/i.test(key))) return false;
    } catch { /* ordinary metadata string */ }
    return true;
  }
  if (Array.isArray(value)) return value.every(safeJson);
  if (!value || typeof value !== "object" || Buffer.isBuffer(value) || ArrayBuffer.isView(value)) return false;
  return Object.entries(value).every(([key, child]) => !/^(?:buffer|bytes|binary|bodyBytes|mediaBytes)$/i.test(key) && !/(?:secret|token|authorization|api[_-]?key|password)/i.test(key) && safeJson(child));
}

function providerTtl(providerClass, ttlByClass = {}) {
  const ttl = Number(ttlByClass[providerClass] ?? DEFAULT_TTLS[providerClass] ?? DEFAULT_TTLS.default);
  if (!Number.isFinite(ttl) || ttl < 0) throw new TypeError("channel search cache TTL must be a non-negative finite number");
  return ttl;
}

function identityFile(identity) {
  const canonicalIdentity = canonical(identity);
  const digest = crypto.createHash("sha256").update(JSON.stringify(canonicalIdentity)).digest("hex");
  return {digest, canonicalIdentity};
}

function evictToBudget(dir, {maxBytes = MAX_TOTAL_BYTES, maxScans = MAX_EVICTION_SCANS} = {}) {
  let entries;
  try { entries = fs.readdirSync(dir, {withFileTypes: true}).filter(item => item.isFile() && /^[a-f0-9]{64}\.json$/.test(item.name)); }
  catch { return {scanned: 0, evicted: 0, bytes: 0, bounded: false}; }
  const files = [];
  for (const entry of entries.slice(0, maxScans)) {
    try {
      const file = path.join(dir, entry.name), stat = fs.lstatSync(file);
      if (stat.isFile() && !stat.isSymbolicLink()) files.push({file, size: stat.size, accessed: stat.atimeMs});
    } catch { /* races are treated as absent */ }
  }
  let bytes = files.reduce((total, file) => total + file.size, 0), evicted = 0;
  files.sort((a, b) => a.accessed - b.accessed || a.file.localeCompare(b.file));
  for (const file of files) {
    if (bytes <= maxBytes) break;
    try { fs.unlinkSync(file.file); bytes -= file.size; evicted++; } catch { /* best effort; later writes still enforce entry cap */ }
  }
  return {scanned: files.length, evicted, bytes, bounded: entries.length > maxScans};
}

export function channelSearchCacheFile({root = process.cwd(), identity} = {}) {
  const dir = cacheDirectory(root);
  if (!dir) return null;
  const {digest} = identityFile(identity || {});
  return path.join(dir, `${digest}.json`);
}

export function readChannelSearchCache({root = process.cwd(), identity, providerClass = "default", ttlByClass, now = Date.now()} = {}) {
  const file = channelSearchCacheFile({root, identity});
  if (!file) return {hit: false, result: null};
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_ENTRY_BYTES) return {hit: false, result: null};
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    const age = Number(now) - Date.parse(doc.cachedAt || "");
    if (doc.schemaVersion !== 1 || doc.identitySha256 !== path.basename(file, ".json") || age < 0 || age > providerTtl(providerClass, ttlByClass) || !safeJson(doc.result)) return {hit: false, result: null};
    try { fs.utimesSync(file, new Date(Number(now)), new Date(Number(now))); } catch { /* cache hits do not depend on LRU bookkeeping */ }
    return {hit: true, result: doc.result};
  } catch { return {hit: false, result: null}; }
}

export function writeChannelSearchCache({root = process.cwd(), identity, result, providerClass = "default", ttlByClass, now = Date.now(), maxBytes = MAX_TOTAL_BYTES} = {}) {
  const file = channelSearchCacheFile({root, identity});
  if (!cacheableSearchResult(result)) return {stored: false, reason: "not-cacheable-result"};
  if (!file || !safeJson(result)) return {stored: false, reason: "not-channel-or-non-metadata"};
  const ttlMs = providerTtl(providerClass, ttlByClass);
  if (ttlMs === 0) return {stored: false, reason: "disabled"};
  const payload = JSON.stringify({schemaVersion: 1, identitySha256: path.basename(file, ".json"), cachedAt: new Date(Number(now)).toISOString(), result});
  if (Buffer.byteLength(payload, "utf8") > MAX_ENTRY_BYTES) return {stored: false, reason: "entry-size-limit"};
  const dir = path.dirname(file);
  fs.mkdirSync(dir, {recursive: true});
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("channel provider-search cache directory is not a real directory");
  const temporary = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(temporary, `${payload}\n`, {flag: "wx"});
    fs.renameSync(temporary, file);
  } finally {
    try { fs.unlinkSync(temporary); } catch { /* rename consumed the temp file */ }
  }
  return {stored: true, eviction: evictToBudget(dir, {maxBytes})};
}

export function cacheableSearchResult(result) {
  return Boolean(result) && typeof result === "object" && !Array.isArray(result) && !("error" in result) && result.ok !== false && result.partial !== true && result.truncated !== true && result.rateLimited !== true;
}

export function channelSearchCacheIdentity({providerId, adapterFingerprint, normalizedQuery, filters = {}, mediaType = ""} = {}) {
  if (!providerId || !adapterFingerprint || typeof normalizedQuery !== "string") throw new TypeError("channel search cache identity requires provider, adapter fingerprint, and normalized query");
  return canonical({schemaVersion: 1, providerId: String(providerId), adapterFingerprint: String(adapterFingerprint), normalizedQuery: normalizedQuery.trim().replace(/\s+/g, " ").toLocaleLowerCase("en"), mediaType: String(mediaType || ""), filters: stableSearchOptions(filters)});
}

export const CHANNEL_SEARCH_CACHE_LIMITS = Object.freeze({maxEntryBytes: MAX_ENTRY_BYTES, maxTotalBytes: MAX_TOTAL_BYTES, maxEvictionScans: MAX_EVICTION_SCANS});
