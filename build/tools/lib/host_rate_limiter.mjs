import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {renameWithRetry} from "./files.mjs";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const MARCXML_BLOCK = 72 * HOUR;
const LOC_LIMITS_DOCS = "https://www.loc.gov/apis/json-and-yaml/working-within-limits/";

export const HOST_RATE_LIMITS = Object.freeze({
  "loc-json": Object.freeze({host: "www.loc.gov", documentedPerMinute: 20, requestsPerMinute: 15, capacity: 1, cooldownMs: HOUR, docsUrl: LOC_LIMITS_DOCS}),
  "loc-media": Object.freeze({host: "tile.loc.gov", documentedPerMinute: 150, requestsPerMinute: 100, capacity: 1, cooldownMs: HOUR, docsUrl: LOC_LIMITS_DOCS}),
  "loc-marcxml": Object.freeze({host: "www.loc.gov", documentedPerMinute: 30, requestsPerMinute: 25, capacity: 1, cooldownMs: MARCXML_BLOCK, docsUrl: LOC_LIMITS_DOCS}),
});

const DEFAULT_STATE_DIR = path.resolve(process.cwd(), "build", "runtime", "loc-cache", "limiter");
const LOCK_WAIT_MS = 5_000;

export class HostRateLimiterError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "HostRateLimiterError";
    this.code = code;
    Object.assign(this, details);
  }
}

function timeMs(value) {
  if (value instanceof Date) return value.getTime();
  if (value == null) return Date.now();
  const result = Number(value);
  if (!Number.isFinite(result)) throw new TypeError("host rate limiter time must be a finite timestamp");
  return result;
}

function safeClass(value) {
  const id = String(value || "");
  if (!Object.hasOwn(HOST_RATE_LIMITS, id)) throw new HostRateLimiterError("host-rate-class-unknown", `unknown host rate class: ${id}`);
  return id;
}

function stateFile(stateDir, hostClass) {
  return path.join(stateDir, `${safeClass(hostClass)}.json`);
}

function loadState(file, hostClass) {
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    if (value?.schemaVersion === 1 && value.hostClass === hostClass) return value;
  } catch { /* missing/corrupt state starts conservatively at the configured single-token capacity */ }
  return {schemaVersion: 1, hostClass, tokens: HOST_RATE_LIMITS[hostClass].capacity, updatedAtMs: Date.now(), cooldown: null};
}

function writeAtomic(file, value) {
  const temporary = `${file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value)}\n`, {flag: "wx"});
  try { renameWithRetry(temporary, file, {removeSourceOnFailure: true}); }
  catch (error) { fs.rmSync(temporary, {force: true}); throw error; }
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function withFileLock(file, label, task) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const lockFile = `${file}.lock`;
  const deadline = Date.now() + LOCK_WAIT_MS;
  let descriptor = null;
  while (descriptor == null) {
    try {
      descriptor = fs.openSync(lockFile, "wx");
      fs.writeSync(descriptor, JSON.stringify({pid: process.pid, acquiredAt: new Date().toISOString()}));
      fs.fsyncSync(descriptor);
    }
    catch (error) {
      if (descriptor != null) { try { fs.closeSync(descriptor); } catch {} descriptor = null; try { fs.rmSync(lockFile, {force: true}); } catch {} }
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() >= deadline) throw new HostRateLimiterError("host-rate-lock-timeout", `timed out acquiring ${label} rate-state lock`);
      await wait(10);
    }
  }
  try {
    return await task();
  } finally {
    try { fs.closeSync(descriptor); } catch { /* already closed */ }
    fs.rmSync(lockFile, {force: true});
  }
}

const withStateLock = (stateDir, hostClass, task) => withFileLock(stateFile(stateDir, hostClass), hostClass, task);

function retryAfterMs(errorOrResponse, now) {
  const headers = errorOrResponse?.headers || errorOrResponse?.response?.headers || errorOrResponse?.responseHeaders;
  let value = "";
  try { value = headers?.get?.("retry-after") || ""; } catch { /* plain object headers below */ }
  if (!value && headers && typeof headers === "object") {
    const key = Object.keys(headers).find(name => name.toLowerCase() === "retry-after");
    if (key) value = headers[key];
  }
  if (!value) return Number(errorOrResponse?.retryAfterMs || errorOrResponse?.response?.retryAfterMs || 0) || 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const until = Date.parse(String(value));
  return Number.isFinite(until) ? Math.max(0, until - now) : 0;
}

function responseStatus(value) {
  if (!value || typeof value !== "object") return 0;
  const hasResponseShape = typeof value.ok === "boolean" || typeof value.headers?.get === "function";
  return hasResponseShape ? Number(value.status || 0) : 0;
}

function challengeText(value) {
  if (typeof value === "string") return value.slice(0, 32_000);
  if (!value || typeof value !== "object") return "";
  return [value.message, value.body, value.responseBody, value.error, value.title, value.detail]
    .filter(item => typeof item === "string").join(" ").slice(0, 32_000);
}

export function isHtmlChallengeResponse(value) {
  const body = challengeText(value);
  return /captcha|verify you are human|checking your browser|just a moment|cf-chl-|challenge-platform|cloudflare ray id|attention required|access denied.*(?:automated|bot)|akamai.*(?:reference|bot)|perimeterx|hcaptcha|recaptcha/i.test(body);
}

async function isResponseChallenge(value) {
  if (isHtmlChallengeResponse(value)) return true;
  if (value && typeof value.clone === "function") {
    try { return isHtmlChallengeResponse(await value.clone().text()); }
    catch { return false; }
  }
  return false;
}

function cooldownMsFor(hostClass, retryMs) {
  return Math.max(HOST_RATE_LIMITS[hostClass].cooldownMs, Number(retryMs || 0));
}

async function persistCooldown({hostClass, host, reason, retryMs = 0, stateDir, now}) {
  const at = timeMs(now);
  return withStateLock(stateDir, hostClass, async () => {
    const file = stateFile(stateDir, hostClass);
    const state = loadState(file, hostClass);
    const untilMs = at + cooldownMsFor(hostClass, retryMs);
    const priorUntil = Date.parse(state.cooldown?.until || "") || 0;
    const cooldown = {
      host,
      hostClass,
      reason,
      until: new Date(Math.max(untilMs, priorUntil)).toISOString(),
    };
    writeAtomic(file, {...state, tokens: 0, updatedAtMs: at, cooldown});
    return cooldown;
  });
}

async function reserve(hostClass, stateDir, now) {
  const at = timeMs(now);
  const budget = HOST_RATE_LIMITS[hostClass];
  return withStateLock(stateDir, hostClass, async () => {
    const file = stateFile(stateDir, hostClass);
    const state = loadState(file, hostClass);
    const blockedUntil = Date.parse(state.cooldown?.until || "") || 0;
    if (blockedUntil > at) return {allowed: false, cooldown: state.cooldown};

    const elapsed = Math.max(0, at - Number(state.updatedAtMs || at));
    const tokens = Math.min(budget.capacity, Number(state.tokens ?? budget.capacity) + elapsed * budget.requestsPerMinute / MINUTE);
    if (tokens < 1) {
      const nextEligibleAt = new Date(at + Math.ceil((1 - tokens) * MINUTE / budget.requestsPerMinute)).toISOString();
      writeAtomic(file, {...state, tokens, updatedAtMs: at, cooldown: null});
      return {allowed: false, nextEligibleAt};
    }
    writeAtomic(file, {...state, tokens: tokens - 1, updatedAtMs: at, cooldown: null});
    return {allowed: true};
  });
}

export async function readHostRateState(hostClass, {stateDir = DEFAULT_STATE_DIR} = {}) {
  const id = safeClass(hostClass);
  try { return JSON.parse(fs.readFileSync(stateFile(stateDir, id), "utf8")); }
  catch { return {schemaVersion: 1, hostClass: id, tokens: HOST_RATE_LIMITS[id].capacity, cooldown: null}; }
}

export async function requestWithHostRateLimit({hostClass: rawClass, url, request, stateDir = DEFAULT_STATE_DIR, now = Date.now()} = {}) {
  const hostClass = safeClass(rawClass);
  if (typeof request !== "function") throw new TypeError("host-limited request requires a request function");
  let host = "unknown";
  try { host = new URL(url).host; } catch { throw new TypeError("host-limited request requires an absolute URL"); }
  if (host !== HOST_RATE_LIMITS[hostClass].host) {
    throw new HostRateLimiterError("host-rate-class-host-mismatch", `${hostClass} is scoped to ${HOST_RATE_LIMITS[hostClass].host}, not ${host}`, {host, hostClass, url});
  }
  const grant = await reserve(hostClass, stateDir, now);
  if (!grant.allowed) {
    if (grant.cooldown) throw new HostRateLimiterError("provider-cooldown", `${hostClass} is cooling down until ${grant.cooldown.until}`, {cooldown: grant.cooldown, hostClass, url});
    throw new HostRateLimiterError("provider-rate-deferred", `${hostClass} request deferred until ${grant.nextEligibleAt}`, {host, hostClass, nextEligibleAt: grant.nextEligibleAt, url});
  }

  try {
    const result = await request();
    const status = responseStatus(result);
    const challenge = status !== 429 && await isResponseChallenge(result);
    if (status === 429 || challenge) {
      const reason = status === 429 ? "http-429" : "html-challenge";
      const cooldown = await persistCooldown({hostClass, host, reason, retryMs: retryAfterMs(result, timeMs(now)), stateDir, now});
      throw new HostRateLimiterError("provider-cooldown", `${hostClass} returned ${reason}; cooling down until ${cooldown.until}`, {cooldown, hostClass, status: status || null, url});
    }
    return result;
  } catch (error) {
    if (error instanceof HostRateLimiterError) throw error;
    const status = Number(error?.status || error?.response?.status || 0);
    const challenge = isHtmlChallengeResponse(error);
    if (status === 429 || challenge) {
      const reason = status === 429 ? "http-429" : "html-challenge";
      const cooldown = await persistCooldown({hostClass, host, reason, retryMs: retryAfterMs(error, timeMs(now)), stateDir, now});
      throw new HostRateLimiterError("provider-cooldown", `${hostClass} returned ${reason}; cooling down until ${cooldown.until}`, {cooldown, hostClass, status: status || null, url, cause: error});
    }
    throw error;
  }
}

// The same locked, atomic state discipline used for LOC also admits media search.
// Sliding windows are deliberate: they never assume a provider's calendar reset time.
function mediaStateFile(stateDir, providerId) {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(providerId)) throw new TypeError("invalid media provider rate class");
  return path.join(stateDir, `media-${providerId}.json`);
}

async function withMediaStateLock(stateDir, providerId, task) {
  const file = mediaStateFile(stateDir, providerId);
  return withFileLock(file, providerId, () => task(file));
}

function mediaState(file, providerId) {
  if (!fs.existsSync(file)) return {schemaVersion: 1, providerId, windows: {}, cooldownUntilMs: 0};
  try {
    const state = JSON.parse(fs.readFileSync(file, "utf8"));
    if (state?.schemaVersion === 1 && state.providerId === providerId && state.windows && typeof state.windows === "object") return state;
  } catch { /* malformed durable state must not reset the provider's consumed quota */ }
  throw new HostRateLimiterError("media-rate-state-invalid", `invalid durable rate state for ${providerId}`);
}

export async function reserveMediaProviderToken({providerId, windows, stateDir, now = Date.now()} = {}) {
  if (!Array.isArray(windows) || !windows.length || !stateDir) throw new TypeError("media rate windows and stateDir are required");
  const at = timeMs(now);
  return withMediaStateLock(stateDir, providerId, file => {
    const state = mediaState(file, providerId);
    let next = Math.max(0, Number(state.cooldownUntilMs) || 0);
    for (const {name, limit, windowMs} of windows) {
      if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1) throw new TypeError("invalid media rate window");
      const used = (state.windows[name] || []).filter(timestamp => Number.isFinite(timestamp) && timestamp + windowMs > at).sort((a, b) => a - b);
      state.windows[name] = used;
      if (used.length >= limit) next = Math.max(next, used[used.length - limit] + windowMs);
    }
    if (next > at) { writeAtomic(file, state); return {allowed: false, nextEligibleAt: new Date(next).toISOString()}; }
    for (const {name} of windows) state.windows[name].push(at);
    state.cooldownUntilMs = 0;
    writeAtomic(file, state);
    return {allowed: true};
  });
}

export async function drainMediaProviderBucket({providerId, stateDir, until, now = Date.now()} = {}) {
  const at = timeMs(now), target = timeMs(until);
  if (!stateDir || target <= at) return;
  await withMediaStateLock(stateDir, providerId, file => {
    const state = mediaState(file, providerId);
    state.cooldownUntilMs = Math.max(Number(state.cooldownUntilMs) || 0, target);
    writeAtomic(file, state);
  });
}
