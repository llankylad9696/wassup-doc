import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {canonicalJson} from "./media_flow_identity.mjs";

export const MEDIA_LIBRARY_INDEX_SCHEMA_VERSION = 3;
export const MEDIA_LIBRARY_INDEX_FILE = "build/media_library/index.json";
export const MEDIA_LIBRARY_RECORDS_DIR = "build/media_library/records";
export const MEDIA_LIBRARY_LOCK_FILE = "build/media_library/index.lock";
export const MEDIA_LIBRARY_RIGHTS_SNAPSHOT_FILE = "build/media_library/rights_snapshot.json";
export const MEDIA_LIBRARY_MAX_RECORD_BYTES = 262144;
export const MEDIA_LIBRARY_RIGHTS_MAX_AGE_HOURS = 24;
export const MEDIA_LIBRARY_POINTER_MODE = "atomic-rename-under-exclusive-lock-with-revision-cas";
export const MEDIA_LIBRARY_RIGHTS_STATES = Object.freeze(["active", "licensed", "public-domain", "user-owned", "permission-granted"]);

export function sha256Text(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

export function sha256Canonical(value) {
  return sha256Text(canonicalJson(value));
}

export function canonicalRecordUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password || parsed.search || parsed.hash) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export function libraryChannelId(root) {
  const resolved = fs.realpathSync(path.resolve(root));
  const normalized = process.platform === "win32" ? resolved.toLowerCase() : resolved;
  return `channel:${sha256Text(normalized)}`;
}

export function mediaLibraryPolicy(root) {
  if (!path.resolve(root)) throw new Error("media library channel root is invalid");
  return Object.freeze({
    schemaVersion: MEDIA_LIBRARY_INDEX_SCHEMA_VERSION,
    storage: "metadata-only",
    candidateBytes: "forbidden",
    recordsDirectory: MEDIA_LIBRARY_RECORDS_DIR,
    lockFile: MEDIA_LIBRARY_LOCK_FILE,
    rightsSnapshotPath: MEDIA_LIBRARY_RIGHTS_SNAPSHOT_FILE,
    maxRecordBytes: MEDIA_LIBRARY_MAX_RECORD_BYTES,
    rightsMaxAgeHours: MEDIA_LIBRARY_RIGHTS_MAX_AGE_HOURS,
    pointerMode: MEDIA_LIBRARY_POINTER_MODE,
  });
}

export function isRegisteredMediaAdapter(adapterId, root) {
  if (typeof adapterId !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(adapterId)) return false;
  try {
    const config = JSON.parse(fs.readFileSync(path.join(root, "build", "config", "provider_registry.json"), "utf8"));
    return Array.isArray(config.providers) && config.providers.some((provider) =>
      provider?.id === adapterId && provider.enabled !== false && typeof provider.route === "string" && provider.route.trim());
  } catch {
    return false;
  }
}

export function currentRightsState(record, {now = Date.now(), maxAgeHours = 24} = {}) {
  const rights = record?.rightsValidation;
  if (!rights || rights.sourceReachable !== true || !MEDIA_LIBRARY_RIGHTS_STATES.includes(rights.status)) return {available: false, reason: "rights-unavailable"};
  if (!canonicalRecordUrl(rights.rightsRecordUrl)) return {available: false, reason: "rights-record-url-invalid"};
  const checkedAt = Date.parse(rights.checkedAt || "");
  const recheckAt = Date.parse(rights.recheckAt || "");
  const expiresAt = rights.expiresAt == null ? null : Date.parse(rights.expiresAt);
  if (!Number.isFinite(checkedAt) || !Number.isFinite(recheckAt) || recheckAt <= now || now - checkedAt > maxAgeHours * 60 * 60 * 1000) {
    return {available: false, reason: "rights-stale"};
  }
  if (rights.expiresAt != null && (!Number.isFinite(expiresAt) || expiresAt <= now)) return {available: false, reason: "rights-expired"};
  if (!/^[a-f0-9]{64}$/.test(String(rights.evidenceSha256 || ""))) return {available: false, reason: "rights-evidence-missing"};
  if (rights.sourceContentSha256 !== record.sourceSha256) return {available: false, reason: "source-hash-drift"};
  return {available: true, reason: null};
}
