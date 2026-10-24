import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {
  GeminiAdmissionError, AuthUnavailableError, UnavailableModelError, QuotaUnknownError,
  RpmExceededError, TpmExceededError, RpdExceededError, SessionLimitError,
  GeminiTimeoutError, StorageOutageError, IdempotencyConflictError, GeminiDeadlineError,
} from "./gemini_admission_errors.mjs";

export {
  GeminiAdmissionError, AuthUnavailableError, UnavailableModelError, QuotaUnknownError,
  RpmExceededError, TpmExceededError, RpdExceededError, SessionLimitError,
  GeminiTimeoutError, StorageOutageError, IdempotencyConflictError, GeminiDeadlineError,
};

export const GEMINI_RPM_WINDOW_MS = 60_000;
export const GEMINI_TPM_WINDOW_MS = 60_000;
const DEFAULT_LOCK_TIMEOUT_MS = 5_000;
const LEASE_TTL_MS = 5 * 60_000;
const LOCK_STALE_MS = 30_000;
const JOURNAL_READ_ATTEMPTS = 3;
const JOURNAL_READ_BACKOFF_MS = Object.freeze([10, 25]);
// Bounded state (2026-10-03: the journal reached 2 GiB and every read failed with ERR_FS_FILE_TOO_LARGE).
// Each commit appends one record, writes the snapshot, then truncates the journal; history is capped.
const EVENT_HISTORY_LIMIT = 500;
const TERMINAL_RESERVATION_RETENTION_MS = 48 * 60 * 60 * 1000;
const TERMINAL_RESERVATION_STATES = new Set(["RECONCILED", "RELEASED", "UNCERTAIN"]);
// W718 (2026-10-24): a terminal reservation is kept for idempotent replay of its requestId. A random UUID v4 requestId
// (llm_client non-strict calls, embeddings, Live) can never be replayed, so after a short tail for late bookkeeping it
// is dropped. Keeping them 48 h grew the state to 9,540 rows / 9.8 MB, parsed and rewritten three times per call: 46% of
// EP001 P05 wall clock. Stable requestIds (strict media, the review scheduler) keep the 48 h window.
const UNREPLAYABLE_REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UNREPLAYABLE_TERMINAL_RETENTION_MS = 2 * 60 * 1000;
const syncSleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const sha = value => crypto.createHash("sha256").update(String(value)).digest("hex");
const finiteLimit = value => value === "unlimited" || value === Infinity || value == null ? null : Number.isFinite(Number(value)) ? Number(value) : null;
const positive = value => Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null;

export function losAngelesDate(value = Date.now()) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new TypeError("clock returned an invalid date");
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const fields = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${fields.year}-${fields.month}-${fields.day}`;
}

function defaultConfig(root) {
  const file = path.join(root, "build", "config", "provider_rate_limits.json");
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function safeStateDir(root, stateDir, config) {
  const configured = stateDir || config?.geminiAdmission?.stateDir || "build/runtime/gemini_admission";
  return path.isAbsolute(configured) ? configured : path.resolve(root, configured);
}

function initialState(at) {
  return {schemaVersion: 1, updatedAt: new Date(at).toISOString(), laDate: losAngelesDate(at), scopes: {}, reservations: {}, leases: {}, dedupe: {}, journalOffset: 0, events: []};
}

function validateState(value) {
  if (!value || value.schemaVersion !== 1 || typeof value.laDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.laDate)
    || !value.scopes || typeof value.scopes !== "object" || Array.isArray(value.scopes)
    || !value.reservations || typeof value.reservations !== "object" || Array.isArray(value.reservations)
    || !value.leases || typeof value.leases !== "object" || Array.isArray(value.leases)
    || (value.dedupe != null && (typeof value.dedupe !== "object" || Array.isArray(value.dedupe)))
    || !Number.isInteger(value.journalOffset) || value.journalOffset < 0) {
    throw new StorageOutageError("Gemini admission state is malformed");
  }
  return value;
}

function fsyncDirectory(directory) {
  try { const fd = fs.openSync(directory, "r"); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } } catch { /* Windows does not expose directory fsync. */ }
}

function ensureDir(directory) {
  try { fs.mkdirSync(directory, {recursive: true}); }
  catch (error) { throw new StorageOutageError("Gemini admission state directory is unavailable", {causeCode: error.code || null}); }
}

function atomicWrite(file, value) {
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  let fd;
  try {
    fd = fs.openSync(temp, "wx", 0o600);
    fs.writeFileSync(fd, `${JSON.stringify(value)}\n`, "utf8");
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = undefined;
    fs.renameSync(temp, file);
    fsyncDirectory(path.dirname(file));
  } catch (error) {
    if (fd != null) try { fs.closeSync(fd); } catch { /* best effort */ }
    try { fs.rmSync(temp, {force: true}); } catch { /* best effort */ }
    throw new StorageOutageError("Gemini admission snapshot write failed", {causeCode: error.code || null});
  }
}

function processAlive(pid) {
  if (!Number.isInteger(Number(pid)) || Number(pid) <= 0) return false;
  try { process.kill(Number(pid), 0); return true; } catch (error) { return error.code === "EPERM"; }
}

function withLock(directory, timeoutMs, action) {
  const lockPath = path.join(directory, "lock");
  const start = Date.now();
  while (true) {
    try {
      fs.mkdirSync(lockPath);
      try { fs.writeFileSync(path.join(lockPath, "owner.json"), JSON.stringify({pid: process.pid, createdAt: Date.now()}), {flag: "wx", mode: 0o600}); }
      catch (error) { try { fs.rmSync(lockPath, {recursive: true, force: true}); } catch {} throw error; }
      break;
    } catch (error) {
      // Windows reports EPERM/EACCES while another process is deleting the same lock directory (pending delete); that
      // is contention, retried until the bounded timeout below, not a storage outage (2026-10-09 preship failure).
      const transientWindowsContention = process.platform === "win32" && ["EPERM", "EACCES"].includes(error.code);
      if (transientWindowsContention) {
        if (Date.now() - start >= timeoutMs) throw new StorageOutageError("Gemini admission lock timed out", {causeCode: error.code});
        syncSleep(10);
        continue;
      }
      if (error.code !== "EEXIST") throw new StorageOutageError("Gemini admission lock acquisition failed", {causeCode: error.code || null});
      try {
        const owner = JSON.parse(fs.readFileSync(path.join(lockPath, "owner.json"), "utf8"));
        if (Date.now() - Number(owner.createdAt || 0) > LOCK_STALE_MS && !processAlive(owner.pid)) {
          fs.rmSync(lockPath, {recursive: true, force: true});
          continue;
        }
      } catch { /* an owner file may not have been written yet */ }
      if (Date.now() - start >= timeoutMs) throw new StorageOutageError("Gemini admission lock timed out");
      syncSleep(10);
    }
  }
  try { return action(); }
  catch (error) {
    if (error instanceof GeminiAdmissionError) throw error;
    throw new StorageOutageError("Gemini admission transaction failed", {causeCode: error?.code || error?.name || null});
  } finally {
    try { fs.rmSync(lockPath, {recursive: true, force: true}); }
    catch { throw new StorageOutageError("Gemini admission lock release failed"); }
  }
}

function readJournal(file, startAt, state) {
  let bytes;
  let lastError = null;
  for (let attempt = 0; attempt < JOURNAL_READ_ATTEMPTS; attempt++) {
    try { bytes = fs.readFileSync(file); lastError = null; break; }
    catch (error) {
      if (error.code === "ENOENT") return state;
      lastError = error;
      if (attempt + 1 < JOURNAL_READ_ATTEMPTS) syncSleep(JOURNAL_READ_BACKOFF_MS[attempt] || JOURNAL_READ_BACKOFF_MS.at(-1));
    }
  }
  if (lastError) throw new StorageOutageError("Gemini admission journal read failed after bounded retries", {causeCode: lastError.code || null, repairPath: file});
  let offset = Math.max(0, Math.min(startAt, bytes.length));
  while (offset < bytes.length) {
    const end = bytes.indexOf(0x0a, offset);
    if (end < 0) break; // A concurrent append may still be writing this final record; ignore it until the next read.
    const line = bytes.subarray(offset, end).toString("utf8");
    if (!line) { offset = end + 1; continue; }
    let record;
    try { record = JSON.parse(line); }
    catch { throw new StorageOutageError("Gemini admission journal contains a corrupt complete middle record; preserve the journal and repair from its last valid snapshot before retrying", {repairPath: file, corruptOffset: offset}); }
    if (record?.schemaVersion !== 1 || !Number.isInteger(record.offset) || !record.state) throw new StorageOutageError("Gemini admission journal record is invalid; preserve the journal and repair from its last valid snapshot before retrying", {repairPath: file, corruptOffset: offset});
    if (record.offset >= startAt) state = validateState(record.state);
    offset = end + 1;
  }
  return state;
}

function laNow(clock) {
  const value = typeof clock?.now === "function" ? clock.now() : Date.now();
  return value instanceof Date ? value.getTime() : Number(value);
}

function loadState(files, now) {
  let state;
  try {
    if (!fs.existsSync(files.snapshot)) state = initialState(now);
    else state = validateState(JSON.parse(fs.readFileSync(files.snapshot, "utf8")));
    state = readJournal(files.journal, state.journalOffset, state);
  } catch (error) {
    if (error instanceof GeminiAdmissionError) throw error;
    throw new StorageOutageError("Gemini admission state could not be read", {causeCode: error?.code || null});
  }
  const today = losAngelesDate(now);
  if (state.laDate !== today) {
    for (const scope of Object.values(state.scopes)) scope.dailyUsed = 0;
    state.laDate = today;
    state.events.push({type: "daily-reset", at: new Date(now).toISOString(), laDate: today});
  }
  return state;
}

function compactState(state, now) {
  if (Array.isArray(state.events) && state.events.length > EVENT_HISTORY_LIMIT) state.events = state.events.slice(-EVENT_HISTORY_LIMIT);
  for (const [id, row] of Object.entries(state.reservations)) {
    if (TERMINAL_RESERVATION_STATES.has(row?.state)) {
      // Every transition persists, so the first compaction that sees a row terminal stamps when it became terminal.
      row.terminalAt ??= now;
      // An open Live session row is still needed by closeLiveSession, however long the session runs.
      const replayable = !UNREPLAYABLE_REQUEST_ID.test(String(row.requestId || "")) || (row.isLiveSession && row.liveClosedAt == null);
      const retention = replayable ? TERMINAL_RESERVATION_RETENTION_MS : UNREPLAYABLE_TERMINAL_RETENTION_MS;
      if (now - Math.min(Number(row.terminalAt), replayable ? Number(row.createdAt || now) : Infinity) > retention) delete state.reservations[id];
    } else if (!state.leases[row?.reservationId] && now - Number(row?.createdAt || 0) > TERMINAL_RESERVATION_RETENTION_MS) {
      // A non-terminal row without a lease is unreachable by lease recovery (a crashed writer); its usage was already counted.
      delete state.reservations[id];
    }
  }
  const windowMs = Math.max(GEMINI_RPM_WINDOW_MS, GEMINI_TPM_WINDOW_MS);
  for (const scope of Object.values(state.scopes)) {
    if (Array.isArray(scope.rollingRequests)) scope.rollingRequests = scope.rollingRequests.filter(item => now - Number(item.at) < windowMs);
    if (Array.isArray(scope.rollingTokens)) scope.rollingTokens = scope.rollingTokens.filter(item => now - Number(item.at) < windowMs);
  }
}

function persistState(files, state, now) {
  state.updatedAt = new Date(now).toISOString();
  compactState(state, now);
  ensureDir(files.directory);
  let fd;
  try {
    if (fs.existsSync(files.journal)) {
      const existing = fs.readFileSync(files.journal);
      if (existing.length && existing.at(-1) !== 0x0a) {
        const lastComplete = existing.lastIndexOf(0x0a);
        fs.truncateSync(files.journal, lastComplete + 1);
      }
    }
    fd = fs.openSync(files.journal, "a", 0o600);
    const current = fs.fstatSync(fd).size;
    const record = JSON.stringify({schemaVersion: 1, offset: current, state: {...state, journalOffset: current}}) + "\n";
    fs.writeSync(fd, record, null, "utf8");
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = undefined;
    // Snapshot points at offset 0: a crash before the truncate replays the whole journal, whose last record is this state.
    state.journalOffset = 0;
    atomicWrite(files.snapshot, state);
    fs.truncateSync(files.journal, 0);
  } catch (error) {
    if (fd != null) try { fs.closeSync(fd); } catch { /* best effort */ }
    if (error instanceof GeminiAdmissionError) throw error;
    throw new StorageOutageError("Gemini admission journal commit failed", {causeCode: error?.code || null});
  }
}

function modelLimits(config, model) {
  const published = config?.publishedLimits?.[model];
  if (!published || published.status === "zero-quota") throw new UnavailableModelError(`Gemini model ${model} has no published positive quota`, {model});
  const status = String(published.verificationStatus || published.status || "published").toLowerCase();
  if (status === "unknown" || status === "unavailable") throw new QuotaUnknownError(`Published quota is not available for ${model}`, {model});
  const admission = config?.geminiAdmission || {};
  const effective = {
    rpm: finiteLimit(published.rpm),
    tpm: finiteLimit(published.tpm),
    rpd: finiteLimit(published.rpd),
  };
  if (effective.tpm != null) effective.tpm = Math.floor(effective.tpm * Number(admission.tpmFactor ?? 0.95));
  if (effective.rpd != null) effective.rpd = Math.floor(effective.rpd * Number(admission.rpdFactor ?? 0.98));
  const configured = admission.modelCeilings?.[model] || config?.geminiConfiguredCeilings?.[model];
  for (const dimension of ["rpm", "tpm", "rpd"]) {
    const cap = finiteLimit(configured?.[dimension]);
    if (cap != null) effective[dimension] = effective[dimension] == null ? cap : Math.min(effective[dimension], cap);
  }
  return {published: {rpm: finiteLimit(published.rpm), tpm: finiteLimit(published.tpm), rpd: finiteLimit(published.rpd)}, effective};
}

function scopeKey(projectId, model, quotaScope = "model") {
  return sha(`${projectId}\u0000${model}\u0000${quotaScope}`).slice(0, 32);
}

function normalizeQuotaScope(value) {
  if (value && typeof value === "object") return String(value.id || value.name || value.type || "model").slice(0, 100);
  const text = String(value || "model").trim().toLowerCase();
  return text.replace(/[^a-z0-9:_./-]/g, "").slice(0, 100) || "model";
}

function active(items, now, windowMs) { return items.filter(item => now - Number(item.at) < windowMs && now >= Number(item.at)); }

function ensureScope(state, candidate, model, quotaScope, config) {
  if (!candidate?.projectId) throw new QuotaUnknownError("Gemini request has no known project quota identity", {model, keyFingerprint: candidate?.keyFingerprint || candidate?.fingerprint || null});
  const {published, effective} = modelLimits(config, model);
  const keyFingerprint = String(candidate.keyFingerprint || candidate.fingerprint || "");
  if (!keyFingerprint) throw new QuotaUnknownError("Gemini request has no key fingerprint", {model});
  const id = scopeKey(candidate.projectId, model, quotaScope);
  let scope = state.scopes[id];
  if (!scope) {
    scope = state.scopes[id] = {
      id, projectId: String(candidate.projectId), model, quotaScope,
      keyFingerprints: [], keyLabels: [], publishedLimits: published, effectiveLimits: effective,
      rollingRequests: [], rollingTokens: [], dailyUsed: 0, dailyLimit: effective.rpd,
      cooldownUntil: null, inFlight: 0, liveSessions: 0, sessionTokensUsed: 0,
      finalReviewReserved: Boolean(config?.geminiAdmission?.finalReviewReservation?.enabled ?? config?.geminiAdmission?.finalReviewReservation),
      verifiedSessionSlots: null, verifiedSessionTokenBudget: null,
    };
  } else {
    scope.publishedLimits = published; scope.effectiveLimits = effective; scope.dailyLimit = effective.rpd;
  }
  if (!scope.keyFingerprints.includes(keyFingerprint)) scope.keyFingerprints.push(keyFingerprint);
  const label = String(candidate.keyLabel || candidate.label || "");
  if (label && !scope.keyLabels.includes(label)) scope.keyLabels.push(label);
  return scope;
}

function reservationParams(input) {
  return {
    task: String(input.task || ""), model: String(input.model || ""), projectId: String(input.projectId || ""),
    inputTokens: Number(input.inputTokens), maxOutputTokens: Number(input.maxOutputTokens), mediaTokens: Number(input.mediaTokens || 0),
    sessionTokens: Number(input.sessionTokens || 0), priority: String(input.priority || "normal"),
  };
}

function releaseUsage(state, reservation) {
  const scope = state.scopes[reservation.scopeId];
  if (!scope) return;
  scope.rollingRequests = scope.rollingRequests.filter(row => row.reservationId !== reservation.reservationId);
  scope.rollingTokens = scope.rollingTokens.filter(row => row.reservationId !== reservation.reservationId);
  scope.dailyUsed = Math.max(0, Number(scope.dailyUsed || 0) - 1);
  scope.inFlight = Math.max(0, Number(scope.inFlight || 0) - 1);
  if (reservation.isLiveSession) {
    scope.liveSessions = Math.max(0, Number(scope.liveSessions || 0) - 1);
    scope.sessionTokensUsed = Math.max(0, Number(scope.sessionTokensUsed || 0) - Number(reservation.reservedSessionTokens || 0));
  }
}

function pressure(scope, modelTokens, now) {
  const rpmUsed = active(scope.rollingRequests, now, GEMINI_RPM_WINDOW_MS).length;
  const tpmUsed = active(scope.rollingTokens, now, GEMINI_TPM_WINDOW_MS).reduce((sum, row) => sum + Number(row.tokens || 0), 0);
  const ratio = (used, limit) => limit == null ? 0 : used / Math.max(limit, 1);
  return Math.max(ratio(rpmUsed + 1, scope.effectiveLimits.rpm), ratio(tpmUsed + modelTokens, scope.effectiveLimits.tpm), ratio(Number(scope.dailyUsed || 0) + 1, scope.dailyLimit));
}

function ensureKnownScope(config, model, requested) {
  if (!config?.geminiAdmission?.requireKnownQuotaScope) return "model";
  const scope = normalizeQuotaScope(requested || "model");
  if (!scope || scope === "unknown") throw new QuotaUnknownError("Gemini quota scope is unknown", {model});
  return scope;
}

export function createGeminiAdmission({stateDir, config = null, clock = Date, lockTimeoutMs = DEFAULT_LOCK_TIMEOUT_MS, root = process.cwd()} = {}) {
  let resolvedConfig;
  try { resolvedConfig = config || defaultConfig(root); }
  catch (error) { throw new QuotaUnknownError("Gemini quota configuration is unavailable", {causeCode: error.code || null}); }
  const directory = safeStateDir(root, stateDir, resolvedConfig);
  const files = {directory, snapshot: path.join(directory, "state.json"), journal: path.join(directory, "journal.jsonl")};
  const now = () => {
    const value = laNow(clock);
    if (!Number.isFinite(value)) throw new StorageOutageError("Gemini admission clock returned invalid time");
    return value;
  };
  const transaction = action => {
    const timestamp = now();
    try {
      ensureDir(directory);
      return withLock(directory, lockTimeoutMs, () => {
        const state = loadState(files, timestamp);
        const result = action(state, timestamp);
        if (result?.persist !== false) persistState(files, state, timestamp);
        return result?.value;
      });
    } catch (error) {
      if (error instanceof GeminiAdmissionError) throw error;
      throw new StorageOutageError("Gemini admission transaction could not complete", {causeCode: error?.code || null});
    }
  };

  function reserve({requestId, task, model, candidates = [], projectId = null, inputTokens, maxOutputTokens, mediaTokens = 0, sessionTokens = 0, priority = "normal", deadlineAt = null, quotaScope = "model", isLiveSession = false} = {}) {
    const idempotencyId = String(requestId || "").trim();
    if (!idempotencyId) throw new IdempotencyConflictError("Gemini reservation requires a stable requestId", {model});
    const input = {task, model, projectId, inputTokens, maxOutputTokens, mediaTokens, sessionTokens, priority};
    const params = reservationParams(input);
    const actualInput = positive(inputTokens), output = positive(maxOutputTokens), media = positive(mediaTokens), session = positive(sessionTokens);
    if (actualInput == null || output == null || media == null || session == null) throw new QuotaUnknownError("Gemini token estimates must be bounded non-negative numbers", {requestId: idempotencyId, model});
    if (resolvedConfig.geminiAdmission?.reserveOutputTokens !== false && output == null) throw new QuotaUnknownError("Gemini output reservation is unbounded", {requestId: idempotencyId, model});
    if (!model || !task) throw new QuotaUnknownError("Gemini reservation requires a model and task", {requestId: idempotencyId});
    const deadlineMs = deadlineAt == null ? null : (typeof deadlineAt === "number" ? deadlineAt : Date.parse(deadlineAt));
    if (deadlineMs != null && (!Number.isFinite(deadlineMs) || deadlineMs <= now())) throw new GeminiDeadlineError("Gemini request deadline has elapsed", {requestId: idempotencyId, model});
    const requestedScope = ensureKnownScope(resolvedConfig, model, quotaScope);
    const inputHash = sha(JSON.stringify(params));
    return transaction((state, timestamp) => {
      const prior = state.reservations[idempotencyId];
      if (prior) {
        if (prior.paramsHash !== inputHash) throw new IdempotencyConflictError("requestId was previously used with different Gemini parameters", {requestId: idempotencyId, model});
        // Rows store no "public" field; returning prior.public dropped reservationId and every reused requestId then
        // failed with "Gemini reservation does not exist" (2026-10-10 live actual-media qualification).
        return {persist: false, value: {...publicReservation(prior), idempotent: true}};
      }
      const choiceRows = [];
      const list = Array.isArray(candidates) ? candidates : [];
      const resolvedCandidates = list.length ? list : projectId ? [{projectId, keyFingerprint: `scope:${String(projectId).slice(0, 16)}`, keyLabel: "configured-scope"}] : [];
      if (!resolvedCandidates.length) throw new QuotaUnknownError("Gemini request has no eligible key/project candidates", {requestId: idempotencyId, model});
      let firstBlocked = null;
      // Gemini's free-tier TPM limit counts INPUT tokens. Reserving the requested maximum output (48k on most routes, 64.8k after
      // headroom) against it let only ~3 in-flight calls per key and turned a 19-key pool into a trickle of local "TPM exhausted"
      // refusals while Google accepted every call (2026-10-17 measurement). geminiAdmission.reserveOutputTokens=false counts input +
      // media only, at reservation and at reconciliation.
      const countsOutput = resolvedConfig.geminiAdmission?.reserveOutputTokens !== false;
      const tokenReservation = actualInput + media + (countsOutput ? output : 0);
      for (const candidate of resolvedCandidates) {
        const scope = ensureScope(state, candidate, model, requestedScope, resolvedConfig);
        const until = Number(scope.cooldownUntil || 0);
        const requests = active(scope.rollingRequests, timestamp, GEMINI_RPM_WINDOW_MS);
        const tokens = active(scope.rollingTokens, timestamp, GEMINI_TPM_WINDOW_MS).reduce((sum, row) => sum + Number(row.tokens || 0), 0);
        const rpm = scope.effectiveLimits.rpm, tpm = scope.effectiveLimits.tpm, rpd = scope.dailyLimit;
        const finalFlash = /^gemini-3(?:\.\d+)?-flash(?:$|-)/.test(model) && !/lite|live|transcribe/i.test(model);
        const finalPriority = priority === "final-review";
        const normalDailyLimit = finalFlash && scope.finalReviewReserved && !finalPriority && rpd != null ? Math.max(0, rpd - 1) : rpd;
        let blocked = null;
        if (until > timestamp) blocked = {type: "cooldown", retryAt: new Date(until).toISOString()};
        else if (rpm != null && requests.length >= rpm) blocked = {type: "rpm", retryAt: new Date(Math.max(timestamp + 1000, (requests[0]?.at || timestamp) + GEMINI_RPM_WINDOW_MS)).toISOString()};
        else if (tpm != null && tokens + tokenReservation > tpm) blocked = {type: "tpm", retryAt: new Date(Math.max(timestamp + 1000, (active(scope.rollingTokens, timestamp, GEMINI_TPM_WINDOW_MS)[0]?.at || timestamp) + GEMINI_TPM_WINDOW_MS)).toISOString()};
        else if (rpd != null && scope.dailyUsed >= (finalPriority ? rpd : normalDailyLimit)) blocked = {type: "rpd", retryAt: null};
        else if (isLiveSession && scope.verifiedSessionSlots == null) blocked = {type: "session", retryAt: null};
        else if (isLiveSession && scope.liveSessions >= scope.verifiedSessionSlots) blocked = {type: "session", retryAt: null};
        else if (isLiveSession && scope.verifiedSessionTokenBudget == null) blocked = {type: "session", retryAt: null};
        else if (isLiveSession && scope.sessionTokensUsed + session > scope.verifiedSessionTokenBudget) blocked = {type: "session", retryAt: null};
        if (!blocked) {
          choiceRows.push({candidate, scope, load: pressure(scope, tokenReservation, timestamp)});
        } else {
          firstBlocked ||= {blocked, scope, candidate};
        }
      }
      if (!choiceRows.length) {
        const {blocked, scope, candidate} = firstBlocked || {};
        const details = {requestId: idempotencyId, model, keyFingerprint: candidate?.keyFingerprint || candidate?.fingerprint || null, quotaScope: requestedScope, retryAt: blocked?.retryAt || null};
        if (blocked?.type === "rpm") throw new RpmExceededError("Gemini RPM rolling or one-second budget is exhausted", details);
        if (blocked?.type === "tpm") throw new TpmExceededError("Gemini TPM rolling or one-second budget is exhausted", details);
        if (blocked?.type === "rpd") throw new RpdExceededError("Gemini RPD budget is exhausted until the next Los Angeles calendar date", details);
        if (blocked?.type === "session") throw new SessionLimitError("Gemini Live session or session-token budget is exhausted", details);
        throw new QuotaUnknownError("No Gemini key is currently admissible", details);
      }
      choiceRows.sort((a, b) => a.load - b.load || a.scope.inFlight - b.scope.inFlight || Number(a.scope.cooldownUntil || 0) - Number(b.scope.cooldownUntil || 0) || String(a.candidate.keyFingerprint || a.candidate.fingerprint).localeCompare(String(b.candidate.keyFingerprint || b.candidate.fingerprint)));
      const {candidate, scope} = choiceRows[0];
      const reservationId = crypto.randomUUID();
      const keyFingerprint = String(candidate.keyFingerprint || candidate.fingerprint);
      const keyLabel = String(candidate.keyLabel || candidate.label || "");
      const expiresAt = timestamp + Number(resolvedConfig.geminiAdmission?.leaseTtlMs || LEASE_TTL_MS);
      const reservation = {
        reservationId, requestId: idempotencyId, paramsHash: inputHash, params,
        scopeId: scope.id, projectId: scope.projectId, model, task: String(task), quotaScope: requestedScope,
        keyFingerprint, keyLabel, reservedInputTokens: actualInput, reservedOutputTokens: countsOutput ? output : 0, countsOutput,
        reservedMediaTokens: media, reservedSessionTokens: session, reservedRpd: 1,
        createdAt: timestamp, expiresAt, dispatchAt: null, state: "RESERVED", latencyMs: null,
        actualTokens: null, actualInputTokens: null, actualOutputTokens: null, actualMediaTokens: null,
        providerRequestId: null,
      };
      scope.rollingRequests.push({at: timestamp, reservationId, requestId: idempotencyId});
      scope.rollingTokens.push({at: timestamp, tokens: tokenReservation, reservationId, requestId: idempotencyId});
      scope.dailyUsed = Number(scope.dailyUsed || 0) + 1;
      scope.inFlight = Number(scope.inFlight || 0) + 1;
      if (isLiveSession) {
        scope.liveSessions = Number(scope.liveSessions || 0) + 1;
        scope.sessionTokensUsed = Number(scope.sessionTokensUsed || 0) + session;
      }
      const isFinalFlash = /^gemini-3(?:\.\d+)?-flash(?:$|-)/.test(model) && !/lite|live|transcribe/i.test(model);
      if (isFinalFlash && priority === "final-review") scope.finalReviewReserved = false;
      reservation.isLiveSession = Boolean(isLiveSession);
      state.reservations[idempotencyId] = reservation;
      state.leases[reservationId] = {reservationId, requestId: idempotencyId, expiresAt, state: "RESERVED"};
      const pub = publicReservation(reservation);
      state.events.push({type: "reservation", at: new Date(timestamp).toISOString(), reservationId, requestId: idempotencyId, model, keyFingerprint, quotaScope: requestedScope});
      return {value: pub};
    });
  }

  function publicReservation(row) {
    return {
      reservationId: row.reservationId, requestId: row.requestId, keyFingerprint: row.keyFingerprint, keyLabel: row.keyLabel,
      projectId: row.projectId, model: row.model, quotaScope: row.quotaScope,
      reservedInputTokens: row.reservedInputTokens, reservedOutputTokens: row.reservedOutputTokens,
      reservedMediaTokens: row.reservedMediaTokens, reservedSessionTokens: row.reservedSessionTokens,
      reservedRpd: row.reservedRpd, expiresAt: new Date(row.expiresAt).toISOString(), state: row.state,
    };
  }

  function findReservation(state, id) {
    const direct = state.reservations[id] || state.reservations[state.leases[id]?.requestId];
    if (direct && (direct.reservationId === id || direct.requestId === id)) return direct;
    return Object.values(state.reservations).find(row => row.reservationId === id || row.requestId === id) || null;
  }

  function markDispatched({reservationId, dispatchAt = null} = {}) {
    return transaction((state, timestamp) => {
      const row = findReservation(state, String(reservationId || ""));
      if (!row) throw new IdempotencyConflictError("Gemini reservation does not exist", {requestId: String(reservationId || "")});
      if (row.state === "DISPATCHED" || row.state === "UNCERTAIN" || row.state === "RECONCILED") return {persist: false, value: publicReservation(row)};
      const at = dispatchAt == null ? timestamp : (typeof dispatchAt === "number" ? dispatchAt : Date.parse(dispatchAt));
      if (!Number.isFinite(at)) throw new GeminiTimeoutError("Gemini dispatch timestamp is invalid", {requestId: row.requestId, model: row.model});
      row.dispatchAt = at; row.state = "DISPATCHED";
      const lease = state.leases[row.reservationId]; if (lease) lease.state = "DISPATCHED";
      state.events.push({type: "dispatch", at: new Date(at).toISOString(), reservationId: row.reservationId, model: row.model, keyFingerprint: row.keyFingerprint});
      return {value: publicReservation(row)};
    });
  }

  function reconcile({reservationId, outcome = "success", actualInputTokens, actualOutputTokens, actualMediaTokens, providerRequestId = null, latencyMs = null} = {}) {
    return transaction((state, timestamp) => {
      const row = findReservation(state, String(reservationId || ""));
      if (!row) throw new IdempotencyConflictError("Gemini reservation does not exist", {requestId: String(reservationId || "")});
      if (row.state === "RECONCILED") return {persist: false, value: publicReservation(row)};
      const dispatched = row.dispatchAt != null;
      const success = String(outcome).toLowerCase() === "success";
      const used = [actualInputTokens, actualOutputTokens, actualMediaTokens].every(value => Number.isFinite(Number(value)) && Number(value) >= 0);
      const scope = state.scopes[row.scopeId];
      let releasedBeforeDispatch = false;
      if (success && dispatched && scope) scope.consecutive429 = 0;
      if (success && dispatched && used) {
        const actual = Number(actualInputTokens) + (row.countsOutput === false ? 0 : Number(actualOutputTokens)) + Number(actualMediaTokens);
        const reserved = row.reservedInputTokens + row.reservedOutputTokens + row.reservedMediaTokens;
        const delta = actual - reserved;
        const tokenEntry = scope.rollingTokens.find(item => item.reservationId === row.reservationId);
        if (tokenEntry) tokenEntry.tokens = Math.max(0, Number(tokenEntry.tokens || 0) + delta);
        row.actualInputTokens = Number(actualInputTokens); row.actualOutputTokens = Number(actualOutputTokens); row.actualMediaTokens = Number(actualMediaTokens); row.actualTokens = actual;
        row.state = "RECONCILED"; row.providerRequestId = providerRequestId == null ? null : String(providerRequestId).slice(0, 160);
        row.latencyMs = positive(latencyMs);
      } else if (!dispatched) {
        releaseUsage(state, row);
        row.state = "RELEASED";
        releasedBeforeDispatch = true;
      } else {
        row.state = "UNCERTAIN"; // Provider may have consumed the reservation; do not refund.
      }
      if (scope && !releasedBeforeDispatch) scope.inFlight = Math.max(0, Number(scope.inFlight || 0) - 1);
      delete state.leases[row.reservationId];
      state.events.push({type: success ? "reconciled" : "uncertain", at: new Date(timestamp).toISOString(), reservationId: row.reservationId, model: row.model, keyFingerprint: row.keyFingerprint, actualTokens: row.actualTokens});
      return {value: publicReservation(row)};
    });
  }

  function record429({reservationId, status = 429, bodySanitized = null, quotaMetric = null, quotaScope = "unknown", retryAfterMs = null, retryAfterRaw = null, providerRequestId = null} = {}) {
    return transaction((state, timestamp) => {
      const row = findReservation(state, String(reservationId || ""));
      if (!row) throw new IdempotencyConflictError("Gemini 429 has no matching reservation", {requestId: String(reservationId || "")});
      const scope = state.scopes[row.scopeId];
      const metric = String(quotaMetric || "").toLowerCase();
      const dimension = /rpd|requests_per_day|daily/.test(metric) ? "rpd" : /tpm|tokens_per_minute/.test(metric) ? "tpm" : /rpm|requests_per_minute/.test(metric) ? "rpm" : null;
      // W728: a 429 without a usable delay (no retry-after header, no RetryInfo) reads as 0 upstream; a zero cool-down put the key
      // straight back in rotation and turned one 429 into a storm (EP001 P05 2026-10-24: 55 ok/min, then 176 errors/min). Only a
      // positive provider delay is honoured; otherwise the key backs off exponentially over consecutive 429s until a success.
      const headerMs = Number(retryAfterMs) > 0 ? positive(retryAfterMs) : null;
      const consecutive = scope ? (scope.consecutive429 = Number(scope.consecutive429 || 0) + 1) : 1;
      const base = Number(resolvedConfig.geminiAdmission?.retryBaseMs || 1000), maxMs = Number(resolvedConfig.geminiAdmission?.retryMaxMs || 60_000);
      const fallback = Math.min(maxMs, base * 2 ** (consecutive - 1));
      const jitter = Math.floor(Math.random() * Math.max(1, Number(resolvedConfig.geminiAdmission?.retryJitterMs || 500)));
      const coolMs = headerMs == null ? fallback + jitter : Math.max(headerMs, fallback);
      const retryAt = timestamp + Math.max(coolMs, 0);
      if (scope) {
        scope.cooldownUntil = Math.max(Number(scope.cooldownUntil || 0), retryAt);
        if (dimension === "rpd" && scope.dailyLimit != null) scope.dailyUsed = Math.max(scope.dailyUsed, scope.dailyLimit);
        scope.last429 = {
          status: Number(status), quotaMetric: metric || null, quotaScope: normalizeQuotaScope(quotaScope),
          retryAfterMs: headerMs, retryAfterRaw: retryAfterRaw == null ? null : String(retryAfterRaw).slice(0, 80),
          retryDetails: {usedProviderRetryAfter: headerMs != null, fallbackMs: headerMs == null ? fallback : null, jitterMs: headerMs == null ? jitter : 0},
          providerRequestId: providerRequestId == null ? null : String(providerRequestId).slice(0, 160),
          bodySanitized: bodySanitized == null ? null : String(bodySanitized).slice(0, 1200), at: new Date(timestamp).toISOString(),
        };
      }
      if (row.dispatchAt != null) {
        row.state = "UNCERTAIN";
        if (scope) scope.inFlight = Math.max(0, Number(scope.inFlight || 0) - 1);
        delete state.leases[row.reservationId];
      }
      state.events.push({type: "provider-429", at: new Date(timestamp).toISOString(), reservationId: row.reservationId, model: row.model, keyFingerprint: row.keyFingerprint, quotaMetric: metric || null, quotaScope: normalizeQuotaScope(quotaScope), retryAt: new Date(retryAt).toISOString()});
      return {value: {retryAt: new Date(retryAt).toISOString(), cooldownMs: coolMs, dimension}};
    });
  }

  function recoverExpiredLeases() {
    return transaction((state, timestamp) => {
      const recovered = [];
      for (const [id, lease] of Object.entries(state.leases)) {
        if (Number(lease.expiresAt) > timestamp) continue;
        const row = findReservation(state, id);
        if (!row) { delete state.leases[id]; continue; }
        if (row.dispatchAt == null) { releaseUsage(state, row); row.state = "RELEASED"; }
        else {
          row.state = "UNCERTAIN"; const scope = state.scopes[row.scopeId];
          if (scope) {
            scope.inFlight = Math.max(0, Number(scope.inFlight || 0) - 1);
            if (row.isLiveSession) scope.liveSessions = Math.max(0, Number(scope.liveSessions || 0) - 1);
          }
        }
        delete state.leases[id]; recovered.push({reservationId: id, state: row.state});
      }
      if (recovered.length) state.events.push({type: "lease-recovery", at: new Date(timestamp).toISOString(), recovered});
      return {value: recovered};
    });
  }

  function configureLiveCapacity({projectId, model, keyFingerprint = null, sessionSlots = null, sessionTokenBudget = null, evidenceStatus = "QUALIFIED"} = {}) {
    if (evidenceStatus !== "QUALIFIED" || !Number.isInteger(Number(sessionSlots)) || Number(sessionSlots) < 1 || !Number.isFinite(Number(sessionTokenBudget)) || Number(sessionTokenBudget) <= 0) throw new QuotaUnknownError("Live session capacity requires qualified evidence", {model, keyFingerprint});
    return transaction((state, timestamp) => {
      const candidate = {projectId, keyFingerprint: keyFingerprint || `live:${sha(projectId).slice(0, 16)}`, keyLabel: "live-session"};
      const scope = ensureScope(state, candidate, model, "model", resolvedConfig);
      scope.verifiedSessionSlots = Number(sessionSlots); scope.verifiedSessionTokenBudget = Number(sessionTokenBudget);
      scope.sessionTokensUsed = Number(scope.sessionTokensUsed || 0);
      state.events.push({type: "live-capacity-qualified", at: new Date(timestamp).toISOString(), model, keyFingerprint: candidate.keyFingerprint, sessionSlots: scope.verifiedSessionSlots, sessionTokenBudget: scope.verifiedSessionTokenBudget});
      return {value: {...scope}};
    });
  }

  function reserveFinalReviewBudget({model, candidates = [], projectId = null} = {}) {
    if (!/^gemini-3(?:\.\d+)?-flash(?:$|-)/.test(String(model || "")) || /lite|live|transcribe/i.test(String(model || ""))) throw new QuotaUnknownError("Final watch-through budget must use a configured Gemini 3 flash model", {model});
    return transaction((state, timestamp) => {
      const rows = Array.isArray(candidates) ? candidates : [];
      const resolved = rows.length ? rows : projectId ? [{projectId, keyFingerprint: `scope:${String(projectId).slice(0, 16)}`, keyLabel: "configured-scope"}] : [];
      if (!resolved.length) throw new QuotaUnknownError("Final review reservation has no known project candidates", {model});
      for (const candidate of resolved) {
        const scope = ensureScope(state, candidate, model, "model", resolvedConfig);
        if (scope.dailyLimit != null && scope.dailyUsed >= scope.dailyLimit) continue;
        scope.finalReviewReserved = true;
        state.events.push({type: "final-review-budget-reserved", at: new Date(timestamp).toISOString(), model, keyFingerprint: candidate.keyFingerprint || candidate.fingerprint});
        return {value: {reserved: true, projectId: scope.projectId, model, dailyBalance: scope.dailyLimit == null ? null : Math.max(0, scope.dailyLimit - scope.dailyUsed)}};
      }
      throw new RpdExceededError("No Gemini flash RPD capacity remains for a final-review reservation", {model});
    });
  }

  function closeLiveSession({reservationId, actualSessionTokens = null} = {}) {
    return transaction((state, timestamp) => {
      const row = findReservation(state, String(reservationId || ""));
      if (!row?.isLiveSession) throw new IdempotencyConflictError("Live session reservation is unknown", {requestId: String(reservationId || "")});
      const scope = state.scopes[row.scopeId];
      if (scope) {
        scope.liveSessions = Math.max(0, Number(scope.liveSessions || 0) - 1);
        if (Number.isFinite(Number(actualSessionTokens)) && Number(actualSessionTokens) >= 0 && row.state === "RECONCILED") {
          scope.sessionTokensUsed = Math.max(0, Number(scope.sessionTokensUsed || 0) - row.reservedSessionTokens + Number(actualSessionTokens));
        }
      }
      row.liveClosedAt = timestamp;
      state.events.push({type: "live-session-closed", at: new Date(timestamp).toISOString(), reservationId: row.reservationId, model: row.model});
      return {value: publicReservation(row)};
    });
  }

  function claimDedupe({mediaHash, taskContractHash, modelVersion, requestId} = {}) {
    const media = String(mediaHash || "").trim().toLowerCase();
    const contract = String(taskContractHash || "").trim().toLowerCase();
    const version = String(modelVersion || "").trim();
    if (!/^[a-f0-9]{32,128}$/.test(media) || !/^[a-f0-9]{32,128}$/.test(contract) || !version) throw new QuotaUnknownError("Gemini dedupe requires media, task-contract, and model-version hashes");
    const key = sha(`${media}\u0000${contract}\u0000${version}`);
    return transaction((state, timestamp) => {
      state.dedupe ||= {};
      const existing = state.dedupe[key];
      if (existing) return {persist: false, value: {claimed: false, requestId: existing.requestId, status: existing.status, observationId: existing.observationId || null}};
      const id = String(requestId || crypto.randomUUID());
      state.dedupe[key] = {requestId: id, mediaHash: media, taskContractHash: contract, modelVersion: version, status: "pending", claimedAt: new Date(timestamp).toISOString()};
      state.events.push({type: "dedupe-claimed", at: new Date(timestamp).toISOString(), requestId: id, modelVersion: version});
      return {value: {claimed: true, requestId: id, status: "pending"}};
    });
  }

  function completeDedupe({mediaHash, taskContractHash, modelVersion, observationId = null, status = "complete"} = {}) {
    const key = sha(`${String(mediaHash || "").trim().toLowerCase()}\u0000${String(taskContractHash || "").trim().toLowerCase()}\u0000${String(modelVersion || "").trim()}`);
    return transaction((state, timestamp) => {
      const row = state.dedupe?.[key];
      if (!row) return {persist: false, value: false};
      row.status = String(status); row.observationId = observationId == null ? null : String(observationId).slice(0, 160);
      row.completedAt = new Date(timestamp).toISOString();
      return {value: true};
    });
  }

  function getMetrics({model = null, keyFingerprint = null} = {}) {
    return transaction((state, timestamp) => {
      const scopes = Object.values(state.scopes).filter(scope => (!model || scope.model === model) && (!keyFingerprint || scope.keyFingerprints.includes(keyFingerprint)));
      const reservations = Object.values(state.reservations).filter(row => (!model || row.model === model) && (!keyFingerprint || row.keyFingerprint === keyFingerprint));
      const perKeyModel = {};
      for (const row of reservations) {
        const key = `${row.keyFingerprint}:${row.model}`;
        const summary = perKeyModel[key] ||= {keyFingerprint: row.keyFingerprint, model: row.model, keyLabel: row.keyLabel, requests: 0, reservedTokens: 0, actualTokens: 0, latencyMs: [], queueAgeMs: []};
        summary.requests += 1;
        summary.reservedTokens += row.reservedInputTokens + row.reservedOutputTokens + row.reservedMediaTokens;
        summary.actualTokens += Number(row.actualTokens || 0);
        if (row.latencyMs != null) summary.latencyMs.push(row.latencyMs);
        summary.queueAgeMs.push(Math.max(0, Number(row.dispatchAt || row.createdAt) - row.createdAt));
      }
      return {value: {
        generatedAt: new Date(timestamp).toISOString(), laDate: state.laDate, perKeyModel: Object.values(perKeyModel),
        scopes: scopes.map(scope => ({projectId: scope.projectId, model: scope.model, quotaScope: scope.quotaScope, keyFingerprints: [...scope.keyFingerprints], effectiveLimits: scope.effectiveLimits, requestsInRollingMinute: active(scope.rollingRequests, timestamp, GEMINI_RPM_WINDOW_MS).length, reservedTokensInRollingMinute: active(scope.rollingTokens, timestamp, GEMINI_TPM_WINDOW_MS).reduce((sum, row) => sum + Number(row.tokens || 0), 0), dailyUsed: scope.dailyUsed, dailyBalance: scope.dailyLimit == null ? null : Math.max(0, scope.dailyLimit - scope.dailyUsed), finalReviewReserved: Boolean(scope.finalReviewReserved), cooldownUntil: scope.cooldownUntil ? new Date(scope.cooldownUntil).toISOString() : null, liveSessions: scope.liveSessions, verifiedSessionSlots: scope.verifiedSessionSlots, verifiedSessionTokenBudget: scope.verifiedSessionTokenBudget, sessionTokensUsed: scope.sessionTokensUsed || 0, last429: scope.last429 || null})),
        queueAgeMs: reservations.map(row => Math.max(0, timestamp - row.createdAt)),
      }};
    });
  }

  function submitUsageReservation(args) { return reserve(args); }

  return {reserve, markDispatched, reconcile, record429, recoverExpiredLeases, getMetrics, metrics: getMetrics, configureLiveCapacity, reserveFinalReviewBudget, closeLiveSession, claimDedupe, completeDedupe, submitUsageReservation, stateDir: directory, config: resolvedConfig};
}

export function isGeminiModel(model) { return /^(?:gemini|gemma)-/i.test(String(model || "")); }
export function getGeminiAdmission(config = null, options = {}) { return createGeminiAdmission({...options, config: config || options.config}); }
