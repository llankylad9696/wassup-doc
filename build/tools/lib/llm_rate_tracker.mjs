// Shared, quota-aware model scheduler. The old tracker was only process-local for reservations
// and stored usage inside each checkout, so two episodes could both spend the same RPM/TPM slot.
// Production state now lives in the shared LocalAppData data directory; temp roots retain isolated
// files for deterministic tests. No key material is ever written: bucket ids are hashes.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import {renameWithRetry} from "./files.mjs";

export const RPM_WINDOW_MS = 60 * 1000;
export const RPD_WINDOW_MS = 24 * 60 * 60 * 1000;
export const MONTH_WINDOW_MS = 30 * RPD_WINDOW_MS;
// A quota bucket is a rolling budget, not a burst allowance.  Keep a small durable
// launch schedule beside reservations so independent episodes/checkouts share the
// same project×model pacing.  The value is deliberately derived from the configured
// safe RPM (rather than the credential count); keys in one project do not multiply
// the provider bucket.
export const DEFAULT_DISPATCH_MAX_WAIT_MS = 15_000;
const LOCK_WAIT_MS = 15;
const LOCK_MAX_WAIT_MS = 15_000;

const sha = value => crypto.createHash("sha256").update(String(value)).digest("hex");
const tempRoot = path.resolve(os.tmpdir());
const isTempRoot = root => {
  const resolved = path.resolve(root || process.cwd());
  return resolved === tempRoot || resolved.startsWith(`${tempRoot}${path.sep}`);
};
const legacyFile = root => path.join(root || process.cwd(), "build", "analytics", "llm_gemini_usage.json");
const usageFile = root => {
  if (process.env.WASSUP_DOC_QUOTA_FILE) return path.resolve(process.env.WASSUP_DOC_QUOTA_FILE);
  if (isTempRoot(root) || process.env.WASSUP_DOC_QUOTA_ISOLATE === "1") return legacyFile(root);
  const dataRoot = process.env.WASSUP_DOC_DATA_DIR || process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(dataRoot, "WassupDoc", "quota", "llm_gemini_usage.json");
};

// A provider quota epoch is a user-confirmed accounting boundary. It lives beside the
// shared quota ledger, but outside the repository by default, so a refreshed provider
// allowance can make pre-refresh monthly spend historical without deleting audit evidence.
const baselineFile = root => {
  if (process.env.WASSUP_DOC_QUOTA_BASELINE_FILE) return path.resolve(process.env.WASSUP_DOC_QUOTA_BASELINE_FILE);
  if (isTempRoot(root) || process.env.WASSUP_DOC_QUOTA_ISOLATE === "1")
    return path.join(root || process.cwd(), "build", "analytics", "llm_quota_baselines.json");
  const dataRoot = process.env.WASSUP_DOC_DATA_DIR || process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(dataRoot, "WassupDoc", "quota", "llm_quota_baselines.json");
};

/** Public read-only path for diagnostics that must inspect the same shared ledger as scheduling. */
export function quotaUsagePath(root = process.cwd()) { return usageFile(root); }
export function quotaBaselinePath(root = process.cwd()) { return baselineFile(root); }

/** Stable, non-secret identity for a project/key quota bucket. */
export function quotaBucketId(value) { return `bucket:${sha(value).slice(0, 24)}`; }

function sleepSync(ms) {
  const signal = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(signal, 0, 0, ms);
}

function normalizeDoc(raw) {
  const doc = raw && typeof raw === "object" ? raw : {};
  return {
    schemaVersion: Math.max(2, Number(doc.schemaVersion) || 0),
    combos: doc.combos && typeof doc.combos === "object" ? doc.combos : {},
    reservations: doc.reservations && typeof doc.reservations === "object" ? doc.reservations : {},
    cooldowns: doc.cooldowns && typeof doc.cooldowns === "object" ? doc.cooldowns : {},
    dispatches: doc.dispatches && typeof doc.dispatches === "object" ? doc.dispatches : {},
    learnedLimits: doc.learnedLimits && typeof doc.learnedLimits === "object" ? doc.learnedLimits : {},
  };
}

function readUsageUnlocked(root, file = usageFile(root)) {
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(file, "utf8")); } catch {
    // One-time lazy migration source. The first locked mutation writes it to the shared file.
    const old = legacyFile(root);
    if (file !== old) {
      try { raw = JSON.parse(fs.readFileSync(old, "utf8")); } catch { /* empty state */ }
    }
  }
  return normalizeDoc(raw);
}

let cache = null; // { file, doc, mtimeMs }
function readUsage(root) {
  const file = usageFile(root);
  try {
    const mtimeMs = fs.statSync(file).mtimeMs;
    if (cache && cache.file === file && cache.mtimeMs === mtimeMs) return cache.doc;
    const doc = readUsageUnlocked(root, file);
    cache = { file, doc, mtimeMs };
    return doc;
  } catch {
    if (!cache || cache.file !== file) cache = { file, doc: readUsageUnlocked(root, file), mtimeMs: -1 };
    return cache.doc;
  }
}

function writeUsageUnlocked(file, doc) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  // W718: compact JSON. The pretty-printed 1.9 MB shared file was parsed and rewritten three times per Gemini call.
  fs.writeFileSync(temp, `${JSON.stringify(normalizeDoc(doc))}\n`);
  let last;
  for (let attempt = 0; attempt < 6; attempt++) {
    try { renameWithRetry(temp, file, {attempts: 6, baseDelayMs: 20, removeSourceOnFailure: true}); last = null; break; }
    catch (error) { last = error; if (!/EPERM|EACCES|EBUSY/i.test(String(error.code || ""))) break; sleepSync(20 * (attempt + 1)); }
  }
  if (last) { try { fs.rmSync(temp, { force: true }); } catch {} throw last; }
  try { cache = { file, doc: normalizeDoc(doc), mtimeMs: fs.statSync(file).mtimeMs }; } catch { cache = null; }
}

function readBaselinesUnlocked(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    return raw && typeof raw === "object" && raw.entries && typeof raw.entries === "object"
      ? { schemaVersion: 1, entries: raw.entries } : { schemaVersion: 1, entries: {} };
  } catch { return { schemaVersion: 1, entries: {} }; }
}

// W739 (EP001 P05 CPU profile 2026-10-25): quotaBaseline re-read and re-parsed this file on every quotaHeadroom call (once per
// key and model per Gemini call): readFileUtf8 was 19.5% of P05's main thread, which ran at one full core and starved the judge
// of dispatches. Baselines change only through writeQuotaBaseline (user-confirmed, rare): the parsed document is reused while
// the file's mtime and size are unchanged, re-checked at most every 2 s, and dropped on an in-process write.
const BASELINE_RECHECK_MS = 2_000;
const baselineCache = new Map();
export function readBaselinesCached(file, now = Date.now()) {
  const hit = baselineCache.get(file);
  if (hit && now - hit.checkedAt < BASELINE_RECHECK_MS) return hit.doc;
  let stat = null;
  try { stat = fs.statSync(file); } catch { /* a missing file is an empty baseline set */ }
  if (hit && (stat ? hit.mtimeMs === stat.mtimeMs && hit.size === stat.size : hit.missing)) { hit.checkedAt = now; return hit.doc; }
  const doc = readBaselinesUnlocked(file);
  baselineCache.set(file, {checkedAt: now, mtimeMs: stat?.mtimeMs ?? null, size: stat?.size ?? null, missing: !stat, doc});
  return doc;
}

function baselineKey(provider, model, bucketId) {
  return `${String(provider)}::${String(model)}::${String(bucketId || "legacy")}`;
}

/** Write a user-confirmed provider epoch. Only hashed bucket identity and timestamps are stored. */
export function writeQuotaBaseline(root, { provider, model, bucketId, baselineAt = Date.now(), source = "user-confirmed-dashboard" } = {}) {
  if (!provider || !model || !bucketId || !String(bucketId).startsWith("bucket:"))
    throw new Error("quota baseline requires provider, model, and hashed bucketId");
  const at = typeof baselineAt === "string" ? Date.parse(baselineAt) : Number(baselineAt);
  if (!Number.isFinite(at) || at <= 0 || at > Date.now() + 60_000) throw new Error("quota baseline timestamp is invalid");
  const file = baselineFile(root);
  return withFileLock(file, () => {
    const doc = readBaselinesUnlocked(file);
    const key = baselineKey(provider, model, bucketId);
    doc.entries[key] = { provider: String(provider), model: String(model), bucketId: String(bucketId), baselineAt: at,
      recordedAt: Date.now(), source: source === "user-confirmed-dashboard" ? source : "user-confirmed-dashboard" };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(doc, null, 2)}\n`);
    renameWithRetry(temp, file, {removeSourceOnFailure: true});
    baselineCache.delete(file);
    return { ...doc.entries[key], path: file };
  });
}

function quotaBaseline(root, provider, model, bucketId) {
  const doc = readBaselinesCached(baselineFile(root));
  const row = doc.entries[baselineKey(provider, model, bucketId)];
  const at = finiteTime(row?.baselineAt);
  return at > 0 ? at : 0;
}

function withFileLock(file, fn) {
  const lock = `${file}.lock`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const started = Date.now();
  let acquired = false;
  while (!acquired) {
    let created = false;
    try {
      fs.mkdirSync(lock);
      created = true;
      fs.writeFileSync(path.join(lock, "owner.json"), `${JSON.stringify({pid: process.pid, acquiredAt: new Date().toISOString()})}\n`, {flag: "wx"});
      acquired = true;
    }
    catch (error) {
      if (created) { try { fs.rmSync(lock, {recursive: true, force: true}); } catch {} throw error; }
      // Windows can report EPERM/EACCES rather than EEXIST when another process has just
      // created the directory or is releasing it. Treat those codes as contention only when
      // the lock path actually exists; a genuine permission failure on a missing path must still
      // surface immediately instead of being converted into a misleading quota timeout.
      const contended = error?.code === "EEXIST" ||
        ((error?.code === "EPERM" || error?.code === "EACCES") && fs.existsSync(lock));
      if (!contended) throw error;
      if (Date.now() - started >= LOCK_MAX_WAIT_MS) throw new Error(`llm quota state lock timed out: ${file}`);
      sleepSync(LOCK_WAIT_MS);
    }
  }
  try { return fn(); }
  finally { try { fs.rmSync(lock, { recursive: true, force: true }); } catch {} }
}

function mutateUsage(root, mutator) {
  const file = usageFile(root);
  return withFileLock(file, () => {
    const doc = readUsageUnlocked(root, file);
    pruneExpiredReservations(doc);
    pruneExpiredCombos(doc);
    const result = mutator(doc);
    writeUsageUnlocked(file, doc);
    return result;
  });
}

// W718: recordCall pruned only the combo it wrote, so combos of retired keys and models kept call rows from July (28.8k rows,
// 8.4k beyond every window). No reader looks past MONTH_WINDOW_MS (rowsFor), so older rows and emptied combos are dropped.
function pruneExpiredCombos(doc, now = Date.now()) {
  const cutoff = now - MONTH_WINDOW_MS;
  for (const [key, entries] of Object.entries(doc.combos || {})) {
    if (!Array.isArray(entries)) continue;
    const kept = entries.filter(entry => entryTime(entry) >= cutoff);
    if (!kept.length) delete doc.combos[key];
    else if (kept.length !== entries.length) doc.combos[key] = kept;
  }
}

function pruneExpiredReservations(doc, now = Date.now()) {
  for (const [id, reservation] of Object.entries(doc.reservations || {})) {
    if (finiteTime(reservation?.expiresAt) <= now) delete doc.reservations[id];
  }
}

let writeQueue = Promise.resolve();
function serialize(fn) {
  const result = writeQueue.then(fn, fn);
  writeQueue = result.then(() => {}, () => {});
  return result;
}

const comboKey = (model, keyIndex, bucketId = null) => bucketId ? `${model}::${keyIndex}::${bucketId}` : `${model}::${keyIndex}`;
const keyModel = key => String(key).split("::")[0];
const keyBucket = key => String(key).split("::")[2] || null;
const finiteTime = value => Number.isFinite(Number(value)) ? Number(value) : 0;
const entryTime = entry => typeof entry === "number" ? entry : finiteTime(entry?.t);
const entryTokens = entry => typeof entry === "number" ? 0 : Number(entry?.tokens || 0);

function rowsFor(doc, model, bucketId, now, provider = "", root = process.cwd()) {
  const epoch = provider ? quotaBaseline(root, provider, model, bucketId) : 0;
  const rows = [];
  for (const [key, rawEntries] of Object.entries(doc.combos || {})) {
    if (keyModel(key) !== model) continue;
    if (bucketId != null && keyBucket(key) !== bucketId) continue;
    for (const raw of rawEntries || []) {
      const t = entryTime(raw);
      if (t >= now - MONTH_WINDOW_MS) rows.push({ t, tokens: entryTokens(raw), reservation: false, beforeEpoch: epoch > 0 && t < epoch });
    }
  }
  for (const reservation of Object.values(doc.reservations || {})) {
    if (reservation?.model !== model || (bucketId != null && reservation.bucketId !== bucketId)) continue;
    const expiresAt = finiteTime(reservation.expiresAt);
    if (expiresAt > now) rows.push({ t: finiteTime(reservation.t) || now, tokens: Number(reservation.tokens || 0), expiresAt, reservation: true, beforeEpoch: false });
  }
  return rows;
}

function hasQuotaLimits(limits) {
  return Boolean(limits && ["rpm", "rpd", "monthly", "tpm", "monthlyTpm"].some(key => Number(limits[key]) > 0));
}

const LEARNED_LIMIT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const LEARNED_DIMENSIONS = {"requests-minute":"rpm", "tokens-minute":"tpm", "daily-requests":"rpd"};
export function recordLearnedLimit(root, {model, bucketId, dimension, quotaValue, observedAt = Date.now()} = {}) {
  const key = LEARNED_DIMENSIONS[dimension], value = Number(quotaValue), at = typeof observedAt === "string" ? Date.parse(observedAt) : Number(observedAt);
  if (!model || !bucketId || !key || !Number.isFinite(value) || value <= 0 || !Number.isFinite(at)) return false;
  mutateUsage(root, doc => {
    const entry = doc.learnedLimits[`${bucketId}::${model}`] || (doc.learnedLimits[`${bucketId}::${model}`] = {});
    entry[key] = {value:Math.max(1, Math.floor(value * 0.9)), observedAt:at};
  });
  return true;
}
export function effectiveLimits(root, model, bucketId, limits = {}, doc = null) {
  const result = {...(limits || {})};
  if (!bucketId) return result;
  // The caller that already holds the usage doc (availabilityDoc) passes it, so no second read inside a reservation.
  const learned = (doc || readUsage(root)).learnedLimits?.[`${bucketId}::${model}`] || {};
  const now = Date.now();
  for (const key of ["rpm", "tpm", "rpd"]) {
    const entry = learned[key], at = typeof entry?.observedAt === "string" ? Date.parse(entry.observedAt) : Number(entry?.observedAt);
    if (Number(result[key]) <= 0 || !Number.isFinite(Number(result[key])) || !Number.isFinite(Number(entry?.value)) || !Number.isFinite(at) || now - at >= LEARNED_LIMIT_MAX_AGE_MS || at > now) continue;
    result[key] = Math.min(Number(result[key]), Number(entry.value));
  }
  return result;
}

function availabilityDoc(doc, model, limits, bucketId, now = Date.now(), root = process.cwd(), provider = "", includePacing = true, estimatedTokens = 0) {
  if (bucketId) limits = effectiveLimits(root, model, bucketId, limits, doc);
  if (!hasQuotaLimits(limits)) return { available: true, retryAfterMs: 0 };
  const cooldown = doc.cooldowns?.[`${bucketId || "legacy"}::${model}`];
  const cooldownAt = finiteTime(cooldown?.eligibleAt);
  if (cooldownAt > now) return { available: false, retryAfterMs: cooldownAt - now, blockingDimension: "cooldown" };
  // Legacy aggregate callers have no trustworthy project identity and retain their
  // historical reservation semantics.  Production Gemini calls always pass
  // a hashed bucket, so only those calls participate in cross-process launch pacing.
  const dispatchAt = bucketId && includePacing ? finiteTime(doc.dispatches?.[`${bucketId}::${model}`]) : 0;
  if (dispatchAt > now) return { available: false, retryAfterMs: dispatchAt - now, dispatchAt, blockingDimension: "dispatch" };
  const rows = rowsFor(doc, model, bucketId, now, provider, root);
  const all = rows;
  const inWindow = (windowMs, row) => row.reservation ? row.expiresAt > now : row.t >= now - windowMs;
  const waitUntil = (rowsToCheck, limit, windowMs) => {
    if (rowsToCheck.length < limit) return null;
    const expiries = rowsToCheck.map(row => row.reservation ? row.expiresAt : row.t + windowMs).sort((a, b) => a - b);
    return expiries[Math.max(0, rowsToCheck.length - limit)];
  };
  const windows = [
    [Number(limits.monthly || 0), MONTH_WINDOW_MS, all.filter(row => inWindow(MONTH_WINDOW_MS, row) && !row.beforeEpoch)],
    [Number(limits.rpd || 0), RPD_WINDOW_MS, all.filter(row => inWindow(RPD_WINDOW_MS, row))],
    [Number(limits.rpm || 0), RPM_WINDOW_MS, all.filter(row => inWindow(RPM_WINDOW_MS, row))],
  ];
  const waits = windows.filter(([limit]) => limit > 0).map(([limit, windowMs, rows]) => waitUntil(rows, limit, windowMs)).filter(Number.isFinite);
  if (Number(limits.tpm) > 0) {
    const rowsMinute = all.filter(row => inWindow(RPM_WINDOW_MS, row));
    const tokens = rowsMinute.reduce((sum, row) => sum + row.tokens, 0);
    const requested = Math.max(0, Number(estimatedTokens) || 0);
    const limit = Number(limits.tpm);
    if (requested > limit) return {available: false, retryAfterMs: Number.MAX_SAFE_INTEGER, blockingDimension: "tpm", permanent: true};
    if (tokens + requested > limit) {
      let released = 0;
      const expiries = rowsMinute
        .map(row => ({tokens: row.tokens, at: row.reservation ? row.expiresAt : row.t + RPM_WINDOW_MS}))
        .sort((a, b) => a.at - b.at);
      for (const row of expiries) {
        released += row.tokens;
        if (tokens + requested - released <= limit) { waits.push(row.at); break; }
      }
      if (!expiries.length) return {available: false, retryAfterMs: Number.MAX_SAFE_INTEGER, blockingDimension: "tpm", permanent: true};
    }
  }
  if (limits.monthlyTpm) {
    const rowsMonth = all.filter(row => inWindow(MONTH_WINDOW_MS, row) && !row.beforeEpoch);
    if (rowsMonth.reduce((sum, row) => sum + row.tokens, 0) >= Number(limits.monthlyTpm) && rowsMonth.length)
      waits.push(Math.min(...rowsMonth.map(row => row.reservation ? row.expiresAt : row.t + MONTH_WINDOW_MS)));
  }
  if (!waits.length) return { available: true, retryAfterMs: 0 };
  return { available: false, retryAfterMs: Math.max(0, Math.min(...waits) - now) };
}

/** Record every real attempt. Failed calls count against the provider windows too. */
export function recordCall(root, model, keyIndex, tokens = 0, bucketId = null) {
  return serialize(() => mutateUsage(root, doc => {
    const key = comboKey(model, keyIndex, bucketId);
    const cutoff = Date.now() - MONTH_WINDOW_MS;
    const entries = (doc.combos[key] || []).filter(entry => entryTime(entry) >= cutoff);
    entries.push({ t: Date.now(), tokens: Number(tokens) || 0 });
    doc.combos[key] = entries;
  }));
}

/** Persist a provider-supplied Retry-After/circuit-breaker deadline in the shared bucket ledger. */
export function recordCooldown(root, model, bucketId, eligibleAt, classification = "rate-limited") {
  const at = typeof eligibleAt === "string" ? Date.parse(eligibleAt) : Number(eligibleAt);
  if (!Number.isFinite(at) || at <= Date.now()) return false;
  mutateUsage(root, doc => {
    const key = `${bucketId || "legacy"}::${model}`;
    const prior = finiteTime(doc.cooldowns?.[key]?.eligibleAt);
    if (at >= prior) doc.cooldowns[key] = { eligibleAt: at, classification, recordedAt: Date.now() };
  });
  return true;
}

/** Check a bucket without reserving it. Omitted bucketId retains legacy aggregate semantics. */
export function checkAvailability(root, model, keyIndex, limits, keyCount = undefined, bucketId = null, provider = "") {
  return availabilityDoc(readUsage(root), model, limits, bucketId, Date.now(), root, String(provider || "").trim().toLowerCase());
}

/** Predicted per-key capacity, including active reservations, for load-spreading decisions. */
export function quotaHeadroom(root, model, keyIndex, limits, bucketId = null, provider = "", estimatedTokens = 0, now = Date.now()) {
  if (bucketId) limits = effectiveLimits(root, model, bucketId, limits);
  if (!hasQuotaLimits(limits)) return {available: true, headroomRatio: 1, remaining: {rpm: Infinity, rpd: Infinity, tpm: Infinity, monthly: Infinity, monthlyTpm: Infinity}};
  const doc = readUsage(root);
  const rows = rowsFor(doc, model, bucketId, now, String(provider || "").trim().toLowerCase(), root);
  const inWindow = (windowMs, row) => row.reservation ? row.expiresAt > now : row.t >= now - windowMs;
  const minute = rows.filter(row => inWindow(RPM_WINDOW_MS, row));
  const day = rows.filter(row => inWindow(RPD_WINDOW_MS, row));
  const month = rows.filter(row => inWindow(MONTH_WINDOW_MS, row) && !row.beforeEpoch);
  const positive = value => Number(value) > 0 ? Number(value) : Infinity;
  const used = {
    rpm: minute.length,
    rpd: day.length,
    tpm: minute.reduce((sum, row) => sum + row.tokens, 0),
    monthly: month.length,
    monthlyTpm: month.reduce((sum, row) => sum + row.tokens, 0),
  };
  const requested = Math.max(0, Number(estimatedTokens) || 0);
  const remaining = {
    rpm: Math.max(0, positive(limits.rpm) - used.rpm),
    rpd: Math.max(0, positive(limits.rpd) - used.rpd),
    tpm: Math.max(0, positive(limits.tpm) - used.tpm - requested),
    monthly: Math.max(0, positive(limits.monthly) - used.monthly),
    monthlyTpm: Math.max(0, positive(limits.monthlyTpm) - used.monthlyTpm - requested),
  };
  const ratios = [
    ["rpm", positive(limits.rpm)], ["rpd", positive(limits.rpd)], ["tpm", positive(limits.tpm)],
    ["monthly", positive(limits.monthly)], ["monthlyTpm", positive(limits.monthlyTpm)],
  ].filter(([, cap]) => Number.isFinite(cap)).map(([key, cap]) => remaining[key] / cap);
  const availability = availabilityDoc(doc, model, limits, bucketId, now, root, String(provider || "").trim().toLowerCase(), true, requested);
  return {
    available: availability.available,
    retryAfterMs: availability.retryAfterMs,
    blockingDimension: availability.blockingDimension || null,
    headroomRatio: Math.min(1, ...(ratios.length ? ratios : [1])),
    remaining,
    used,
  };
}

/** Rebind old per-index rows to the current hashed key/project buckets once, preserving history. */
export function bindLegacyKeyBuckets(root, models, bucketIds = []) {
  if (!Array.isArray(bucketIds) || !bucketIds.length) return false;
  const probe = readUsage(root);
  const needsBinding = (models || []).some(model => bucketIds.some((_, keyIndex) => Array.isArray(probe.combos[comboKey(model, keyIndex, null)]) && probe.combos[comboKey(model, keyIndex, null)].length));
  if (!needsBinding) return false;
  return mutateUsage(root, doc => {
    let changed = false;
    for (const model of models || []) for (let keyIndex = 0; keyIndex < bucketIds.length; keyIndex++) {
      const old = comboKey(model, keyIndex, null), rows = doc.combos[old];
      if (!Array.isArray(rows) || !rows.length) continue;
      const target = comboKey(model, keyIndex, bucketIds[keyIndex]);
      const merged = [...(doc.combos[target] || []), ...rows];
      const seen = new Set();
      doc.combos[target] = merged.filter(row => { const id = `${entryTime(row)}:${entryTokens(row)}`; if (seen.has(id)) return false; seen.add(id); return true; });
      delete doc.combos[old];
      changed = true;
    }
    return changed;
  });
}

/** Cross-process check-and-reserve. The reservation is durable until released or its TTL expires. */
export function reserveIfAvailable(root, model, keyIndex, limits, estimatedTokens = 0, bucketId = null, maxWaitMs = DEFAULT_DISPATCH_MAX_WAIT_MS, provider = "") {
  if (bucketId) limits = effectiveLimits(root, model, bucketId, limits);
  if (!hasQuotaLimits(limits)) return true;
  const file = usageFile(root);
  return withFileLock(file, () => {
    const doc = readUsageUnlocked(root, file);
    pruneExpiredReservations(doc);
    const now = Date.now();
    // Check rolling quota without rejecting solely because this bucket's next paced
    // launch is in the future.  We reserve a concrete future slot below, but never
    // queue farther than the bounded handoff window; the caller can then defer and
    // release its worker instead of parking an episode for minutes.
    const available = availabilityDoc(doc, model, limits, bucketId, now, root, String(provider || "").trim().toLowerCase(), false, estimatedTokens);
    if (!available.available) return false;
    const paceKey = bucketId && Number(limits.rpm) > 0 ? `${bucketId}::${model}` : "";
    const intervalMs = bucketId && Number(limits.rpm) > 0
      ? Math.max(1_000, Number(limits.dispatchIntervalMs) || Math.ceil(60_000 / Number(limits.rpm)))
      : 0;
    const priorDispatchAt = paceKey ? finiteTime(doc.dispatches?.[paceKey]) : 0;
    const dispatchAt = Math.max(now, priorDispatchAt);
    if (dispatchAt - now > Math.max(0, Number(maxWaitMs) || 0)) return false;
    const reservationId = crypto.randomUUID();
    doc.reservations[reservationId] = {
      reservationId, model, keyIndex, bucketId,
      t: dispatchAt, tokens: Number(estimatedTokens) || 0,
      // The reservation remains valid from its scheduled dispatch through the
      // ordinary TTL.  This prevents another process from claiming the same
      // future RPM/TPM slot while the caller waits for its launch time.
      expiresAt: dispatchAt + 180_000,
    };
    if (paceKey) doc.dispatches[paceKey] = dispatchAt + intervalMs;
    writeUsageUnlocked(file, doc);
    return { root, key: comboKey(model, keyIndex, bucketId), id: reservationId, bucketId, dispatchAt, intervalMs };
  });
}

export function releaseReservation(handle) {
  if (!handle?.id || !handle.root) return;
  try { mutateUsage(handle.root, doc => { delete doc.reservations[handle.id]; }); } catch { /* TTL prevents permanent capacity loss */ }
}

export function mostRecentCallAt(root, model, keyIndex, bucketId = null) {
  const raw = readUsage(root).combos[comboKey(model, keyIndex, bucketId)] || [];
  return raw.reduce((latest, entry) => Math.max(latest, entryTime(entry)), 0);
}

export function mostRecentKeyUseAt(root, keyIndex, models, bucketIds = undefined) {
  let latest = 0;
  for (const model of models || []) latest = Math.max(latest, mostRecentCallAt(root, model, keyIndex, bucketIds?.[keyIndex] ?? null));
  return latest;
}

export function keyRecencyTable(root, keyCount, models, bucketIds = undefined) {
  return Array.from({ length: keyCount }, (_, keyIndex) => mostRecentKeyUseAt(root, keyIndex, models, bucketIds));
}

export function earliestAvailableAt(root, models, keyCount, geminiModelLimits, bucketIds = undefined, provider = "") {
  let best = Infinity;
  for (const model of models || []) for (let keyIndex = 0; keyIndex < keyCount; keyIndex++) {
    const limits = geminiModelLimits?.[model];
    const { retryAfterMs } = checkAvailability(root, model, keyIndex, limits, keyCount, bucketIds?.[keyIndex] ?? null, provider);
    if (retryAfterMs < best) best = retryAfterMs;
  }
  return best === Infinity ? 0 : best;
}
