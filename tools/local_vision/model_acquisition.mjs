/**
 * Small, resumable, checksum-bound model-file acquisition primitive.
 *
 * This is intentionally provider/model agnostic. The caller supplies the repository-approved
 * artifact URL and checksum; the helper only writes inside the resolved D: model root, keeps a
 * `.part` file across transient failures, and never turns a disconnected D: drive into a C:
 * heavyweight-model fallback.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const LOCAL_MODEL_ACQUISITION_SCHEMA_VERSION = 1;

const sha256File = file => {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(file, "r");
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    let position = 0;
    while (true) {
      const count = fs.readSync(fd, buffer, 0, buffer.length, position);
      if (!count) break;
      hash.update(buffer.subarray(0, count));
      position += count;
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
};

function inside(root, target) {
  const base = path.resolve(root), resolved = path.resolve(target);
  return resolved === base || resolved.startsWith(`${base}${path.sep}`);
}

function storageGuard(storage, destination) {
  const modelRoot = storage?.paths?.models;
  if (!modelRoot || !inside(modelRoot, destination)) {
    return {ok: false, classification: "LOCAL_MODEL_DESTINATION_OUTSIDE_ROOT", message: "model artifact must stay inside the resolved local-vision model root"};
  }
  if (storage.storageMode !== "preferred" || storage.drive?.available !== true || storage.capabilities?.heavyweightModels?.available !== true) {
    return {ok: false, classification: "LOCAL_MODEL_STORAGE_UNAVAILABLE", message: "preferred D: local-vision storage is unavailable for heavyweight model acquisition"};
  }
  return {ok: true};
}

async function writeResponseBody(response, file, append) {
  if (!response?.body) throw new Error("model response did not include a body");
  const flags = append ? "a" : "w";
  const handle = await fs.promises.open(file, flags);
  try {
    for await (const chunk of response.body) await handle.write(chunk);
  } finally {
    await handle.close();
  }
}

/** Download one checksum-bound artifact with bounded retries and Range resume. */
export async function acquireModelArtifact({
  url,
  destination,
  sha256,
  storage,
  maxAttempts = 3,
  timeoutMs = 120_000,
  fetchImpl = fetch,
  now = () => Date.now(),
} = {}) {
  const startedAt = now();
  const expected = String(sha256 || "").toLowerCase();
  if (!/^https?:\/\//i.test(String(url || ""))) return {schemaVersion: 1, ok: false, status: "failed", error: {classification: "LOCAL_MODEL_URL_INVALID", message: "model URL must be http(s)"}};
  if (!/^[a-f0-9]{64}$/.test(expected)) return {schemaVersion: 1, ok: false, status: "failed", error: {classification: "LOCAL_MODEL_CHECKSUM_REQUIRED", message: "model acquisition requires a SHA-256 checksum"}};
  const guard = storageGuard(storage, destination);
  if (!guard.ok) return {schemaVersion: 1, ok: false, status: "unavailable", error: {classification: guard.classification, message: guard.message}};
  const finalPath = path.resolve(destination), partPath = `${finalPath}.part`;
  fs.mkdirSync(path.dirname(finalPath), {recursive: true});
  if (fs.existsSync(finalPath) && sha256File(finalPath) === expected) {
    return {schemaVersion: 1, ok: true, status: "cached", destination: finalPath, sha256: expected, attempts: 0, resumed: false, elapsedMs: now() - startedAt};
  }
  const attemptsLimit = Math.max(1, Math.floor(Number(maxAttempts) || 3));
  let attempts = 0, resumed = false, lastError = null;
  while (attempts < attemptsLimit) {
    attempts += 1;
    let offset = fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1_000, Number(timeoutMs) || 120_000));
    try {
      let response = await fetchImpl(url, {headers: offset ? {Range: `bytes=${offset}-`} : {}, signal: controller.signal});
      // A server that ignores Range cannot safely append a full body to a partial file.
      if (offset && response.status !== 206) {
        fs.rmSync(partPath, {force: true});
        offset = 0;
        response = await fetchImpl(url, {headers: {}, signal: controller.signal});
      } else if (offset) resumed = true;
      if (!response?.ok) throw new Error(`model download returned HTTP ${response?.status || "unknown"}`);
      await writeResponseBody(response, partPath, offset > 0);
      if (sha256File(partPath) !== expected) throw Object.assign(new Error("downloaded model checksum mismatch"), {code: "CHECKSUM_MISMATCH"});
      fs.renameSync(partPath, finalPath);
      return {schemaVersion: 1, ok: true, status: "downloaded", destination: finalPath, sha256: expected, attempts, resumed, elapsedMs: now() - startedAt};
    } catch (error) {
      lastError = error;
      if (error?.code === "CHECKSUM_MISMATCH") fs.rmSync(partPath, {force: true});
    } finally {
      clearTimeout(timer);
    }
  }
  return {schemaVersion: 1, ok: false, status: "failed", destination: finalPath, partial: fs.existsSync(partPath), attempts, resumed, elapsedMs: now() - startedAt, error: {classification: lastError?.code === "CHECKSUM_MISMATCH" ? "LOCAL_MODEL_CHECKSUM_MISMATCH" : "LOCAL_MODEL_DOWNLOAD_FAILED", message: String(lastError?.message || "model download failed")}};
}

export {sha256File};
