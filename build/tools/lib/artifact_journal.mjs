import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {validate as validateSchema} from "./schema_check.mjs";

const JOURNAL_RELATIVE_PATH = path.join("build", "runtime", "stage_journal", "artifacts.jsonl");
const LOCK_SUFFIX = ".lock";
const ENTRY_SCHEMA = JSON.parse(fs.readFileSync(new URL("../../schemas/ArtifactJournalEntryV1.schema.json", import.meta.url), "utf8"));
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function journalPath(root) {
  if (typeof root !== "string" || !root.trim()) throw new TypeError("artifact journal root must be a non-empty path");
  return path.join(path.resolve(root), JOURNAL_RELATIVE_PATH);
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

function sameEntry(left, right) {
  return canonical(left) === canonical(right);
}

function sameAttempt(left, right) {
  const withoutId = ({journalEntryId, ...entry}) => entry;
  return sameEntry(withoutId(left), withoutId(right));
}

function acquireLock(lockPath, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  let delay = 5;
  while (Date.now() < deadline) {
    try {
      const fd = fs.openSync(lockPath, "wx");
      fs.writeFileSync(fd, JSON.stringify({pid: process.pid, acquiredAt: new Date().toISOString()}));
      fs.fsyncSync(fd);
      return fd;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      try {
        const owner = JSON.parse(fs.readFileSync(lockPath, "utf8"));
        let alive = true;
        try { process.kill(Number(owner.pid), 0); } catch (probe) { alive = probe?.code !== "ESRCH"; }
        if (!alive && Date.now() - fs.statSync(lockPath).mtimeMs > 30000) {
          fs.rmSync(lockPath, {force: true});
          continue;
        }
      } catch { /* malformed or partially-created lock: wait and fail closed */ }
      sleep(Math.min(delay, Math.max(1, deadline - Date.now())));
      delay = Math.min(delay * 2, 250);
    }
  }
  throw new Error("artifact journal lock timeout");
}

function parseJournal(file) {
  if (!fs.existsSync(file)) return [];
  const text = fs.readFileSync(file, "utf8");
  if (text && !text.endsWith("\n")) throw new Error("artifact journal has a partial trailing record; refusing to continue");
  const entries = [];
  for (const [index, line] of text.split("\n").entries()) {
    if (!line) continue;
    let entry;
    try { entry = JSON.parse(line); }
    catch (error) { throw new Error(`artifact journal row ${index + 1} is malformed: ${error.message}`); }
    const result = validateArtifactJournalEntry(entry);
    if (!result.ok) throw new Error(`artifact journal row ${index + 1} is invalid: ${result.errors.join("; ")}`);
    entries.push(entry);
  }
  // The same duplicate checks apply to reads, so a hand-edited/corrupt journal never produces a
  // plausible but incomplete index.
  indexArtifactJournal(entries);
  return entries;
}

/** Append one schema-valid entry durably. Identical retries are idempotent; conflicting identities fail closed. */
export function appendArtifactJournalEntry({root, entry} = {}) {
  const result = validateArtifactJournalEntry(entry);
  if (!result.ok) throw new TypeError(`ArtifactJournalEntryV1 is invalid: ${result.errors.join("; ")}`);
  const file = journalPath(root), lock = `${file}${LOCK_SUFFIX}`;
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const lockFd = acquireLock(lock);
  try {
    const entries = parseJournal(file);
    const index = indexArtifactJournal(entries);
    const priorId = index.byJournalEntryId.get(entry.journalEntryId);
    if (priorId) {
      if (!sameEntry(priorId, entry)) throw new Error(`artifact journal entry ID conflicts: ${entry.journalEntryId}`);
      return {entry: priorId, appended: false};
    }
    const priorAttempt = index.byWorkUnitId.get(entry.workUnitId)?.find(row => row.attempt === entry.attempt && row.status === entry.status);
    if (priorAttempt) {
      if (!sameAttempt(priorAttempt, entry)) throw new Error(`artifact journal work unit attempt conflicts: ${entry.workUnitId} attempt ${entry.attempt} status ${entry.status}`);
      return {entry: priorAttempt, appended: false};
    }
    const fd = fs.openSync(file, "a");
    try {
      fs.writeSync(fd, `${JSON.stringify(entry)}\n`, null, "utf8");
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    return {entry, appended: true};
  } finally {
    try { fs.closeSync(lockFd); } finally { fs.rmSync(lock, {force: true}); }
  }
}

/** Read and validate the append-only JSONL journal. A partial or malformed record is an error. */
export function readArtifactJournal({root} = {}) {
  const file = journalPath(root), lock = `${file}${LOCK_SUFFIX}`;
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const lockFd = acquireLock(lock);
  try { return parseJournal(file); }
  finally { try { fs.closeSync(lockFd); } finally { fs.rmSync(lock, {force: true}); } }
}

/** Build immutable identity indexes without selecting away attempt history. */
export function indexArtifactJournal(entries) {
  if (!Array.isArray(entries)) throw new TypeError("artifact journal entries must be an array");
  const byJournalEntryId = new Map(), byWorkUnitId = new Map();
  for (const entry of entries) {
    const result = validateArtifactJournalEntry(entry);
    if (!result.ok) throw new TypeError(`ArtifactJournalEntryV1 is invalid: ${result.errors.join("; ")}`);
    const priorId = byJournalEntryId.get(entry.journalEntryId);
    if (priorId && !sameEntry(priorId, entry)) throw new Error(`artifact journal entry ID conflicts: ${entry.journalEntryId}`);
    if (priorId) continue;
    const attempts = byWorkUnitId.get(entry.workUnitId) || [];
    const priorAttempt = attempts.find(row => row.attempt === entry.attempt && row.status === entry.status);
    if (priorAttempt && !sameAttempt(priorAttempt, entry)) throw new Error(`artifact journal work unit attempt conflicts: ${entry.workUnitId} attempt ${entry.attempt} status ${entry.status}`);
    byJournalEntryId.set(entry.journalEntryId, entry);
    if (!priorAttempt) {
      attempts.push(entry);
      attempts.sort((left, right) => left.attempt - right.attempt);
      byWorkUnitId.set(entry.workUnitId, attempts);
    }
  }
  return {byJournalEntryId, byWorkUnitId};
}

/** Validate the strict hash-only journal row. Payloads are intentionally not accepted by the schema. */
export function validateArtifactJournalEntry(entry) {
  const errors = validateSchema(entry, ENTRY_SCHEMA);
  if (errors.length) return {ok: false, errors};
  const started = Date.parse(entry.startedAt), completed = entry.completedAt == null ? null : Date.parse(entry.completedAt);
  if (!Number.isFinite(started)) errors.push("(root): startedAt must be a valid timestamp");
  if (entry.completedAt != null && (!Number.isFinite(completed) || completed < started)) errors.push("(root): completedAt must be valid and no earlier than startedAt");
  if (entry.status === "started" && entry.completedAt != null) errors.push("(root): started entries cannot have completedAt");
  if (entry.status !== "started" && entry.completedAt == null) errors.push("(root): terminal entries require completedAt");
  return errors.length ? {ok: false, errors} : {ok: true, value: entry};
}

export const ARTIFACT_JOURNAL_PATH = JOURNAL_RELATIVE_PATH.replaceAll("\\", "/");
