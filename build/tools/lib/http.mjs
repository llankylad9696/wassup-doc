import fs from "node:fs";
import path from "node:path";
import dns from "node:dns";
import {AsyncLocalStorage} from "node:async_hooks";
import {Agent, setGlobalDispatcher} from "undici";
import {ProviderMaterializationError} from "./candidate_batch_integrity.mjs";
import {loadEnv} from "./env.mjs";

// Some media hosts publish an unreachable IPv6 edge from Windows networks.
// Prefer IPv4 for deterministic outbound sourcing; HTTPS validation remains
// unchanged and all provider failures still fail closed.
dns.setDefaultResultOrder("ipv4first");

// Node's global fetch (built on undici) defaults headersTimeout to 300s regardless of the
// AbortController timeoutMs passed to request() below -- confirmed live 2026-07-20 against
// TwelveLabs' /tasks endpoint, which blocks synchronously on large remote video_url files
// (a ~44min/570MB file exceeded 300s before ever returning response headers) and threw
// UND_ERR_HEADERS_TIMEOUT well before our own longer per-call timeout ever got a chance to
// fire. Raise the ceiling globally; a call's own timeoutMs bounds the wait for response HEADERS
// (request() clears its abort timer once headers land, deliberately: a legitimate 500MB media
// download runs far longer than download()'s 60s timeoutMs). Body transfer is bounded instead by
// this dispatcher's bodyTimeout, which is an inter-chunk idle timeout -- a stalled stream aborts,
// a slow-but-progressing one does not.
setGlobalDispatcher(new Agent({headersTimeout: 900_000, bodyTimeout: 900_000}));

const SECRET_QUERY_KEYS = /^(?:c|api[_-]?key|key|token|api[_-]?token|access[_-]?(?:key|token)|client[_-]?(?:id|secret)|wskey)$/i;

// Every provider we call (archive.org's "Bots, LLMs, and Automated Access" docs are explicit
// about this; most others at least document it as best practice) expects automated/AI-agent
// requests to identify themselves with a descriptive User-Agent rather than the bare Node
// default. Set once per process via setDefaultUserAgent(); request() merges it into every
// outgoing call unless the caller already supplied its own "user-agent" header.
let defaultUserAgent = "";
const requestPolicyStorage = new AsyncLocalStorage();
const fetchLimitStorage = new AsyncLocalStorage();

/** Scope a provider qualification operation to a bounded number of network requests. */
export function withFetchLimit({maxRequests = 1, fetchImpl = globalThis.fetch, onRequest = null, onResponse = null} = {}, task) {
  if (typeof task !== "function" || typeof fetchImpl !== "function") throw new TypeError("fetch limit requires a task and fetch implementation");
  const limit = Math.max(1, Math.min(10, Number(maxRequests) || 1));
  let requests = 0;
  const boundedFetch = async (url, options = {}) => {
    if (requests >= limit) {
      const error = new Error("provider qualification request budget reached");
      error.code = "PROBE_REQUEST_LIMIT_REACHED";
      throw error;
    }
    requests++;
    const prepared = typeof onRequest === "function" ? await onRequest(url, options) : null;
    const requestUrl = prepared?.url ?? url;
    const requestOptions = prepared?.options ?? options;
    const response = await fetchImpl(requestUrl, requestOptions);
    if (typeof onResponse === "function") await onResponse(response.clone());
    return response;
  };
  return fetchLimitStorage.run(boundedFetch, task);
}
export function setDefaultUserAgent(value) {
  defaultUserAgent = String(value || "");
}

// Processes that never call setDefaultUserAgent (A03 archive pull, P-stage workers, Wikidata geodata) went out as bare "node",
// which Wikimedia limits to 10 requests/minute as an unidentified client (EP001 2026-10-21). With no explicit default, every
// request now carries the configured DOCUMENTARY_USER_AGENT (name/version plus contact), or the descriptive fallback.
export const FALLBACK_USER_AGENT = "TQP-hyper-media-pipeline/1.0 (automated media sourcing)";
// Error-body bytes kept for structured provider classifiers (quota ids, retry delay). The error message stays at 500 chars.
export const RESPONSE_BODY_CLASSIFIER_MAX = 16_384;
let environmentUserAgent;
export function requestUserAgent({env = null} = {}) {
  if (defaultUserAgent) return defaultUserAgent;
  if (env) return usableAgent(env.DOCUMENTARY_USER_AGENT) || FALLBACK_USER_AGENT;
  if (environmentUserAgent === undefined) {
    try { environmentUserAgent = usableAgent(process.env.DOCUMENTARY_USER_AGENT) || usableAgent(loadEnv(process.cwd()).DOCUMENTARY_USER_AGENT); }
    catch { environmentUserAgent = ""; }
  }
  return environmentUserAgent || FALLBACK_USER_AGENT;
}
function usableAgent(value) {
  const agent = String(value || "").trim();
  return agent && !/PENDING/iu.test(agent) ? agent : "";
}

// A provider search can fan out into several JSON requests. Bind one absolute deadline to the
// whole adapter job so per-attempt timeouts plus Retry-After sleeps cannot quietly turn one query
// into several minutes of scheduler head-of-line blocking. Callers that do not opt in retain the
// historical retry policy.
export function withRequestPolicy(policy, task) {
  const parent = requestPolicyStorage.getStore() || {};
  const totalDeadlineMs = Number(policy?.totalDeadlineMs || 0);
  const requestedDeadline = totalDeadlineMs > 0 ? Date.now() + totalDeadlineMs : Infinity;
  const deadlineAt = Math.min(Number(parent.deadlineAt || Infinity), requestedDeadline);
  return requestPolicyStorage.run({...parent, ...policy, deadlineAt}, task);
}

function parseRetryAfterMs(response) {
  const header = response.headers.get("retry-after");
  if (!header) return 0;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const when = Date.parse(header);
  return Number.isFinite(when) ? Math.max(0, when - Date.now()) : 0;
}

// Google APIs (Gemini/Vertex, gRPC-transcoded) signal 429 backoff via a google.rpc.RetryInfo object
// in the JSON error body's error.details[], not the HTTP Retry-After header -- confirmed this
// session: parseRetryAfterMs's header read was always 0 against Gemini, so requestJson's backoff
// never actually knew Google's own recommended wait and fell back to a generic fixed schedule. This
// is the officially documented mechanism (google.rpc.RetryInfo.retryDelay, a string like "31s" or
// "31.5s") -- parse it when present so 429 backoff genuinely honors what Google tells us to wait.
function parseGoogleRetryDelayMs(rawBody) {
  try {
    const doc = JSON.parse(rawBody);
    const details = doc?.error?.details;
    if (!Array.isArray(details)) return 0;
    const retryInfo = details.find((d) => d["@type"] === "type.googleapis.com/google.rpc.RetryInfo");
    const delay = retryInfo?.retryDelay;
    if (!delay) return 0;
    const seconds = Number(String(delay).replace(/s$/, ""));
    return Number.isFinite(seconds) ? Math.max(0, seconds * 1000) : 0;
  } catch {
    return 0;
  }
}

export function redactSensitiveText(value) {
  return String(value)
    .replace(/([?&](?:api[_-]?key|key|token|api[_-]?token|access[_-]?(?:key|token)|client[_-]?(?:id|secret)|wskey)=)[^&\s]+/gi, "$1[REDACTED]")
    .replace(/(["'](?:api[_-]?key|key|token|api[_-]?token|access[_-]?(?:key|token)|client[_-]?(?:id|secret)|wskey)["']\s*:\s*["'])[^"']+/gi, "$1[REDACTED]")
    .replace(/\b(?:sk[_-][A-Za-z0-9_-]{12,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g, "[REDACTED]");
}

export function safeUrl(value) {
  try {
    const url = new URL(value);
    for (const key of [...url.searchParams.keys()]) if (SECRET_QUERY_KEYS.test(key)) url.searchParams.set(key, "[REDACTED]");
    return url.toString();
  } catch {
    return redactSensitiveText(value);
  }
}

function sniffKind(bytes, contentType = "", expectedKind = "") {
  const type = String(contentType).split(";")[0].trim().toLowerCase();
  const ascii = Buffer.from(bytes.subarray(0, 32)).toString("ascii");
  const hex = Buffer.from(bytes.subarray(0, 16)).toString("hex");
  if (expectedKind === "model3d") {
    if (ascii.startsWith("glTF")) return "model3d";
    const text = Buffer.from(bytes.subarray(0, 512)).toString("utf8").replace(/^\uFEFF/, "").trimStart();
    if (/^\{[\s\S]*[\"']asset[\"']\s*:/.test(text) || /^solid(?:\s|$)/i.test(text)) return "model3d";
  }
  if (/text\/html|application\/(?:json|problem\+json)/.test(type) || /^\s*(?:<!doctype html|<html|\{\s*"(?:error|message)"\s*:)/i.test(Buffer.from(bytes.subarray(0, 256)).toString("utf8"))) return "error-document";
  if (hex.startsWith("89504e470d0a1a0a") || hex.startsWith("ffd8ff") || ascii.startsWith("GIF8") || (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP") || hex.startsWith("49492a00") || hex.startsWith("4d4d002a")) return "image";
  if (ascii.startsWith("%PDF-")) return "document";
  if (hex.startsWith("1a45dfa3") || ascii.slice(4, 8) === "ftyp") return type.startsWith("audio/") || expectedKind === "audio" ? "audio" : "video";
  if (ascii.startsWith("OggS")) return type.startsWith("video/") || expectedKind === "video" ? "video" : "audio";
  if (ascii.startsWith("ID3") || hex.startsWith("fff") || ascii.startsWith("fLaC") || (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WAVE")) return "audio";
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  if (type === "application/pdf") return "document";
  return "unknown";
}

function kindAllowed(actual, expected) {
  if (!expected) return actual !== "error-document" && actual !== "unknown";
  if (expected === "map") return actual === "image" || actual === "document";
  if (expected === "document") return actual === "document" || actual === "image";
  return actual === expected;
}

async function beginRequest(url, options = {}, timeoutMs = 20000, fetchImpl = globalThis.fetch, acceptedStatuses = []) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const supplied = options.headers instanceof Headers ? Object.fromEntries(options.headers) : (options.headers || {});
    const headers = Object.keys(supplied).some(key => key.toLowerCase() === "user-agent") ? {...supplied} : {"user-agent": requestUserAgent(), ...supplied};
    const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
    const scopedFetch = fetchLimitStorage.getStore();
    const response = await (scopedFetch || fetchImpl)(url, {...options, headers, signal, redirect: "follow"});
    if (!response.ok && !acceptedStatuses.includes(response.status)) {
      const rawBody = await response.text();
      const body = redactSensitiveText(rawBody.slice(0, 500));
      const error = new Error(`${response.status} ${response.statusText} for ${safeUrl(url)}${body ? `: ${body}` : ""}`);
      error.status = response.status;
      // Preserve a bounded, secret-redacted provider body for the caller's structured classifier.
      // Without this, Gemini quota metrics (RPD/TPM/RPM) were discarded and every 429 looked alike,
      // making the scheduler rotate across valid keys even when one shared model window was full.
      // The classifier gets the whole body (bounded at 16 KB): a Gemini 429 with its QuotaFailure and RetryInfo details is
      // ~1,700 chars, and the old 500-char cut made it unparseable, so every 429 was taken for provider capacity (2026-10-24).
      error.responseBody = redactSensitiveText(rawBody.slice(0, RESPONSE_BODY_CLASSIFIER_MAX));
      if (response.status === 429) error.retryAfterMs = parseRetryAfterMs(response) || parseGoogleRetryDelayMs(rawBody) || null; // W728: absent is not "retry now"
      throw error;
    }
    // Keep the abort deadline alive for callers that must consume a bounded response body.
    // requestJson() does that below. request() preserves its historical headers-only deadline
    // because streaming downloads apply their own inter-chunk idle timer.
    return {response, clearDeadline:() => clearTimeout(timer)};
  } catch (error) {
    clearTimeout(timer);
    throw error;
  }
}

export async function request(url, options = {}, timeoutMs = 20000, fetchImpl = globalThis.fetch, acceptedStatuses = []) {
  const lease = await beginRequest(url, options, timeoutMs, fetchImpl, acceptedStatuses);
  lease.clearDeadline();
  return lease.response;
}

function isProviderTransportFailure(error) {
  const seen = new Set();
  for (let current = error; current && !seen.has(current); current = current.cause) {
    seen.add(current);
    if (current.name === "AbortError" || Number(current.status) >= 400) return true;
    if (/^(?:ERR_INVALID_URL|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT|UND_ERR_SOCKET)$/.test(String(current.code || ""))) return true;
    if (/fetch failed|failed to fetch|network error|socket|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|timed out|terminated|other side closed/i.test(String(current.message || ""))) return true;
  }
  return false;
}

export function retryableTransportError(error) {
  if (error?.code && /^(?:provider-cooldown|provider-rate-deferred|provider-blocked-bot-challenge)$/.test(error.code)) return false;
  const status = Number(error?.status || 0);
  return error?.name === "AbortError" || status === 429 || status >= 500
    || /terminated|fetch failed|socket|ECONNRESET|ETIMEDOUT|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH/i.test(String(error?.message || error));
}

export async function withTransientRetry(task, {attempts = 3, baseDelayMs = 1200, maxDelayMs = 6000, shouldRetry = retryableTransportError} = {}) {
  if (typeof task !== "function") throw new TypeError("retry task must be a function");
  const ceiling = Math.max(1, Math.min(5, Number(attempts) || 1));
  let lastError;
  for (let attempt = 1; attempt <= ceiling; attempt++) {
    try { return await task(); }
    catch (error) {
      lastError = error;
      if (attempt === ceiling || !shouldRetry(error)) throw error;
      const retryAfter = Math.max(0, Number(error?.retryAfterMs || 0));
      const delay = Math.min(maxDelayMs, Math.max(retryAfter, attempt * baseDelayMs));
      if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}

export async function requestJson(url, options = {}, timeoutMs = 20000, maxAttemptsOverride = 0) {
  let lastError;
  const policy = requestPolicyStorage.getStore() || {};
  const telemetry = policy.telemetry && typeof policy.telemetry === "object" ? policy.telemetry : null;
  const deadlineAt = Number(policy.deadlineAt || Infinity);
  const configuredBudgetMs = Number(policy.totalDeadlineMs || 0);
  let deadlineExhausted = false;
  const hardMaxAttempts = 5; // upper bound; the 403-rate-limit path uses this, others cap lower below
  for (let attempt = 1; attempt <= hardMaxAttempts; attempt++) {
    let lease;
    try {
      const remainingMs = deadlineAt - Date.now();
      if (remainingMs <= 0) { deadlineExhausted = true; break; }
      // Count only a request that is about to cross the HTTP boundary. Logical
      // source work and adapter invocations are tracked separately by the
      // typed source-query dispatcher; cache hits and typed pre-adapter
      // rejections must never inflate this counter.
      if (telemetry) telemetry.networkRequests = Number(telemetry.networkRequests || 0) + 1;
      lease = await beginRequest(url, options, Math.max(1, Math.min(timeoutMs, remainingMs)), options.fetchImpl || globalThis.fetch);
      const body = await lease.response.text();
      try { return JSON.parse(body); }
      catch { throw new Error(`Non-JSON response from ${safeUrl(url)} (content-type ${lease.response.headers.get("content-type") || "missing"}): ${redactSensitiveText(body.slice(0, 160)).replace(/\s+/g, " ")}`); }
    } catch (error) {
      lastError = error;
      const message = String(error?.message || error);
      // Every provider we call documents 429 + Retry-After as the expected throttling signal
      // (Pexels, Pixabay, Unsplash, NASA, Freesound rate-limit headers; archive.org's bots.html
      // explicitly says to honor 429/Retry-After). Previously only 5xx/network errors were
      // retried here, so a 429 from any of the 19 providers was treated as immediately fatal.
      // 2026-07-17: Unsplash signals its rate limit via HTTP 403 with "Rate Limit Exceeded" in
      // the body, NOT 429 (confirmed in production against api.unsplash.com) -- the 429-only
      // check above missed this, hard-failing the whole candidate batch on one provider's quota.
      const rateLimited403 = error?.status === 403 && /rate limit/i.test(message);
      // 2026-07-18: a plain 429 previously got a WEAKER retry budget (3 attempts, short linear
      // backoff) than the special-cased Unsplash 403 (5 attempts, up to 60s backoff) -- an
      // arbitrary asymmetry between two providers signaling the exact same "slow down" condition.
      // This is what hard-failed a 345-rung candidate batch this session: Pexels sustained 429s
      // for longer than 3 short-backoff attempts could ride out. Both now get the same aggressive
      // retry budget -- a real, sustained rate-limit window (seconds to low tens of seconds) needs
      // more headroom than a handful of quick retries, and the alternative (a hard-failed batch
      // that discards real completed work) is far more expensive than waiting longer here.
      const rateLimited = error?.status === 429 || rateLimited403;
      const transient = error?.name === "AbortError" || rateLimited || /terminated|fetch failed|socket|ECONNRESET|ETIMEDOUT|EAI_AGAIN|^5\d\d\b/i.test(message);
      // A caller juggling multiple credentials (e.g. llm_client.mjs's Gemini key rotation) can pass
      // maxAttemptsOverride to cap retries on ONE credential short -- full 5x/60s backoff makes sense
      // when there is nowhere else to go, but burns minutes re-hammering a credential the caller is
      // about to abandon anyway. 0 means "no override", keep the existing per-error-class default.
      const maxAttempts = maxAttemptsOverride > 0 ? maxAttemptsOverride : (rateLimited ? 5 : 3);
      if (!transient || attempt === maxAttempts) break;
      const backoffMs = rateLimited ? Math.max(error?.retryAfterMs || 0, Math.min(attempt * 15000, 60000)) : Math.max(error?.retryAfterMs || 0, attempt * 1200);
      if (Date.now() + backoffMs >= deadlineAt) { deadlineExhausted = true; break; }
      await new Promise(resolve => setTimeout(resolve, backoffMs));
    } finally {
      lease?.clearDeadline();
    }
  }
  if (deadlineExhausted && Number.isFinite(deadlineAt)) {
    const error = new Error(`provider request deadline exhausted after ${configuredBudgetMs}ms: ${lastError?.message || "no response"}`);
    error.cause = lastError;
    throw error;
  }
  throw lastError;
}

export const DOWNLOAD_RETRY_SLEEP_CAP_MS = 30_000;
const bandwidthWindows=new Map();
async function paceBandwidth(bandwidth,byteLength){
  if(!bandwidth)return;
  const {key,maxMbps,windowMs}=bandwidth;
  if(typeof key!=="string"||!key||!Number.isFinite(maxMbps)||maxMbps<=0||!Number.isFinite(windowMs)||windowMs<1000)throw new TypeError("download bandwidth policy is malformed");
  const maxBytes=maxMbps*125000*windowMs/1000;
  while(true){
    const now=Date.now();let window=bandwidthWindows.get(key);
    if(!window||now-window.startedAt>=windowMs){window={startedAt:now,bytes:0};bandwidthWindows.set(key,window);}
    // A chunk larger than one window's budget still goes out alone in a fresh window, so pacing never waits forever.
    if(window.bytes===0||window.bytes+byteLength<=maxBytes){window.bytes+=byteLength;return;}
    await new Promise(resolve=>setTimeout(resolve,Math.max(1,window.startedAt+windowMs-Date.now())));
  }
}
export async function download(url, dest, {headers = {}, maxBytes = 800_000_000, timeoutMs = 60000, expectedKind = "", fetchImpl = globalThis.fetch, bandwidth = null} = {}) {
  fs.mkdirSync(path.dirname(dest), {recursive: true});
  let total = 0;
  let lastError;
  let contentType = "";
  // The whole connect+stream sequence is one retryable attempt -- a connection that drops
  // mid-transfer (SocketError "other side closed", seen on large archive.org video streams)
  // is exactly as transient as one that never connects, and previously wasn't retried at all
  // because only the initial request() call was inside the retry loop.
  for (let attempt = 1; attempt <= 3; attempt++) {
    total = 0;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let response;
      try { response = await request(url, {headers, signal: controller.signal}, timeoutMs, fetchImpl); }
      catch (error) {
        if (!isProviderTransportFailure(error)) throw error;
        const materializationError = new ProviderMaterializationError(error?.message || String(error), "PROVIDER_REQUEST_FAILED", {cause: error});
        if (Number.isFinite(Number(error?.status))) materializationError.status = Number(error.status);
        if (Number.isFinite(Number(error?.retryAfterMs))) materializationError.retryAfterMs = Number(error.retryAfterMs);
        throw materializationError;
      }
      const length = Number(response.headers.get("content-length") || 0);
      if (length && length > maxBytes) throw new ProviderMaterializationError(`Download exceeds ${maxBytes} bytes: ${safeUrl(url)}`, "PROVIDER_CONTENT_TOO_LARGE");
      const stream = fs.createWriteStream(dest);
      // A write-stream 'error' (e.g. ENOSPC, EACCES) with no listener is an uncaught exception
      // that crashes the whole process instead of surfacing as a retryable download failure.
      let streamError = null;
      stream.on("error", (error) => { streamError = error; });
      const reader = response.body?.getReader();
      if (!reader) throw new ProviderMaterializationError(`Provider returned no readable body: ${safeUrl(url)}`, "PROVIDER_CONTENT_BODY_MISSING");
      try {
        while (true) {
          let part;
          try { part = await reader.read(); }
          catch (error) {
            if (!isProviderTransportFailure(error)) throw error;
            throw new ProviderMaterializationError(error?.message || String(error), "PROVIDER_TRANSFER_FAILED", {cause: error});
          }
          if (part.done) break;
          total += part.value.byteLength;
          if (total > maxBytes) throw new ProviderMaterializationError(`Download exceeds ${maxBytes} bytes: ${safeUrl(url)}`, "PROVIDER_CONTENT_TOO_LARGE");
          if(bandwidth)await paceBandwidth(bandwidth,part.value.byteLength);
          if (!stream.write(Buffer.from(part.value))) await new Promise(resolve => stream.once("drain", resolve));
          if (streamError) throw streamError;
        }
      } finally {
        try { await reader.cancel(); } catch { /* already consumed/closed */ }
        reader.releaseLock();
        // stream.end() on an already-errored/destroyed write stream (e.g. after ENOSPC) can itself
        // throw; that would replace whatever real error is already propagating out of the try block
        // above with a confusing secondary one. Swallow it here -- the original error is what matters.
        try { await new Promise((resolve, reject) => { stream.end((err) => (err ? reject(err) : resolve())); }); } catch { /* original error, if any, takes precedence */ }
      }
      if (streamError) throw streamError;
      if (!total) throw new ProviderMaterializationError(`Downloaded empty file: ${safeUrl(url)}`, "PROVIDER_CONTENT_EMPTY");
      // A connection that closes cleanly-but-early doesn't always throw (reader.read() can
      // just report done:true prematurely) -- verify against the server's own declared size so
      // a truncated file is retried here instead of silently reaching ffprobe/sharp downstream
      // with a header that reads fine but a body that cuts off mid-stream.
      if (length && total !== length) throw new ProviderMaterializationError(`Downloaded ${total} of ${length} declared bytes (truncated) for ${safeUrl(url)}`, "PROVIDER_CONTENT_TRUNCATED");
      contentType = response.headers.get("content-type") || "";
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
      const message = String(error?.message || error);
      const transient = controller.signal.aborted || error?.name === "AbortError" || error?.status === 429 || /terminated|fetch failed|socket|ECONNRESET|ETIMEDOUT|EAI_AGAIN|other side closed|\(truncated\)/i.test(message);
      fs.rmSync(dest, {force: true}); // never leave a truncated partial file behind on a retry or final failure
      if (!transient || attempt === 3) throw error;
      // W580: a server Retry-After longer than DOWNLOAD_RETRY_SLEEP_CAP_MS is never slept inside the caller (EP001 P05 slept
      // 600 s on four download slots, twice). The same error is rethrown carrying nextEligibleAt; the caller defers the item.
      const retryAfterMs = Math.max(0, Number(error?.retryAfterMs) || 0);
      if (retryAfterMs > DOWNLOAD_RETRY_SLEEP_CAP_MS) {
        try { if (!error.nextEligibleAt) error.nextEligibleAt = new Date(Date.now() + retryAfterMs).toISOString(); } catch { /* frozen error: rethrow as is */ }
        throw error;
      }
      await new Promise(resolve => setTimeout(resolve, Math.max(retryAfterMs, attempt * 1500)));
    } finally {
      clearTimeout(timer);
    }
  }
  if (lastError) throw lastError;
  const sniffBuf = Buffer.alloc(32);
  const sniffFd = fs.openSync(dest, "r");
  let sniffBytesRead = 0;
  try {
    sniffBytesRead = fs.readSync(sniffFd, sniffBuf, 0, 32, 0);
  } finally {
    fs.closeSync(sniffFd);
  }
  const bytes = new Uint8Array(sniffBuf.subarray(0, sniffBytesRead));
  let actualKind = sniffKind(bytes, contentType, expectedKind);
  if (expectedKind === "model3d" && actualKind === "unknown") {
    // glTF/GLB/STL/HDR/EXR/texture hosts frequently return octet-stream. The typed source URL
    // extension is the provider contract for this class; error documents were already detected
    // above and are never promoted by this fallback.
    const sourcePath = /^https?:\/\//i.test(String(url || "")) ? new URL(url).pathname : String(dest || "");
    if (/\.(?:gltf|glb|stl|hdr|exr|jpe?g|png|tiff?)$/i.test(path.extname(sourcePath))) actualKind = "model3d";
  }
  if (expectedKind === "model3d" && actualKind === "image") {
    const sourcePath = /^https?:\/\//i.test(String(url || "")) ? new URL(url).pathname : String(dest || "");
    if (/\.(?:jpe?g|png|tiff?)$/i.test(path.extname(sourcePath))) actualKind = "model3d";
    else actualKind = "unknown";
  }
  if (!kindAllowed(actualKind, expectedKind)) throw new ProviderMaterializationError(`Downloaded ${actualKind} instead of ${expectedKind || "media"} from ${safeUrl(url)} (content-type ${contentType || "missing"})`, "PROVIDER_CONTENT_TYPE_MISMATCH");
  return {bytes: total, contentType, detectedKind: actualKind};
}

export function asUrl(base, params = {}) {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value)) for (const part of value) url.searchParams.append(key, part);
    else url.searchParams.set(key, String(value));
  }
  return url.toString();
}
