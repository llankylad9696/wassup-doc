import fs from "node:fs";
import path from "node:path";

// SHARED LLM PROVIDER LIMITS (2026-07-27). Every task tool that sends media or long/many-item
// input to DeepSeek or Gemini needs to stay within the SAME provider ceilings -- inline media size,
// beat/item batch size, output-length tolerance. Before this file, each tool hardcoded its own copy
// (llm_review_media.mjs's 20MB cap, llm_triage_candidates.mjs's 5MB preview cap,
// llm_draft_storyboard.mjs's 25-beat chunk size, llm_draft_text.mjs's 1.15x tolerance) -- exactly
// the "two copies of a check drifting apart" failure build/tools/CLAUDE.md warns about. One place,
// imported everywhere.
//
// Values here are EMPIRICALLY VERIFIED against live provider behavior this session, not guessed:
// - Gemini native video: a 2.7MB clip returned accurate content description at 528 video tokens.
// - Gemini inline media: 20MB was chosen as a safe ceiling well under any documented request-size
//   limit (Gemini's own request-size ceiling makes large video strips impractical inline).
// - Gemini free-tier RPM/TPM/RPD are NOT published in the docs (AI Studio dashboard only) -- there
//   is no discoverable hard number to encode, so callers must back off adaptively on 429 rather
//   than pre-check a limit that doesn't exist in the docs.
// - DeepSeek concurrency: 2,500 (v4-flash) / 500 (v4-pro) per DeepSeek's own published limits.
// - A real EP001 storyboard revision has 194 beats -- far past what one ~3500-token call can
//   review; 25 beats/chunk with 3-beat overlap (so a cross-chunk transition isn't judged blind)
//   was verified to produce full, gap-free coverage on that exact real revision.
// - A single doc-consolidation pass under-trimmed a real 6219-char doc to 5313 against a 3000
//   target (14% over); iterating with the actual overshoot named explicitly converged to 106%
//   of target in 2 passes on that same real fixture.

// Visual-triage volume cap (2026-07-28): a real EP001 media plan averaged ~51 image candidates
// per allocation (6,055 total across 119 items) -- far more than a narrowing pass needs, and more
// than the Gemini free tier's combined daily budget across every fallback model+key can cover in
// one day (see llm_routing.json's geminiModelFallback note). Metadata triage already orders
// survivors most-to-least promising; visual triage only needs to look at the front of that order,
// same "keep shortlist minimal" principle --strips already applies to materialization.
export const VISUAL_TRIAGE_MAX_CANDIDATES = 10;

export const GEMINI_MAX_INLINE_MEDIA_BYTES = 20 * 1024 * 1024;
// A smaller ceiling for PREVIEW-stage triage specifically (author_stock_shortlist/triage read a
// provider's preview thumbnail, which should always be small; a response far larger than a real
// thumbnail is a signal something is misconfigured, not a preview to trust).
export const GEMINI_MAX_PREVIEW_BYTES = 5 * 1024 * 1024;

export const DEEPSEEK_CONCURRENCY = { "deepseek-v4-flash": 2500, "deepseek-v4-pro": 500 };

// Beat/item-list chunking (storyboard review, and any future per-item review over a long list).
export const DEFAULT_CHUNK_SIZE = 25;
export const DEFAULT_CHUNK_OVERLAP = 3;

/**
 * Split a list into overlapping windows so no item is judged with zero context of its neighbors,
 * while guaranteeing every item appears in at least one chunk (verified against a real 194-item
 * storyboard revision: 9 chunks, 194/194 unique ids covered, no gaps).
 */
export function chunkWithOverlap(list, chunkSize = DEFAULT_CHUNK_SIZE, overlap = DEFAULT_CHUNK_OVERLAP) {
  // Fail closed on a non-array: the old `!Array.isArray(list) || ...` early return handed back
  // [list], so a caller that passed a string (or an object of items) got one "chunk" that is not a
  // list of items at all, and the reviewer downstream silently judged garbage instead of erroring.
  if (!Array.isArray(list)) throw new Error(`chunkWithOverlap: expected an array, got ${list === null ? "null" : typeof list}`);
  if (list.length <= chunkSize) return [list];
  const step = Math.max(1, chunkSize - overlap);
  const chunks = [];
  for (let start = 0; start < list.length; start += step) {
    chunks.push(list.slice(start, start + chunkSize));
    if (start + chunkSize >= list.length) break;
  }
  return chunks;
}

// Iterative-tightening defaults for text-compression tasks (doc consolidation, and any future
// "shrink text to a target size" task). A single pass is not a budget; iterate with the actual
// overshoot named explicitly, bounded so a stubborn model can never loop forever.
export const COMPRESSION_TOLERANCE = 1.15; // accept up to 15% over target before retrying
export const COMPRESSION_MAX_PASSES = 3;

/**
 * Fetch a remote resource and reject anything larger than maxBytes BEFORE reading the full body
 * into memory where avoidable -- content-length is checked first when present, then the actual
 * buffer size is checked as a fallback for servers that omit it.
 */
// SHARED CONCURRENCY POOL (2026-07-28): llm_triage_candidates.mjs, llm_review_frames.mjs, and
// llm_review_audio.mjs each grew their own copy of this exact loop -- the "two copies of a check
// drifting apart" failure this file exists to prevent. One place, imported everywhere.
// RAISED 8->24 (2026-07-30): 8 was sized defensively for a 2-key pool where a burst of concurrent
// calls all racing the SAME combo could overshoot before any of them got recorded. Two things
// changed: (1) llm_rate_tracker.mjs's reserveIfAvailable now claims a combo's slot synchronously
// before the network call, so a combo already at its ceiling is skipped in favor of the next
// combo instead of firing anyway -- concurrency can no longer cause overshoot, only wall-clock
// efficiency changes; (2) the key pool grew from 2 to 14 live keys (2026-07-30), so there are far
// more genuinely-available combos to spread a burst across at once. 24 is a wall-clock-driven
// choice, not a safety ceiling -- raise it further if a real run shows most of the pool sitting
// idle mid-batch.
// RAISED 2026-07-30 (user-directed: "this run determines how other runs work for future videos so
// we have to implement all fixes the moment we find an issue" -- no half-optimized baseline). 24 was
// set when the key pool was 7 keys and the reservation system had a real TOCTOU race; both are fixed
// now (23 keys, synchronous reserve-before-call, fail-closed on known-exhausted combos, ~20%
// safety-margined limits). Combined primary-model capacity alone is ~24rpm x 23 keys = ~550/min for
// gemma-4-31b-it, before its 26B sibling and the Flash fallback chain are even touched -- 24
// concurrent lanes couldn't come close to saturating that. Raising is safe specifically because the
// reservation/fail-closed system now self-limits correctly instead of overshooting: a combo with no
// room just gets skipped, it never gets hammered.
export const REVIEW_CONCURRENCY = 48;

// MEDIA-CARRYING REVIEWS ARE NOT RATE-LIMITED THE SAME WAY (2026-08-07). Every justification above
// reasons about REQUESTS per minute, and on that axis 48 is genuinely safe. It is the wrong axis for
// media review. A call carrying an inline video strip spends up to GEMINI_MAX_INLINE_MEDIA_BYTES of
// base64 -- thousands of times a text call's token cost -- so 48 concurrent lanes blow the TOKENS-per
// -minute ceiling long before they trouble the request ceiling, and the reservation system cannot
// prevent it: it reserves a slot per REQUEST, so it counts a 20MB video call and a one-line text call
// identically. Confirmed live on the EP900 fixture -- a 429 storm at 48 lanes on inline video, with
// the request budget nowhere near exhausted.
//
// ADAPTIVE MEDIA LANES (2026-08-15). A fixed 12 is a safe floor, not a key-pool size. The first
// key-count experiment proved that credential count alone is not quota authority: 19 configured
// credentials produced a synchronized 429 wave, which is consistent with a shared project/model
// boundary. Start with the configured pool when no shared-scope evidence exists, but immediately
// cap future batches after a recent cross-key outage. The cap is deliberately a scheduler backstop;
// llm_rate_tracker remains the authoritative RPM/TPM/RPD reservation gate.
export const MEDIA_REVIEW_MIN_CONCURRENCY = 12;
export const MEDIA_REVIEW_MAX_CONCURRENCY = 48;
export const MEDIA_REVIEW_LANES_PER_CREDENTIAL = 2;
export const MEDIA_REVIEW_SHARED_SCOPE_MAX_CONCURRENCY = 6;
// Keep a cross-process warm-up brake after a synchronized provider throttle.  A one-minute
// Retry-After only protects the current calls; immediately rebuilding a 38-lane pool after that
// minute recreates the same burst before the provider's rolling minute/TPM window has recovered.
// The breaker still ramps back to the configured key-derived capacity once this observation window
// is quiet, so healthy pools are not permanently underfilled.
export const MEDIA_REVIEW_SHARED_SCOPE_LOOKBACK_MS = 30 * 60 * 1000;

/** Count distinct non-empty Gemini quota units without exposing their values. */
export function configuredGeminiKeyCount(env = {}) {
  const identities = new Set();
  for (const name of Object.keys(env)
    .filter((name) => /^GEMINI_API_KEY(?:_\d+)?$/.test(name))
    .sort((a, b) => (Number(a.split("_").pop()) || 1) - (Number(b.split("_").pop()) || 1))) {
    const value = String(env[name] || "").trim();
    if (!value || /^PENDING$/i.test(value)) continue;
    const suffix = name === "GEMINI_API_KEY" ? "" : name.slice("GEMINI_API_KEY".length);
    const group = String(env[`${name}_QUOTA_GROUP`] || env[`GEMINI_QUOTA_GROUP${suffix}`] || "").trim();
    identities.add(group ? `group:${group}` : `key:${value}`);
  }
  return identities.size;
}

/** Detect recent explicitly-declared shared-scope Gemini throttling without exposing keys or
 * treating independent project failures as a project outage. The runtime observation is
 * deliberately short-lived so a healthy pool can ramp back up after the provider window clears. */
export function recentGeminiSharedScopeSignal(root, lookbackMs = MEDIA_REVIEW_SHARED_SCOPE_LOOKBACK_MS) {
  try {
    const state = JSON.parse(fs.readFileSync(path.join(root, "build", "runtime", "provider_rate_limit_state.json"), "utf8"));
    const now = Date.now();
    const rows = Object.values(state?.observations || {}).filter(row =>
      row?.provider === "gemini" && row?.scope === "project-model-endpoint" &&
      ["rate-limited", "shared-scope-rate-limited", "rate-limit-predicted"].includes(row?.classification) &&
      Date.parse(row?.observedAt || "") >= now - lookbackMs &&
      Date.parse(row?.eligibleAt || "") > now,
    );
    // Independent per-key failures are not evidence of a shared project boundary. A wildcard
    // observation is written only by the explicitly enabled shared-scope circuit breaker;
    // otherwise this scheduler must preserve the configured per-key lane capacity.
    return rows.some(row => row.model === "*" || row.classification === "shared-scope-rate-limited");
  } catch { return false; }
}

/** Return the adaptive media/audio review cap without touching persistent quota state. */
export function mediaReviewConcurrency({ keyCount = 0, min = MEDIA_REVIEW_MIN_CONCURRENCY, max = MEDIA_REVIEW_MAX_CONCURRENCY, sharedScope = false, sharedMax = MEDIA_REVIEW_SHARED_SCOPE_MAX_CONCURRENCY } = {}) {
  const keys = Math.max(1, Math.floor(Number(keyCount) || 0));
  const floor = Math.max(1, Math.floor(Number(min) || MEDIA_REVIEW_MIN_CONCURRENCY));
  const ceiling = Math.max(floor, Math.floor(Number(max) || MEDIA_REVIEW_MAX_CONCURRENCY));
  const computed = Math.min(ceiling, Math.max(floor, keys * MEDIA_REVIEW_LANES_PER_CREDENTIAL));
  return sharedScope ? Math.min(computed, Math.max(1, Math.floor(Number(sharedMax) || MEDIA_REVIEW_SHARED_SCOPE_MAX_CONCURRENCY))) : computed;
}

// Compatibility alias for smaller tools that have not yet adopted adaptive resolution.
export const MEDIA_REVIEW_CONCURRENCY = MEDIA_REVIEW_MIN_CONCURRENCY;
export async function runWithConcurrency(items, worker, limit = REVIEW_CONCURRENCY) {
  let cursor = 0;
  const results = new Array(items.length);
  async function lane() {
    while (cursor < items.length) {
      const i = cursor++;
      results[i] = await worker(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return results;
}

export async function fetchWithSizeCap(url, maxBytes) {
  // Callers treat a null return as "no usable preview, keep the candidate for full review"
  // (never a rejection) -- a network failure fetching a third-party preview host is the same
  // "couldn't triage this one" case as a missing/oversized preview, not a fatal error. Without
  // this try/catch, one CDN hiccup on any of the 193 items threw uncaught and aborted the whole
  // triage batch (confirmed live: identical "fetch failed" abort on two consecutive runs at the
  // same candidate, 2026-07-28).
  let response;
  try { response = await fetch(url, { signal: AbortSignal.timeout(15000) }); }
  catch { return null; }
  if (!response.ok) return null;
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > maxBytes) return null;
  let buffer;
  try { buffer = Buffer.from(await response.arrayBuffer()); }
  catch { return null; }
  if (buffer.length > maxBytes) return null;
  return buffer;
}
