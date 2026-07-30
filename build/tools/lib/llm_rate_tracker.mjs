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

const FILE = (root) => path.join(root, "build", "analytics", "llm_gemini_usage.json");
const RPM_WINDOW_MS = 60 * 1000;
const RPD_WINDOW_MS = 24 * 60 * 60 * 1000;

function readUsage(root) {
  try {
    const doc = JSON.parse(fs.readFileSync(FILE(root), "utf8"));
    return doc && typeof doc === "object" && doc.combos ? doc : { schemaVersion: 1, combos: {} };
  } catch {
    return { schemaVersion: 1, combos: {} };
  }
}

function writeUsage(root, doc) {
  const file = FILE(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(doc, null, 2)}\n`);
  fs.renameSync(temp, file);
}

const comboKey = (model, keyIndex) => `${model}::${keyIndex}`;

/** Record a real call attempt against (model, keyIndex) -- call this on EVERY attempt, success or failure; both count against the provider's own RPM/RPD/TPM ceiling regardless of how llm_client.mjs classifies the response. tokens is the request+response token count when known (0 if not, e.g. a call that failed before any usage was returned). */
export function recordCall(root, model, keyIndex, tokens = 0) {
  const doc = readUsage(root);
  const key = comboKey(model, keyIndex);
  const now = Date.now();
  const cutoff = now - RPD_WINDOW_MS;
  const entries = (doc.combos[key] || []).filter((e) => (typeof e === "number" ? e : e.t) >= cutoff);
  entries.push({ t: now, tokens: Number(tokens) || 0 });
  doc.combos[key] = entries;
  writeUsage(root, doc);
}

/**
 * @param {object} limits - {rpm, rpd, tpm} for this model, from llm_routing.json's geminiModelLimits
 * @returns {{available:boolean, retryAfterMs:number}} retryAfterMs is 0 when available, otherwise
 *   the shortest wait (from now) until whichever window (RPM/RPD/TPM) frees first.
 */
export function checkAvailability(root, model, keyIndex, limits) {
  if (!limits || !limits.rpm || !limits.rpd) return { available: true, retryAfterMs: 0 }; // unknown model -- don't block on data we don't have
  const doc = readUsage(root);
  const now = Date.now();
  // Older entries recorded before TPM tracking existed are bare numbers -- normalize both shapes.
  const raw = (doc.combos[comboKey(model, keyIndex)] || []).map((e) => (typeof e === "number" ? { t: e, tokens: 0 } : e));
  const withinDay = raw.filter((e) => e.t >= now - RPD_WINDOW_MS);
  const withinMinute = withinDay.filter((e) => e.t >= now - RPM_WINDOW_MS);

  if (withinDay.length >= limits.rpd) {
    const oldest = Math.min(...withinDay.map((e) => e.t));
    return { available: false, retryAfterMs: Math.max(0, oldest + RPD_WINDOW_MS - now) };
  }
  if (withinMinute.length >= limits.rpm) {
    const oldest = Math.min(...withinMinute.map((e) => e.t));
    return { available: false, retryAfterMs: Math.max(0, oldest + RPM_WINDOW_MS - now) };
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
function inFlightEntries(key, now) {
  const arr = (inFlight.get(key) || []).filter((e) => now - e.t < RPD_WINDOW_MS);
  inFlight.set(key, arr);
  return arr;
}

// PER-KEY COOLDOWN (2026-07-30, user-directed, live dashboard evidence: real free-tier RPM/TPM for
// gemini-3.1-flash-lite and gemini-3.5-flash-lite is being consumed almost together on the SAME key
// even though this tracker books them as two independent per-model combos -- the dashboard's
// "Project" grouping shows a shared per-key ceiling in practice, not a clean per-model split, so
// firing both models back-to-back on one key overshoots faster than a per-combo RPM check alone can
// react to. User's fix: pace every call on a given key at least this far apart, regardless of which
// model it's for. 70s is a deliberately heavy buffer relative to the tightest real ceiling seen
// (15 RPM = one call per 4s in theory) -- the buffer is the whole point, not a computed minimum.
const KEY_COOLDOWN_MS = 70 * 1000;
const inFlightKeyUse = new Map(); // keyIndex -> last reservation timestamp (this process only)
/** True if keyIndex has had a real or reserved call (any model) within KEY_COOLDOWN_MS, checking
 * both the persisted cross-process ledger (via mostRecentKeyUseAt) and this process's own in-flight
 * reservations (a call already fired but not yet persisted). */
function keyOnCooldown(root, keyIndex, models, now) {
  const persistedLast = mostRecentKeyUseAt(root, keyIndex, models);
  const inProcessLast = inFlightKeyUse.get(keyIndex) || 0;
  const last = Math.max(persistedLast, inProcessLast);
  return last > 0 && now - last < KEY_COOLDOWN_MS;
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
export function reserveIfAvailable(root, model, keyIndex, limits, estimatedTokens = 0, cooldownModels = null) {
  if (!limits || !limits.rpm || !limits.rpd) return true; // unknown model -- don't block on data we don't have
  const now = Date.now();
  // Per-key cooldown check FIRST -- cheapest reject, and the real-world overshoot cause this session
  // (shared per-key ceiling across model variants the per-combo checks below can't see).
  if (cooldownModels && keyOnCooldown(root, keyIndex, cooldownModels, now)) return false;
  const key = comboKey(model, keyIndex);
  const persisted = (readUsage(root).combos[key] || []).map((e) => (typeof e === "number" ? { t: e, tokens: 0 } : e)).filter((e) => e.t >= now - RPD_WINDOW_MS);
  const reserved = inFlightEntries(key, now);
  const dayCount = persisted.length + reserved.length;
  if (dayCount >= limits.rpd) return false;
  const minuteCount = persisted.filter((e) => e.t >= now - RPM_WINDOW_MS).length + reserved.filter((e) => e.t >= now - RPM_WINDOW_MS).length;
  if (minuteCount >= limits.rpm) return false;
  if (limits.tpm) {
    const tokensThisMinute = persisted.filter((e) => e.t >= now - RPM_WINDOW_MS).reduce((sum, e) => sum + (e.tokens || 0), 0)
      + reserved.filter((e) => e.t >= now - RPM_WINDOW_MS).reduce((sum, e) => sum + (e.tokens || 0), 0);
    if (tokensThisMinute + estimatedTokens > limits.tpm) return false;
  }
  reserved.push({ t: now, tokens: estimatedTokens });
  inFlight.set(key, reserved);
  if (cooldownModels) inFlightKeyUse.set(keyIndex, now); // starts this key's 70s cooldown immediately, not on completion
  return true;
}
/** Release an in-process reservation once the real call has resolved (recordCall persists the
 * actual entry separately -- this only frees the temporary in-flight slot). */
export function releaseReservation(model, keyIndex) {
  const key = comboKey(model, keyIndex);
  const arr = inFlight.get(key);
  if (arr && arr.length) arr.pop();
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
      const { retryAfterMs } = checkAvailability(root, model, keyIndex, limits);
      if (retryAfterMs < best) best = retryAfterMs;
    }
  }
  return best === Infinity ? 0 : best;
}
