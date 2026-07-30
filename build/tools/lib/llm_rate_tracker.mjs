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
function inFlightTimestamps(key, now) {
  const arr = (inFlight.get(key) || []).filter((t) => now - t < RPD_WINDOW_MS);
  inFlight.set(key, arr);
  return arr;
}
/** Synchronous check-and-reserve for one (model, keyIndex) combo. Returns true and reserves the
 * slot in-process if the combined persisted+in-flight count is still under limits; returns false
 * (no reservation made) if the combo is already at its RPM or RPD ceiling. Call releaseReservation
 * once the real call resolves either way. */
export function reserveIfAvailable(root, model, keyIndex, limits) {
  if (!limits || !limits.rpm || !limits.rpd) return true; // unknown model -- don't block on data we don't have
  const key = comboKey(model, keyIndex);
  const now = Date.now();
  const persisted = (readUsage(root).combos[key] || []).map((e) => (typeof e === "number" ? { t: e } : e)).filter((e) => e.t >= now - RPD_WINDOW_MS);
  const reserved = inFlightTimestamps(key, now);
  const dayCount = persisted.length + reserved.length;
  if (dayCount >= limits.rpd) return false;
  const minuteCount = persisted.filter((e) => e.t >= now - RPM_WINDOW_MS).length + reserved.filter((t) => t >= now - RPM_WINDOW_MS).length;
  if (minuteCount >= limits.rpm) return false;
  reserved.push(now);
  inFlight.set(key, reserved);
  return true;
}
/** Release an in-process reservation once the real call has resolved (recordCall persists the
 * actual entry separately -- this only frees the temporary in-flight slot). */
export function releaseReservation(model, keyIndex) {
  const key = comboKey(model, keyIndex);
  const arr = inFlight.get(key);
  if (arr && arr.length) arr.pop();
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
