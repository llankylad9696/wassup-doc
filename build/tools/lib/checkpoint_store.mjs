import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {isWorkUnitKey} from "./work_unit_key.mjs";
import {renameWithRetry} from "./files.mjs";

const MAX_ATTEMPTS = 3;
const STATUSES = new Set(["pending", "running", "completed", "deferred", "terminal"]);
const RETRY_CLASSES = new Set(["none", "transport", "render", "rate-limit", "quota", "terminal"]);
const HASH = /^sha256:[0-9a-f]{64}$/;
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function storePath(root, runId) {
  if (typeof root !== "string" || !root.trim()) throw new TypeError("checkpoint root must be a non-empty path");
  if (typeof runId !== "string" || !/^run-v1-[0-9a-f]{64}$/.test(runId)) throw new TypeError("checkpoint runId is invalid");
  return path.join(path.resolve(root), "build", "runtime", "checkpoints", runId);
}

function validateRecord(record, runId) {
  if (!record || typeof record !== "object" || Array.isArray(record)) throw new TypeError("checkpoint record must be an object");
  if (!isWorkUnitKey(record.workUnitId)) throw new TypeError("checkpoint workUnitId is invalid");
  if (record.runId !== runId) throw new TypeError("checkpoint runId does not match store");
  if (record.stageId != null && (typeof record.stageId !== "string" || !/^P(?:0\d|1[0-3])$/.test(record.stageId))) throw new TypeError("checkpoint stageId is invalid");
  if (!record.inputHashes || typeof record.inputHashes !== "object" || Array.isArray(record.inputHashes)) throw new TypeError("checkpoint inputHashes must be an object");
  for (const [name, hash] of Object.entries(record.inputHashes)) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(name) || typeof hash !== "string" || !HASH.test(hash)) throw new TypeError(`checkpoint input hash is invalid: ${name}`);
  }
  if (!STATUSES.has(record.status)) throw new TypeError("checkpoint status is invalid");
  if (!Number.isInteger(record.attempt) || record.attempt < 1 || record.attempt > MAX_ATTEMPTS) throw new TypeError(`checkpoint attempt must be between 1 and ${MAX_ATTEMPTS}`);
  if (!RETRY_CLASSES.has(record.retryClass)) throw new TypeError("checkpoint retryClass is invalid");
  if (record.outputManifestHash != null && (typeof record.outputManifestHash !== "string" || !HASH.test(record.outputManifestHash))) throw new TypeError("checkpoint outputManifestHash is invalid");
  if (record.status === "completed" && !record.outputManifestHash) throw new TypeError("completed checkpoint requires outputManifestHash");
  return record;
}

function acquire(lockPath) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    try { return fs.openSync(lockPath, "wx"); }
    catch (error) {
      if (error.code !== "EEXIST") throw error;
      try {
        const age = Date.now() - fs.statSync(lockPath).mtimeMs;
        if (age > 30000) { fs.rmSync(lockPath, {force: true}); continue; }
      } catch { /* concurrent lock creation/removal; retry */ }
      sleep(10);
    }
  }
  throw new Error("checkpoint store lock timeout");
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

export function openCheckpointStore({root, runId, stageId = null} = {}) {
  const directory = storePath(root, runId);
  if (stageId !== null && (typeof stageId !== "string" || !/^P(?:0\d|1[0-3])$/.test(stageId))) throw new TypeError("checkpoint stageId is invalid");
  fs.mkdirSync(directory, {recursive: true});
  const fileFor = id => {
    if (!isWorkUnitKey(id)) throw new TypeError("checkpoint workUnitId is invalid");
    return path.join(directory, `${id}.json`);
  };
  function readCheckpoint(workUnitId) {
    const file = fileFor(workUnitId);
    if (!fs.existsSync(file)) return null;
    let record;
    try { record = JSON.parse(fs.readFileSync(file, "utf8")); }
    catch (error) { throw new Error(`checkpoint is malformed: ${error.message}`); }
    validateRecord(record, runId);
    if (stageId && record.stageId && record.stageId !== stageId) throw new Error("STALE_CHECKPOINT: stored checkpoint stage differs");
    if (record.workUnitId !== workUnitId) throw new Error("STALE_CHECKPOINT: stored work unit identity differs");
    return record;
  }
  function writeCheckpoint(workUnitId, record) {
    if (stageId) {
      if (record?.stageId && record.stageId !== stageId) throw new Error("STALE_CHECKPOINT: record stage differs");
      record = {...record, stageId};
    }
    validateRecord(record, runId);
    if (record.workUnitId !== workUnitId) throw new Error("STALE_CHECKPOINT: record does not match workUnitId");
    const file = fileFor(workUnitId), lockPath = `${file}.lock`, lockFd = acquire(lockPath);
    try {
      const prior = readCheckpoint(workUnitId);
      if (prior?.status === "completed") {
        if (canonical(prior.inputHashes) !== canonical(record.inputHashes)) throw new Error("STALE_CHECKPOINT: completed checkpoint input hashes changed");
        return prior;
      }
      if (prior && canonical(prior.inputHashes) !== canonical(record.inputHashes)) throw new Error("STALE_CHECKPOINT: work unit key was reused with different input hashes");
      if (prior && record.attempt < prior.attempt) throw new Error("STALE_CHECKPOINT: attempt regressed");
      const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
      const fd = fs.openSync(temp, "wx");
      try { fs.writeFileSync(fd, `${JSON.stringify(record, null, 2)}\n`); fs.fsyncSync(fd); }
      finally { fs.closeSync(fd); }
      // Windows reports transient EPERM/EBUSY when a scanner holds the target (P04 scale test, stage journal 2026-10-13).
      renameWithRetry(temp, file, {removeSourceOnFailure: true});
      return record;
    } finally { try { fs.closeSync(lockFd); } finally { fs.rmSync(lockPath, {force: true}); } }
  }
  function completeCheckpoint(workUnitId, outputManifestHash) {
    if (typeof outputManifestHash !== "string" || !HASH.test(outputManifestHash)) throw new TypeError("outputManifestHash must be a sha256 hash");
    const current = readCheckpoint(workUnitId);
    if (!current) throw new Error("STALE_CHECKPOINT: cannot complete a missing checkpoint");
    if (current.status === "completed") {
      if (current.outputManifestHash !== outputManifestHash) throw new Error("STALE_CHECKPOINT: completed output hash changed");
      return current;
    }
    return writeCheckpoint(workUnitId, {...current, status: "completed", retryClass: "none", outputManifestHash, completedAt: new Date().toISOString()});
  }
  function recoverCheckpoint(workUnitId) {
    const current = readCheckpoint(workUnitId);
    if (!current) return {status: "STALE_CHECKPOINT", action: "REOPEN_CHECKPOINT", checkpoint: null};
    if (current.status === "completed" || current.status === "terminal") return {status: current.status, action: "DO_NOT_REPLAY", checkpoint: current};
    if (current.retryClass === "terminal") return {status: "terminal", action: "DO_NOT_REPLAY", checkpoint: current};
    if (current.attempt >= MAX_ATTEMPTS) {
      const terminal = writeCheckpoint(workUnitId, {...current, status: "terminal", retryClass: "terminal"});
      return {status: "terminal", action: "DO_NOT_REPLAY", checkpoint: terminal};
    }
    const reopened = writeCheckpoint(workUnitId, {...current, status: "pending", attempt: current.attempt + 1});
    return {status: "pending", action: "RETRY", checkpoint: reopened};
  }
  return Object.freeze({runId, root: path.resolve(root), readCheckpoint, writeCheckpoint, completeCheckpoint, recoverCheckpoint});
}

export const CHECKPOINT_MAX_ATTEMPTS = MAX_ATTEMPTS;
