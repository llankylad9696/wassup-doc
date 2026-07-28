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
