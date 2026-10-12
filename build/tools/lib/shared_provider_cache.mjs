import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {repositoryCacheDirectory} from "./verified_release_cache.mjs";
import {validateCandidateV2} from "./candidate_normalizer.mjs";

const HASH = /^[a-f0-9]{64}$/;
const stable = value => Array.isArray(value) ? `[${value.map(stable).join(",")}]` : value && typeof value === "object" ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}` : JSON.stringify(value);
const digest = value => crypto.createHash("sha256").update(stable(value)).digest("hex");

// All channel worktrees of one engine repository share its git common directory. Tests may
// supply an isolated directory; production never falls back to a channel-local cache.
function directory(root, override, create) {
  if (override) {
    const dir = path.resolve(override);
    if (create) fs.mkdirSync(dir, {recursive: true});
    const stat = fs.lstatSync(dir);
    return stat.isDirectory() && !stat.isSymbolicLink() ? dir : null;
  }
  try { return repositoryCacheDirectory(root, "provider_search", {create}); }
  catch { return null; }
}

export function sharedProviderCacheKey(identity) {
  if (!identity || typeof identity.providerId !== "string" || !HASH.test(identity.contractHash) ||
      !/^request-v1-[a-f0-9]{64}$/.test(identity.requestKey) || !HASH.test(identity.adapterHash) ||
      !HASH.test(identity.credentialHash) || !HASH.test(identity.corpusHash) ||
      (identity.cursor !== null && typeof identity.cursor !== "string" && !Number.isSafeInteger(identity.cursor))) return null;
  return digest({version: 1, ...identity});
}

export function readSharedProviderPage({root, cacheDir, identity, ttlMs, maxBytes, now = Date.now()} = {}) {
  const key = sharedProviderCacheKey(identity);
  if (!key || !Number.isFinite(ttlMs) || ttlMs <= 0 || !Number.isSafeInteger(maxBytes) || maxBytes < 1) return null;
  try {
    const dir = directory(root, cacheDir, false);
    if (!dir) return null;
    const file = path.join(dir, `${key}.json`), stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > maxBytes) return null;
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    const age = Number(now) - doc.savedAt;
    if (doc.schemaVersion !== 1 || doc.key !== key || stable(doc.identity) !== stable(identity) ||
        !Number.isFinite(age) || age < 0 || age > ttlMs || !HASH.test(String(doc.responseHash || "")) ||
        digest(doc.response) !== doc.responseHash || !Array.isArray(doc.response?.candidates) ||
        !HASH.test(String(doc.response?.rawResponseHash || "")) ||
        doc.response.candidates.some(candidate => validateCandidateV2(candidate).length ||
          candidate.providerId !== identity.providerId || candidate.provenance?.contractHash !== identity.contractHash ||
          candidate.transferRecipe?.adapterHash !== identity.adapterHash)) return null;
    return doc.response;
  } catch { return null; }
}

export function writeSharedProviderPage({root, cacheDir, identity, response, ttlMs, maxBytes, now = Date.now()} = {}) {
  const key = sharedProviderCacheKey(identity);
  if (!key || !Number.isSafeInteger(maxBytes) || maxBytes < 1 || !Array.isArray(response?.candidates) || !Number.isFinite(Number(now))) return false;
  let temp;
  try {
    const dir = directory(root, cacheDir, true);
    if (!dir) return false;
    const storedResponse = JSON.parse(JSON.stringify(response));
    const doc = {schemaVersion: 1, key, identity, savedAt: Number(now), ttlMs: Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : null,
      response: storedResponse, responseHash: digest(storedResponse)};
    const bytes = `${JSON.stringify(doc)}\n`;
    if (Buffer.byteLength(bytes) > maxBytes) return false;
    temp = path.join(dir, `${key}.${process.pid}.${crypto.randomUUID()}.tmp`);
    fs.writeFileSync(temp, bytes, {flag: "wx", mode: 0o600});
    fs.renameSync(temp, path.join(dir, `${key}.json`));
    return true;
  } catch { return false; }
  finally { if (temp) try { fs.unlinkSync(temp); } catch {} }
}

export function sweepSharedProviderCache({root, cacheDir, now = Date.now(), maxScans = 1000, maxDeletes = 100, maxAgeMs = 2592000000, minAgeMs = 0} = {}) {
  if (!Number.isFinite(Number(now)) || !Number.isSafeInteger(maxScans) || maxScans < 0 ||
      !Number.isSafeInteger(maxDeletes) || maxDeletes < 0 || !Number.isFinite(maxAgeMs) || maxAgeMs <= 0 ||
      !Number.isFinite(minAgeMs) || minAgeMs < 0 || minAgeMs > maxAgeMs)
    throw new TypeError("shared provider cache sweep bounds are invalid");
  const result = {scanned: 0, deleted: 0};
  const dir = directory(root, cacheDir, false);
  if (!dir) return result;
  const names = fs.readdirSync(dir).filter(name => /^[a-f0-9]{64}\.json$/.test(name)).sort();
  if (!names.length) return result;
  const start = (Math.floor(Number(now) / 86_400_000) * maxScans) % names.length;
  for (let index = 0; index < Math.min(maxScans, names.length); index++) {
    const name = names[(start + index) % names.length];
    result.scanned++;
    const file = path.join(dir, name), stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || result.deleted >= maxDeletes) continue;
    if (Number(now) - stat.mtimeMs <= minAgeMs) continue;
    let ttl = maxAgeMs;
    try {
      const doc = JSON.parse(fs.readFileSync(file, "utf8"));
      if (Number.isFinite(doc.ttlMs) && doc.ttlMs > 0) ttl = Math.min(ttl, doc.ttlMs);
    } catch { /* damaged disposable entries expire at the maximum retention age */ }
    if (Number(now) - stat.mtimeMs <= ttl) continue;
    fs.unlinkSync(file); result.deleted++;
  }
  return result;
}
