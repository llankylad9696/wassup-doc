// GEMINI RATE-LIMIT TRACKER (2026-07-29, user-provided the real per-model RPM/RPD numbers off their
// AI Studio dashboard -- build/config/llm_routing.json's geminiModelLimits). Before this file,
// llm_client.mjs only found out a (model, key) combo was exhausted by actually calling it and
// getting a 429/403 back -- correct but wasteful: every process that hits an already-exhausted
// combo pays a real network round-trip (and, worse, requestJson's retry/backoff budget) just to
// relearn something a PRIOR call already proved. Persisting real call timestamps per combo lets a
// caller check "have I already made RPM calls to this combo in the last 60s, or RPD calls in the
// last 24h" BEFORE spending a request, and -- the actual ask -- lets the orchestrator compute a
// genuine "nothing is available until this timestamp" answer instead of guessing a retry interval.
//
// Single JSON file, not a database: this project's call volume (hundreds/day, not thousands/sec)
// never needs more than an array of ISO timestamps per combo, pruned to the last 24h on every write.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const FILE = (root) => path.join(root, "build", "analytics", "llm_gemini_usage.json");
export const RPM_WINDOW_MS = 60 * 1000;
export const RPD_WINDOW_MS = 24 * 60 * 60 * 1000;

// IN-MEMORY MTIME CACHE (P5, 2026-08-05, efficiency audit finding): checkAvailability/
// reserveIfAvailable/recordCall each independently call readUsage, and under a real review pool
// this file re-parsed the whole usage JSON (hundreds of KB after a long run) on every single one of
// those calls -- confirmed as a real throughput bottleneck (~205 full parses per LLM call observed).
// Cache the parsed doc keyed by the file's own mtime: a cache hit skips both the read and the parse
// entirely; a miss (file genuinely changed -- including by another process writing it) re-reads.
// This is strictly an efficiency change: correctness is unaffected because the cache is invalidated
// by the file's real mtime, not a fixed TTL, so a write from any process (including this one, via
// writeUsage below) is always visible on the next read.
let cache = null; // { doc, mtimeMs }
function readUsage(root) {
  const file = FILE(root);
  try {
    const mtimeMs = fs.statSync(file).mtimeMs;
    if (cache && cache.file === file && cache.mtimeMs === mtimeMs) return cache.doc;
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    const normalized = doc && typeof doc === "object" && doc.combos ? doc : { schemaVersion: 1, combos: {} };
    cache = { file, doc: normalized, mtimeMs };
    return normalized;
  } catch {
    if (!cache || cache.file !== file) cache = { file, doc: { schemaVersion: 1, combos: {} }, mtimeMs: -1 };
    return cache.doc;
  }
}

function writeUsage(root, doc) {
  const file = FILE(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // RANDOM TEMP SUFFIX (P1b, 2026-08-05): every other writer in this repo (llm_client.mjs:62/85)
  // suffixes its temp file with crypto.randomBytes(4) -- this was the one holdout using a bare
  // `${file}.${process.pid}.tmp`. Node's own single-threaded sync I/O means one process can't race
  // itself, but this repo runs multiple concurrent node processes under the review pool, and a
  // fixed PID-only name is still a real collision risk if two invocations ever share a PID space
  // (e.g. a spawned child inheriting a parent's pid-based path convention) -- match the safer
  // pattern used everywhere else rather than being the one inconsistent writer.
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(doc, null, 2)}\n`);
  fs.renameSync(temp, file);
  // Prime the cache with the doc we just wrote, keyed by the real post-rename mtime, so the very
  // next readUsage in this process (recordCall's own callers often check availability again right
  // after recording) doesn't need a redundant stat+parse round-trip for content we already have.
  try { cache = { file, doc, mtimeMs: fs.statSync(file).mtimeMs }; } catch { /* best-effort priming only */ }
}

// IN-PROCESS SERIALIZATION (P1b, 2026-08-05): recordCall's readUsage-then-writeUsage is a
// read-modify-write with no lock. A single node process is synchronous internally, so back-to-back
// synchronous calls can't interleave -- but recordCall is invoked from many async call sites
// (REVIEW_CONCURRENCY=48 lanes), and a future caller could easily wrap the read/write in an async
// boundary (e.g. moving to fs.promises) without noticing the invariant this relies on. Chaining every
// call through one promise queue makes the ordering guarantee explicit and race-proof regardless of
// how the I/O underneath is implemented, cheaply (this is low-volume: hundreds of calls/day).
let writeQueue = Promise.resolve();
function serialize(fn) {
  const result = writeQueue.then(fn, fn);
  writeQueue = result.then(() => {}, () => {});
  return result;
}

const comboKey = (model, keyIndex) => `${model}::${keyIndex}`;

/** Record a real call attempt against (model, keyIndex) -- call this on EVERY attempt, success or failure; both count against the provider's own RPM/RPD/TPM ceiling regardless of how llm_client.mjs classifies the response. tokens is the request+response token count when known (0 if not, e.g. a call that failed before any usage was returned). */
export function recordCall(root, model, keyIndex, tokens = 0) {
  return serialize(() => {
    const doc = readUsage(root);
    const key = comboKey(model, keyIndex);
    const now = Date.now();
    const cutoff = now - RPD_WINDOW_MS;
    const entries = (doc.combos[key] || []).filter((e) => (typeof e === "number" ? e : e.t) >= cutoff);
    entries.push({ t: now, tokens: Number(tokens) || 0 });
    doc.combos[key] = entries;
    writeUsage(root, doc);
  });
}

/**
 * @param {object} limits - {rpm, rpd, tpm} for this model, from llm_routing.json's geminiModelLimits
 * @returns {{available:boolean, retryAfterMs:number}} retryAfterMs is 0 when available, otherwise
 *   the shortest wait (from now) until whichever window (RPM/RPD/TPM) frees first.
 */
function modelPersistedEntries(root, model, now) {
  const doc = readUsage(root);
  const prefix = `${model}::`;
  const entries = [];
  for (const [key, rawEntries] of Object.entries(doc.combos || {})) {
    if (!key.startsWith(prefix)) continue;
    for (const e of rawEntries || []) {
      const normalized = typeof e === "number" ? { t: e, tokens: 0 } : e;
      if (normalized && Number(normalized.t) >= now - RPD_WINDOW_MS) entries.push(normalized);
    }
  }
  return entries;
}

function modelInFlightEntries(model, now) {
  const prefix = `${model}::`;
  const entries = [];
  for (const [key, rawEntries] of inFlight.entries()) {
    if (!key.startsWith(prefix)) continue;
    const kept = (rawEntries || []).filter((e) => now - e.t < RPD_WINDOW_MS);
    inFlight.set(key, kept);
    entries.push(...kept);
  }
  return entries;
}

export function checkAvailability(root, model, keyIndex, limits, keyCount = undefined) {
  if (!limits || !limits.rpm || !limits.rpd) return { available: true, retryAfterMs: 0 }; // unknown model -- don't block on data we don't have
  const now = Date.now();
  // Dashboard quotas are project/model-wide: API keys rotate credentials, but do not multiply the
  // model's RPM/TPM/RPD bucket. Aggregate every key for this model rather than treating each combo
  // as an independent allowance (the old behavior caused a real 429 storm with 19 keys).
  const raw = modelPersistedEntries(root, model, now);
  const withinDay = raw.filter((e) => e.t >= now - RPD_WINDOW_MS);
  const withinMinute = withinDay.filter((e) => e.t >= now - RPM_WINDOW_MS);

  // nthOldestExpiry: when the window already holds MORE than `limit` calls (possible if calls were
  // recorded in a burst before this check ran), waiting only for the single oldest entry to expire
  // still leaves the count at/over the limit -- the correct wait is for enough of the oldest entries
  // to expire that the count drops strictly below the limit.
  const nthOldestExpiry = (entries, limit, windowMs) => {
    const over = entries.length - limit + 1;
    const sorted = entries.map((e) => e.t).sort((a, b) => a - b);
    return sorted[Math.max(0, over - 1)] + windowMs;
  };
  if (withinDay.length >= limits.rpd) {
    return { available: false, retryAfterMs: Math.max(0, nthOldestExpiry(withinDay, limits.rpd, RPD_WINDOW_MS) - now) };
  }
  if (withinMinute.length >= limits.rpm) {
    return { available: false, retryAfterMs: Math.max(0, nthOldestExpiry(withinMinute, limits.rpm, RPM_WINDOW_MS) - now) };
  }
  if (limits.tpm) {
    const tokensThisMinute = withinMinute.reduce((sum, e) => sum + e.tokens, 0);
    if (tokensThisMinute >= limits.tpm) {
      const oldest = Math.min(...withinMinute.map((e) => e.t));
      return { available: false, retryAfterMs: Math.max(0, oldest + RPM_WINDOW_MS - now) };
    }
  }
  return { available: true, retryAfterMs: 0 };
}

/**
 * Across every (model, keyIndex) combo in the pool, find the one that becomes available soonest.
 * Used when every combo is currently rate-limited -- gives the orchestrator (or a human) a real
 * "come back at this timestamp" answer instead of retry-hammering blind.
 */
// IN-PROCESS RESERVATION (2026-07-30, fixes a confirmed real overshoot -- user's own AI Studio
// dashboard showed gemini-3.1-flash-lite at 532/500 RPD). checkAvailability alone only reads the
// file as of the last completed call; under --all's concurrency pool, N async reviewItem() calls
// each read the SAME on-disk state (no in-flight call has been recorded yet, because recordCall
// only ran after the network response came back), so all N pick the same combo and all fire real
// requests before any of them persists -- overshooting the limit by up to (N-1). reserveIfAvailable
// closes the window: it is called synchronously, with no `await` between checking and marking the
// slot taken, so no other async task in this process can interleave between the check and the
// reservation (Node is single-threaded; control only yields at an `await`). The reservation is
// released (not persisted) once the real call finishes -- recordCall still persists the real entry
// to the file exactly as before, so cross-process/file-based tracking is unaffected.
const inFlight = new Map();
// Monotonic id so releaseReservation can remove the CALLER's entry rather than whichever happens to
// be last. Process-local and never persisted -- in-flight slots do not outlive the process.
let reservationSeq = 0;
function inFlightEntries(key, now) {
  const arr = (inFlight.get(key) || []).filter((e) => now - e.t < RPD_WINDOW_MS);
  inFlight.set(key, arr);
  return arr;
}
/** Synchronous check-and-reserve for one (model, keyIndex) combo. Returns true and reserves the
 * slot in-process if the combined persisted+in-flight RPM/RPD/TPM counts are still under limits;
 * returns false (no reservation made) otherwise. Call releaseReservation once the real call
 * resolves either way.
 * TPM RESERVATION (2026-07-30, fixes a confirmed live 429 storm): this function previously only
 * reserved against RPM/RPD call counts -- checkAvailability (the read-only pre-check) already
 * accounted for TPM, but the actual concurrency-safe reservation gate did not. Under the 48-lane
 * concurrency pool, every lane could pass the RPM/RPD reservation for the same combo and all fire
 * real requests before any of their token usage was persisted, blowing straight through the TPM
 * ceiling with zero in-process protection -- confirmed live as a wall of real 429s on
 * gemini-3.5-flash-lite/gemini-3.1-flash-lite despite the persisted ledger showing every combo
 * "clear". estimatedTokens is a conservative pre-call guess (real usage is only known after the
 * response returns); reserving against the guess is strictly safer than not reserving at all. */
export function reserveIfAvailable(root, model, keyIndex, limits, estimatedTokens = 0) {
  if (!limits || !limits.rpm || !limits.rpd) return true; // unknown model -- don't block on data we don't have
  const key = comboKey(model, keyIndex);
  const now = Date.now();
  const persisted = modelPersistedEntries(root, model, now);
  const reserved = modelInFlightEntries(model, now);
  const ownReservations = inFlightEntries(key, now);
  const dayCount = persisted.length + reserved.length;
  if (dayCount >= limits.rpd) return false;
  const minuteCount = persisted.filter((e) => e.t >= now - RPM_WINDOW_MS).length + reserved.filter((e) => e.t >= now - RPM_WINDOW_MS).length;
  if (minuteCount >= limits.rpm) return false;
  if (limits.tpm) {
    const tokensThisMinute = persisted.filter((e) => e.t >= now - RPM_WINDOW_MS).reduce((sum, e) => sum + (e.tokens || 0), 0)
      + reserved.filter((e) => e.t >= now - RPM_WINDOW_MS).reduce((sum, e) => sum + (e.tokens || 0), 0);
    if (tokensThisMinute + estimatedTokens > limits.tpm) return false;
  }
  const id = ++reservationSeq;
  ownReservations.push({ t: now, tokens: estimatedTokens, id });
  inFlight.set(key, ownReservations);
  return { key, id };
}
/** Release an in-process reservation once the real call has resolved (recordCall persists the
 * actual entry separately -- this only frees the temporary in-flight slot).
 *
 * TAKES THE HANDLE returned by reserveIfAvailable, not (model, keyIndex) (2026-08-06). It used to
 * pop() the LAST in-flight entry for the combo, which is only correct if reservations resolve in
 * the order they were made. They do not: under the 48-lane concurrency pool, a lane that reserved
 * 100 estimated tokens and finished fast would pop the entry of a lane that reserved 5000 and is
 * still running. The COUNT stayed balanced, which is why this survived review, but the TOKENS did
 * not -- the tracker then believed 100 tokens were in flight while 5000 really were, under-reserving
 * TPM. That is precisely the ceiling this reservation gate was added to defend (see the 2026-07-30
 * note above: a confirmed live 429 storm). Removing the caller's own entry by id makes the
 * accounting correct regardless of completion order. */
export function releaseReservation(handle) {
  if (!handle || !handle.key || !handle.id) return; // unknown-model reservations hold no slot
  const arr = inFlight.get(handle.key);
  if (!arr) return;
  const at = arr.findIndex((e) => e.id === handle.id);
  if (at >= 0) arr.splice(at, 1);
}

/** Timestamp (ms) of the most recent recorded call against this (model, keyIndex) combo, or 0 if
 * never used. Used to prefer idle combos over recently-hammered ones -- see mostRecentKeyUseAt for
 * the per-key (across-all-models) version used to give a whole key a real cooldown window. */
export function mostRecentCallAt(root, model, keyIndex) {
  const raw = readUsage(root).combos[comboKey(model, keyIndex)] || [];
  const timestamps = raw.map((e) => (typeof e === "number" ? e : e.t));
  return timestamps.length ? Math.max(...timestamps) : 0;
}

/** Timestamp (ms) of the most recent recorded call against this keyIndex on ANY model -- lets the
 * caller give a whole key a real day-long rest (2026-07-30, user-directed: "stay off keys we have
 * used for the last 24 hours for a day or so so they can cooldown") instead of only load-balancing
 * within one model's combo list. */
export function mostRecentKeyUseAt(root, keyIndex, models) {
  let latest = 0;
  for (const model of models) {
    const at = mostRecentCallAt(root, model, keyIndex);
    if (at > latest) latest = at;
  }
  return latest;
}

/** Bulk version of mostRecentKeyUseAt -- reads the usage file ONCE (not once per keyIndex/model
 * pair) and returns a plain array indexed by keyIndex. Use this in a sort comparator instead of
 * calling mostRecentKeyUseAt per comparison, which would re-read the file O(n log n) times. */
export function keyRecencyTable(root, keyCount, models) {
  const doc = readUsage(root);
  const table = new Array(keyCount).fill(0);
  for (const model of models) {
    for (let keyIndex = 0; keyIndex < keyCount; keyIndex++) {
      const raw = doc.combos[comboKey(model, keyIndex)] || [];
      for (const e of raw) {
        const t = typeof e === "number" ? e : e.t;
        if (t > table[keyIndex]) table[keyIndex] = t;
      }
    }
  }
  return table;
}

export function earliestAvailableAt(root, models, keyCount, geminiModelLimits) {
  let best = Infinity;
  for (const model of models) {
    const limits = geminiModelLimits?.[model];
    for (let keyIndex = 0; keyIndex < keyCount; keyIndex++) {
      const { retryAfterMs } = checkAvailability(root, model, keyIndex, limits, keyCount);
      if (retryAfterMs < best) best = retryAfterMs;
    }
  }
  return best === Infinity ? 0 : best;
}
