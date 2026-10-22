import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {canonicalReuseJson, reuseValueHash} from "./reuse_identity.mjs";

const SHA256 = /^[a-f0-9]{64}$/;
const OUTCOMES = new Set(["hit", "miss", "ran", "refused"]);
const SECRET_KEY = /(?:secret|token|password|credential|api.?key|authorization)/i;
const ABSOLUTE = /^(?:[a-z]:[\\/]|\\\\|\/)/i;
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function safeText(value, label) {
  if (typeof value !== "string" || !value.trim() || value.length > 240 || ABSOLUTE.test(value) || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(value)) throw new TypeError(`${label} must be a redacted relative identifier`);
  if (/[\r\n\0]/.test(value) || /(?:\b(?:sk|ghp|gho|xox[baprs])-|bearer\s+)[a-z0-9._-]{12,}|(?:password|secret|token|api[-_ ]?key|authorization)\s*[:=]\s*\S+/i.test(value)) throw new TypeError(`${label} contains a secret or invalid text`);
  return value;
}

export function validateReuseLedgerRow(row) {
  if (!row || typeof row !== "object" || Array.isArray(row)) throw new TypeError("reuse ledger row must be an object");
  const expected = ["step", "unitId", "identitySha256", "outcome", "missReason", "componentDigests"];
  if (Object.keys(row).sort().join("\0") !== expected.sort().join("\0")) throw new TypeError("reuse ledger row has unknown or missing fields");
  const step = safeText(row.step, "step"), unitId = safeText(row.unitId, "unitId");
  // Identifiers are step names and repo-relative test/unit paths (e.g. build/tools/test_secret_redaction_slugs.mjs);
  // safeText() already refuses secret values (key=value pairs, bearer/API tokens). A bare word such as "secret" or
  // "credential" in a path is not a secret (run 28 preship crashed on it).
  if (!SHA256.test(row.identitySha256 || "")) throw new TypeError("identitySha256 must be a SHA-256 digest");
  if (!OUTCOMES.has(row.outcome)) throw new TypeError("unknown reuse ledger outcome");
  const missReason = row.missReason === null ? null : safeText(row.missReason, "missReason");
  if (row.outcome === "miss" && !missReason) throw new TypeError("a miss requires missReason");
  if (row.outcome !== "miss" && missReason !== null) throw new TypeError("missReason is only valid for a miss");
  if (!row.componentDigests || typeof row.componentDigests !== "object" || Array.isArray(row.componentDigests)) throw new TypeError("componentDigests must be an object");
  const componentDigests = {};
  for (const [key, value] of Object.entries(row.componentDigests).sort(([a], [b]) => a.localeCompare(b))) {
    safeText(key, "component name");
    if (SECRET_KEY.test(key) || !SHA256.test(value || "")) throw new TypeError(`component ${key} must contain only a SHA-256 digest`);
    componentDigests[key] = value;
  }
  return {step, unitId, identitySha256: row.identitySha256, outcome: row.outcome, missReason, componentDigests};
}

const LOCK_CONTENTION = new Set(["EEXIST", "EPERM", "EACCES", "EBUSY"]);
function lock(file, operation) {
  const lockPath = `${file}.lock`, deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      const fd = fs.openSync(lockPath, "wx", 0o600);
      try { fs.writeFileSync(fd, `${process.pid}\n`); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      try { return operation(); } finally { fs.rmSync(lockPath, {force: true}); }
    } catch (error) {
      // Windows reports a lock file that another process is deleting as EPERM/EACCES/EBUSY, not EEXIST: that is contention
      // (2026-10-15: three parallel test:affected runs crashed on EPERM opening reuse_ledger.jsonl.lock).
      if (!LOCK_CONTENTION.has(error.code)) throw error;
      try {
        const pid = Number(fs.readFileSync(lockPath, "utf8").trim()), stat = fs.statSync(lockPath);
        let alive = false;
        if (Number.isSafeInteger(pid) && pid > 0) { try { process.kill(pid, 0); alive = true; } catch (probe) { alive = probe.code === "EPERM"; } }
        if (!alive && Date.now() - stat.mtimeMs > 30000) fs.rmSync(lockPath, {force: true});
      } catch (probe) { if (probe.code !== "ENOENT" && !LOCK_CONTENTION.has(probe.code)) throw probe; }
      sleep(10);
    }
  }
  throw new Error("timed out waiting for reuse ledger lock");
}

// The ledger is append-only: a process keeps the rows it validated and parses only bytes appended since (2026-10-22:
// every append and every per-test reader re-parsed the whole 105 MB / 141k-row ledger, ~2 s per test while preship
// recorded reuse). The first and last FINGERPRINT bytes of the cached prefix must still match, else the file was
// rewritten and is read again in full.
const FINGERPRINT = 4096, ledgerMemo = new Map();
function readBytes(fd, position, length) {
  const buffer = Buffer.alloc(length);
  let done = 0;
  while (done < length) { const count = fs.readSync(fd, buffer, done, length - done, position + done); if (!count) break; done += count; }
  return buffer.subarray(0, done);
}
const prefixFingerprint = (fd, offset) => Buffer.concat([readBytes(fd, 0, Math.min(FINGERPRINT, offset)), readBytes(fd, Math.max(0, offset - FINGERPRINT), Math.min(FINGERPRINT, offset))]);
function parseLedgerLines(text) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) if (line.trim()) {
    let row; try { row = JSON.parse(line); } catch { throw new Error("reuse ledger contains malformed JSON"); }
    const clean = validateReuseLedgerRow(row);
    Object.freeze(clean.componentDigests);
    rows.push(Object.freeze(clean));
  }
  return rows;
}
function ledgerRows(file) {
  let fd;
  try { fd = fs.openSync(file, "r"); } catch (error) { if (error.code === "ENOENT") { ledgerMemo.delete(file); return []; } throw error; }
  try {
    const {size, ino} = fs.fstatSync(fd);
    let memo = ledgerMemo.get(file);
    if (!memo || memo.ino !== ino || size < memo.offset || !prefixFingerprint(fd, memo.offset).equals(memo.fingerprint)) memo = {ino, offset: 0, rows: [], fingerprint: Buffer.alloc(0)};
    const appended = readBytes(fd, memo.offset, size - memo.offset), complete = appended.lastIndexOf(0x0a) + 1;
    if (complete) {
      for (const row of parseLedgerLines(appended.subarray(0, complete).toString("utf8"))) memo.rows.push(row);
      memo.offset += complete;
      memo.fingerprint = prefixFingerprint(fd, memo.offset);
    }
    ledgerMemo.set(file, memo);
    // An unterminated final line is parsed (and must be valid) but never cached: its writer may still be appending.
    return [...memo.rows, ...parseLedgerLines(appended.subarray(complete).toString("utf8"))];
  } finally { fs.closeSync(fd); }
}

export function readReuseLedger({ledgerPath}) {
  if (typeof ledgerPath !== "string" || !path.isAbsolute(ledgerPath)) throw new TypeError("ledgerPath must be an absolute caller-supplied path");
  return ledgerRows(path.resolve(ledgerPath));
}

// Retention (storage): consumers read the last two rows per step/unit (the reuse audit compares last with previous) and
// recent hit rates, so a ledger past COMPACT_BYTES keeps exactly those plus the newest RECENT_ROWS rows (the shared ledger
// reached 105 MB / 141k rows by 2026-10-22).
export const REUSE_LEDGER_COMPACT_BYTES = 32 * 1024 * 1024, REUSE_LEDGER_RECENT_ROWS = 20000;
export function compactReuseLedgerRows(rows, recentRows = REUSE_LEDGER_RECENT_ROWS) {
  const seen = new Map(), keep = new Array(rows.length).fill(false);
  for (let index = rows.length - 1; index >= 0; index--) {
    const key = `${rows[index].step}\0${rows[index].unitId}`, count = seen.get(key) || 0;
    keep[index] = index >= rows.length - recentRows || count < 2;
    seen.set(key, count + 1);
  }
  return rows.filter((_, index) => keep[index]);
}

export function appendReuseLedgerRow({ledgerPath, row, compactBytes = REUSE_LEDGER_COMPACT_BYTES, recentRows = REUSE_LEDGER_RECENT_ROWS}) {
  if (typeof ledgerPath !== "string" || !path.isAbsolute(ledgerPath)) throw new TypeError("ledgerPath must be an absolute caller-supplied path");
  const clean = validateReuseLedgerRow(row), file = path.resolve(ledgerPath);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  return lock(file, () => {
    const before = readReuseLedger({ledgerPath: file});
    let last = null;
    for (let index = before.length - 1; index >= 0 && !last; index--) if (before[index].step === clean.step && before[index].unitId === clean.unitId) last = before[index];
    // Append a complete serialized row with one write while holding the cooperative lock.
    const fd = fs.openSync(file, "a", 0o600);
    let size;
    try { fs.writeSync(fd, `${JSON.stringify(clean)}\n`); fs.fsyncSync(fd); size = fs.fstatSync(fd).size; } finally { fs.closeSync(fd); }
    if (size > compactBytes) {
      // Still under the lock; temp file + rename never exposes a partial ledger, and the new inode makes readers re-read.
      const kept = compactReuseLedgerRows(readReuseLedger({ledgerPath: file}), recentRows), temporary = `${file}.${process.pid}.compact`;
      fs.writeFileSync(temporary, kept.map(value => `${JSON.stringify(value)}\n`).join(""), {flag: "wx", mode: 0o600});
      try { fs.renameSync(temporary, file); } catch (error) { fs.rmSync(temporary, {force: true}); throw error; }
      process.stderr.write(`REUSE_LEDGER_COMPACTED bytes=${size} rows=${kept.length}\n`);
    }
    return {row: clean, previous: last || null};
  });
}

export function reuseComponentDigests(components) {
  if (!components || typeof components !== "object" || Array.isArray(components)) throw new TypeError("components must be an object");
  return Object.fromEntries(Object.entries(components).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => [key, reuseValueHash(value)]));
}

export function compareReuseComponents(previous, current) {
  const keys = [...new Set([...Object.keys(previous || {}), ...Object.keys(current || {})])].sort();
  return keys.filter(key => previous?.[key] !== current?.[key]).map(key => `identity-changed:${key}`);
}

export function summarizeReuseLedger(rows) {
  const steps = {};
  for (const row of rows.map(validateReuseLedgerRow)) {
    const summary = steps[row.step] ||= {total: 0, hit: 0, miss: 0, ran: 0, refused: 0};
    summary.total += 1; summary[row.outcome] += 1;
  }
  for (const value of Object.values(steps)) value.hitRate = value.total ? value.hit / value.total : 0;
  return {total: rows.length, steps};
}

export function enforceReuseRegression({firstRun, secondRun, volatileOnlyDrift = false}) {
  const reusable = new Set(firstRun.filter(row => row.outcome === "ran" || row.outcome === "hit").map(row => `${row.step}\0${row.unitId}`));
  const second = new Map(secondRun.map(row => [`${row.step}\0${row.unitId}`, row]));
  const misses = [...reusable].map(key => second.get(key) || {step: key.split("\0")[0], unitId: key.split("\0")[1], outcome: "missing"})
    .filter(row => row.outcome !== "hit");
  if (volatileOnlyDrift || misses.length) {
    const detail = misses.map(row => `${row.step}/${row.unitId}:${row.missReason || row.outcome}`).join(", ");
    const error = new Error(`REUSE_REGRESSION${detail ? `: ${detail}` : ""}`);
    error.code = "REUSE_REGRESSION";
    throw error;
  }
  return true;
}

export function reuseIdentitySha256(componentDigests) { return crypto.createHash("sha256").update(canonicalReuseJson(componentDigests)).digest("hex"); }
