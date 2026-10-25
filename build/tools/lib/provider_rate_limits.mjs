import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {writeJson} from "./files.mjs";

const sha = value => crypto.createHash("sha256").update(String(value)).digest("hex");
const asObject = value => value && typeof value === "object" ? value : {};
export function sanitizeSerialized(value) { if (Array.isArray(value)) return value.map(sanitizeSerialized); if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k,v]) => [k, /(api[_-]?key|authorization|cookie|access[_-]?token|password|secret)/i.test(k) ? "[REDACTED]" : sanitizeSerialized(v)])); if (typeof value !== "string") return value; return value.replace(/(api[_-]?key|authorization|cookie|access[_-]?token|password|secret)(\s*[:=]\s*|\s+)([^\s,;}]*)/gi,"$1=[REDACTED]").replace(/Bearer\s+[^\s,;}]*/gi,"Bearer [REDACTED]"); }
export const DEFAULT_FALLBACK = { baseMs: 1000, maxMs: 120000, maxAttempts: 5, jitterRatio: 0.2 };

export function mediaSearchConcurrencyPolicy(root, file = "build/config/provider_rate_limits.json") {
  const configPath = path.join(root, file);
  let config;
  try { config = JSON.parse(fs.readFileSync(configPath, "utf8")); }
  catch (error) { throw new Error(`media search concurrency policy is unreadable: ${configPath}: ${error.message}`); }
  const policy = config?.mediaAcquisition?.searchConcurrency;
  const positiveInteger = value => Number.isInteger(Number(value)) && Number(value) >= 1;
  if (!policy || !positiveInteger(policy.maxGlobal) || Number(policy.maxGlobal) > 32 ||
      !positiveInteger(policy.defaultPerProvider) || Number(policy.defaultPerProvider) > Number(policy.maxGlobal) ||
      !policy.perProvider || typeof policy.perProvider !== "object" || Array.isArray(policy.perProvider))
    throw new Error("media search concurrency policy is missing or malformed");
  const perProvider = {};
  for (const [provider, value] of Object.entries(policy.perProvider)) {
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/i.test(provider) || !positiveInteger(value) || Number(value) > Number(policy.maxGlobal))
      throw new Error(`media search concurrency cap is invalid for provider ${provider}`);
    perProvider[provider] = Number(value);
  }
  const timeBudget = policy.timeBudget || {};
  const positiveBudget = value => Number.isInteger(Number(value)) && Number(value) >= 1;
  if (Object.keys(timeBudget).length && (!positiveBudget(timeBudget.defaultMsPerPlannedJob) || !positiveBudget(timeBudget.runDeadlineMs) || !positiveBudget(timeBudget.maxDeferAttempts) ||
      !timeBudget.perProviderMs || typeof timeBudget.perProviderMs !== "object" || Array.isArray(timeBudget.perProviderMs)))
    throw new Error("media search time-budget policy is malformed");
  const perProviderMs = {};
  for (const [provider, value] of Object.entries(timeBudget.perProviderMs || {})) {
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/i.test(provider) || !positiveBudget(value)) throw new Error(`media search time budget is invalid for provider ${provider}`);
    perProviderMs[provider] = Number(value);
  }
  return {maxGlobal: Number(policy.maxGlobal), defaultPerProvider: Number(policy.defaultPerProvider), perProvider, timeBudget: {
    defaultMsPerPlannedJob: Number(timeBudget.defaultMsPerPlannedJob || 30_000),
    runDeadlineMs: Number(timeBudget.runDeadlineMs || 3_600_000),
    maxDeferAttempts: Number(timeBudget.maxDeferAttempts || 5),
    perProviderMs,
  }};
}

export function mediaSearchProviderConcurrency(policy, providerId) {
  if (!policy || !Number.isInteger(policy.maxGlobal) || !Number.isInteger(policy.defaultPerProvider) || !policy.perProvider)
    throw new Error("validated media search concurrency policy is required");
  return Math.min(policy.maxGlobal, policy.perProvider[String(providerId || "")] || policy.defaultPerProvider);
}

export function mediaProviderLimit(root, providerId) {
  let config;
  try { config = JSON.parse(fs.readFileSync(path.join(root, "build/config/provider_rate_limits.json"), "utf8")); }
  catch (error) { if (error?.code === "ENOENT") return null; throw error; }
  const row = config?.mediaProviderLimits?.[providerId];
  const required = new Set(["wikimedia", "commons-agency", "nara", "internet-archive", "europeana", "dpla", "smithsonian", "nasa", "nasa-svs", "openverse", "pexels", "pixabay", "unsplash", "youtube", "loc"]);
  if (!row) {
    if (required.has(providerId)) throw new Error(`media provider limit is missing for ${providerId}`);
    return null; // Local fixture providers have no external quota.
  }
  if (row.sharedBucket !== undefined && (typeof row.sharedBucket !== "string" || !/^[a-z0-9-]+$/.test(row.sharedBucket)))
    throw new Error(`media provider limit is malformed for ${providerId}`);
  if (row.delegatedLimiter === "loc-json" && providerId === "loc") return {...row, windows: []};
  if (!Array.isArray(row.effective) || !row.effective.length || !row.effective.every(window =>
    typeof window.name === "string" && Number.isSafeInteger(window.limit) && window.limit > 0 && Number.isSafeInteger(window.windowMs) && window.windowMs > 0))
    throw new Error(`media provider limit is malformed for ${providerId}`);
  return {...row, windows: row.effective};
}

export function scopeIdHash(value) { return value == null || value === "" ? null : sha(value); }
export function canonicalScopeKey({provider, scope, scopeId, scopeIdHash: idHash, model = "*", endpoint = "*"} = {}) {
  return [String(provider || "generic").toLowerCase(), String(scope || "endpoint"), idHash || scopeIdHash(scopeId) || "*", model || "*", endpoint || "*"].join("/");
}
export function scopeMatches(observation, request = {}) {
  if (!observation) return false;
  if (String(observation.provider).toLowerCase() !== String(request.provider || observation.provider).toLowerCase()) return false;
  const requestId = request.scopeIdHash || scopeIdHash(request.scopeId);
  if (observation.scopeIdHash && requestId && observation.scopeIdHash !== requestId) return false;
  if (observation.scopeIdHash && !requestId) return false;
  const observedScope = String(observation.scope || "endpoint").toLowerCase();
  const requestedScope = String(request.scope || observedScope).toLowerCase();
  const parent = /account|project|subscription|credential/.test(observedScope) &&
    !/model|endpoint|service/.test(observedScope);
  if (parent) return true;
  if (observedScope !== requestedScope) return false;
  const model = observation.model || "*", endpoint = observation.endpoint || "*";
  return (model === "*" || model === request.model) && (endpoint === "*" || endpoint === request.endpoint);
}
export function matchingObservations(state, request = {}) {
  return Object.values(state?.observations || {}).filter(row => scopeMatches(row, request));
}

// Shared provider/model admission backoff.  Providers frequently return a short Retry-After for
// a window that is actually shared by several models.  Keeping this decision beside the durable
// observation ledger lets concurrent workers agree on one bounded cooldown instead of each
// rediscovering the same 403/429 on a sibling model.  The exact model strike and the provider
// strike are both persisted in the observation row; no runtime/process-local timer is authority.
export const PROVIDER_BACKOFF_POLICY = Object.freeze({
  baseMs: 90_000,
  maxMs: 15 * 60_000,
  observationWindowMs: 90_000,
  strikeWindowMs: 30 * 60_000,
  providerStrikeThreshold: 2,
});
const BACKOFF_CLASSES = new Set(["rate-limited", "quota-window-exhausted", "shared-scope-rate-limited", "rate-limit"]);
const backoffDate = value => { const at = Date.parse(value || ""); return Number.isFinite(at) ? at : 0; };
const isBackoffObservation = row => BACKOFF_CLASSES.has(String(row?.classification || "").toLowerCase()) ||
  [429, 403].includes(Number(row?.status || 0));
// A free-quota exhaustion is model-specific evidence. It must suppress that exact model, but
// must never be counted toward the sibling-model cluster that creates a wildcard provider hold:
// independent model buckets can exhaust independently and healthy lanes must remain usable.
const contributesToProviderCluster = row => isBackoffObservation(row) &&
  String(row?.classification || "").toLowerCase() !== "quota-window-exhausted";

function backoffRows(state, {provider, endpoint = "*", scopeIdHash: requestedScopeIdHash = null} = {}) {
  return Object.values(state?.observations || {}).filter(row =>
    String(row?.provider || "").toLowerCase() === String(provider || "").toLowerCase() &&
    (endpoint === "*" || !row?.endpoint || row.endpoint === endpoint) &&
    // A model cooldown is project/credential scoped whenever the observation carries a scope
    // hash. A sibling project using the same model+endpoint must remain eligible. Unscoped rows
    // are intentionally retained as account/provider-wide observations.
    (!row?.scopeIdHash || (Boolean(requestedScopeIdHash) && row.scopeIdHash === requestedScopeIdHash)) &&
    isBackoffObservation(row));
}

function effectiveBackoffMs(row, policy) {
  const level = Math.max(0, Math.min(4, Number(row?.cooldownLevel) || 0));
  const hinted = Math.max(0, Number(row?.retryAfterMs) || 0);
  return Math.min(policy.maxMs, Math.max(policy.baseMs, hinted) * (2 ** Math.max(0, level - 1)));
}

export function providerBackoffSnapshot(root, options = {}) {
  const policy = {...PROVIDER_BACKOFF_POLICY, ...(options.policy || {})};
  const nowMs = options.nowMs ?? Date.now();
  const provider = String(options.provider || "generic").toLowerCase();
  const model = String(options.model || "");
  const endpoint = options.endpoint || "*";
  const modelPrefix = String(options.modelPrefix || "");
  const state = options.state || loadLimitState(root, options.file || "build/runtime/provider_rate_limit_state.json");
  const rows = backoffRows(state, {provider, endpoint, scopeIdHash: options.scopeIdHash || scopeIdHash(options.scopeId)});
  const modelRows = rows.filter(row => row.model === model || row.model === "*");
  const modelEligible = modelRows.map(row => Math.max(backoffDate(row.eligibleAt), backoffDate(row.observedAt) + effectiveBackoffMs(row, policy)))
    .filter(at => at > nowMs);
  const wildcard = rows.filter(row => row.model === "*");
  const providerEligible = wildcard.map(row => Math.max(backoffDate(row.eligibleAt), backoffDate(row.observedAt) + effectiveBackoffMs(row, policy)))
    .filter(at => at > nowMs);
  const recentModels = new Set(rows
    .filter(row => contributesToProviderCluster(row) && row.model && row.model !== "*" && (!modelPrefix || String(row.model).startsWith(modelPrefix)) &&
      nowMs - backoffDate(row.observedAt) >= 0 && nowMs - backoffDate(row.observedAt) <= policy.observationWindowMs)
    .map(row => String(row.model)));
  const providerClustered = Boolean(modelPrefix) && recentModels.size >= Number(policy.providerStrikeThreshold || 2);
  const providerAt = Math.max(...providerEligible, ...(providerClustered ? [nowMs + policy.baseMs] : [0]));
  const modelAt = Math.max(...modelEligible, 0);
  const next = Math.max(modelAt, providerAt, 0);
  return {
    modelCooling: modelAt > nowMs,
    providerCooling: providerAt > nowMs,
    modelEligibleAt: modelAt ? new Date(modelAt).toISOString() : null,
    providerEligibleAt: providerAt ? new Date(providerAt).toISOString() : null,
    nextEligibleAt: next ? new Date(next).toISOString() : null,
    modelStrike: modelRows.reduce((max, row) => Math.max(max, Number(row.cooldownLevel) || 0), 0),
    providerStrike: wildcard.reduce((max, row) => Math.max(max, Number(row.cooldownLevel) || 0), 0),
    distinctRecentModels: [...recentModels].sort(),
  };
}

// Record one provider response and, after the configured number of staggered sibling-model
// failures, materialize a wildcard provider observation.  The lock makes the read/merge/write
// atomic across episode workers; a malformed or unrelated 403 is never admitted by callers.
export function recordProviderBackoff(root, options = {}) {
  const policy = {...PROVIDER_BACKOFF_POLICY, ...(options.policy || {})};
  const file = options.file || "build/runtime/provider_rate_limit_state.json";
  const target = path.join(root, file);
  return withStateLock(target, () => {
    const state = loadLimitState(root, file);
    state.observations ||= {};
    const nowMs = options.nowMs ?? Date.now();
    const observedAt = options.observedAt || new Date(nowMs).toISOString();
    const provider = String(options.provider || "generic").toLowerCase();
    const model = String(options.model || "");
    const endpoint = options.endpoint || "*";
    const scope = options.scope || "project-model-endpoint";
    const priorKey = canonicalScopeKey({provider, scope, scopeIdHash: options.scopeIdHash, model, endpoint});
    const prior = state.observations?.[priorKey];
    const priorAt = backoffDate(prior?.observedAt);
    const level = priorAt && nowMs - priorAt > 0 && nowMs - priorAt < policy.strikeWindowMs
      ? Math.min(4, Math.max(1, Number(prior?.cooldownLevel) || 1) + 1) : 1;
    const retryAfterMs = Math.max(0, Number(options.retryAfterMs) || 0);
    const modelMs = Math.min(policy.maxMs, Math.max(policy.baseMs, retryAfterMs) * (2 ** Math.max(0, level - 1)));
    const modelEligibleAt = Math.max(backoffDate(options.eligibleAt), nowMs + modelMs);
    state.observations[priorKey] = sanitizeSerialized({
      provider, model, endpoint, scope, scopeIdHash: options.scopeIdHash || null, observedAt,
      classification: options.classification || "rate-limited", retryAfterMs: modelMs,
      status: Number(options.status || 0) || null, cooldownLevel: level,
      eligibleAt: new Date(modelEligibleAt).toISOString(), source: options.source || "provider-backoff",
      confidence: options.confidence || "observed", retryable: true,
    });

    const rows = backoffRows(state, {provider, endpoint});
    const recentModels = new Set(rows.filter(row => contributesToProviderCluster(row) && row.model && row.model !== "*" &&
      (!options.modelPrefix || String(row.model).startsWith(String(options.modelPrefix))) &&
      nowMs - backoffDate(row.observedAt) >= 0 && nowMs - backoffDate(row.observedAt) <= policy.observationWindowMs)
      .map(row => String(row.model)));
    if (String(options.classification || "rate-limited").toLowerCase() !== "quota-window-exhausted") recentModels.add(model);
    let providerEligibleAt = null;
    if (options.modelPrefix && recentModels.size >= Number(policy.providerStrikeThreshold || 2)) {
      const wildcardKey = canonicalScopeKey({provider, scope, scopeIdHash: options.scopeIdHash, model: "*", endpoint});
      const priorProvider = state.observations[wildcardKey];
      const providerAt = backoffDate(priorProvider?.observedAt);
      const providerLevel = providerAt && nowMs - providerAt > 0 && nowMs - providerAt < policy.strikeWindowMs
        ? Math.min(4, Math.max(1, Number(priorProvider?.cooldownLevel) || 1) + 1) : 1;
      const providerMs = Math.min(policy.maxMs, Math.max(policy.baseMs, retryAfterMs) * (2 ** Math.max(0, providerLevel - 1)));
      providerEligibleAt = Math.max(modelEligibleAt, nowMs + providerMs);
      state.observations[wildcardKey] = sanitizeSerialized({
        provider, model: "*", endpoint, scope, scopeIdHash: options.scopeIdHash || null,
        observedAt, classification: "shared-scope-rate-limited", retryAfterMs: providerMs,
        cooldownLevel: providerLevel, eligibleAt: new Date(providerEligibleAt).toISOString(),
        source: options.source || "provider-backoff", confidence: options.confidence || "observed", retryable: true,
      });
    }
    saveLimitState(root, state, file);
    return {modelEligibleAt: new Date(modelEligibleAt).toISOString(), providerEligibleAt: providerEligibleAt && new Date(providerEligibleAt).toISOString(), distinctRecentModels: [...recentModels].sort()};
  });
}
export function parseDurationMs(value) {
  if (value == null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, value * 1000);
  const text = String(value).trim().toLowerCase();
  if (/^\d+(?:\.\d+)?$/.test(text)) return Number(text) * 1000;
  let total = 0, matched = false;
  for (const match of text.matchAll(/(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|sec(?:onds?)?|m|min(?:utes?)?|h|hours?|d|days?)/g)) {
    matched = true; const n = Number(match[1]);
    total += n * ({ms:1,millisecond:1,milliseconds:1,s:1000,sec:1000,second:1000,seconds:1000,m:60000,min:60000,minute:60000,minutes:60000,h:3600000,hour:3600000,hours:3600000,d:86400000,day:86400000,days:86400000}[match[2]] || 0);
  }
  return matched ? total : null;
}
export function parseRetryAfter(value, nowMs = Date.now()) {
  if (value == null || value === "") return null;
  const text = String(value).trim();
  if (/^\d+(?:\.\d+)?$/.test(text)) return Math.max(0, Number(text) * 1000);
  const at = Date.parse(text); return Number.isFinite(at) ? Math.max(0, at - nowMs) : null;
}
function headerMap(headers = {}) { const out = {}; for (const [k,v] of Object.entries(headers || {})) out[String(k).toLowerCase()] = Array.isArray(v) ? v[0] : v; return out; }
function resetValue(value, nowMs) { const duration = parseDurationMs(value); if (duration != null) return {duration, resetAt: nowMs + duration}; const at = Date.parse(String(value || "")); return Number.isFinite(at) ? {duration: Math.max(0, at-nowMs), resetAt: at} : {}; }
function base({provider, model, endpoint, scope, scopeId, scopeIdHash: idHash, nowMs, source, confidence="observed"}) { return {provider, model: model || null, endpoint: endpoint || null, scope, scopeIdHash: idHash || scopeIdHash(scopeId), classification:"rate-limited", dimensions:[], retryAfterMs:null, eligibleAt:null, observedAt:new Date(nowMs).toISOString(), source, confidence, retryable:true}; }

export function parseOpenAI(headers, options = {}) {
  const h = headerMap(headers), nowMs = options.nowMs ?? Date.now(), out = base({...options, provider:"openai", scope:options.scope || "project-model-endpoint", source:"response-headers", nowMs});
  for (const [suffix, kind] of [["requests","requests"],["tokens","tokens"]]) {
    const limit = Number(h[`x-ratelimit-limit-${suffix}`]), remaining = Number(h[`x-ratelimit-remaining-${suffix}`]);
    const reset = resetValue(h[`x-ratelimit-reset-${suffix}`], nowMs);
    if (Number.isFinite(limit) || Number.isFinite(remaining) || reset.resetAt) out.dimensions.push({kind, limit:Number.isFinite(limit)?limit:null, remaining:Number.isFinite(remaining)?remaining:null, windowMs:reset.duration ?? null, resetAt:reset.resetAt ? new Date(reset.resetAt).toISOString() : null});
  }
  return finalize(out, nowMs);
}
export function parseAssemblyAI(headers, options = {}) {
  const h = headerMap(headers), nowMs=options.nowMs ?? Date.now(), out=base({...options,provider:"assemblyai",scope:options.scope||"account-model-service-endpoint",scopeId:options.accountId||options.scopeId,source:"response-headers",nowMs});
  const reset=resetValue(h["x-ratelimit-reset"],nowMs), limit=Number(h["x-ratelimit-limit"]), remaining=Number(h["x-ratelimit-remaining"]);
  if (Number.isFinite(limit)||Number.isFinite(remaining)||reset.resetAt) out.dimensions.push({kind:"requests",limit:Number.isFinite(limit)?limit:null,remaining:Number.isFinite(remaining)?remaining:null,windowMs:reset.duration??null,resetAt:reset.resetAt?new Date(reset.resetAt).toISOString():null});
  if (options.concurrency != null) out.dimensions.push({kind:"concurrency",limit:options.concurrency.limit??null,remaining:options.concurrency.remaining??null,windowMs:null,resetAt:null});
  out.model=h["x-ratelimit-model"] || options.model || null; out.service=h["x-ratelimit-service"] || options.service || null; return finalize(out,nowMs);
}
function geminiDimension(metric, nowMs, options) {
  const text=String(metric||"").toLowerCase(); if (/rpd|daily|day/.test(text)) { const reset=nextPacificMidnight(nowMs); return {kind:"daily-requests",limit:null,remaining:0,windowMs:reset-nowMs,resetAt:new Date(reset).toISOString()}; }
  if (/tpm|token/.test(text)) return {kind:"tokens-minute",limit:null,remaining:0,windowMs:60000,resetAt:new Date(nowMs+60000).toISOString()};
  return {kind:"requests-minute",limit:null,remaining:0,windowMs:60000,resetAt:new Date(nowMs+60000).toISOString()};
}
export function nextPacificMidnight(nowMs) {
  const zone = "America/Los_Angeles";
  const parts = new Intl.DateTimeFormat("en-US", {timeZone:zone, year:"numeric", month:"2-digit", day:"2-digit"}).formatToParts(new Date(nowMs));
  const values = Object.fromEntries(parts.map(x => [x.type, Number(x.value)]));
  const localNext = Date.UTC(values.year, values.month - 1, values.day + 1);
  const expectedDate = new Date(localNext).toISOString().slice(0, 10);
  const offsets = [-8, -7];
  const fmt = new Intl.DateTimeFormat("en-US", {timeZone:zone, year:"numeric", month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit", second:"2-digit", hour12:false});
  for (const offset of offsets) {
    const candidate = localNext + offset * 3600000;
    const got = Object.fromEntries(fmt.formatToParts(new Date(candidate)).map(x => [x.type, x.value]));
    const gotDate = `${got.year}-${got.month}-${got.day}`;
    if (gotDate === expectedDate && got.hour === "00" && got.minute === "00" && got.second === "00") {
      if (candidate > nowMs) return candidate;
    }
  }
  // The offset candidates above are exact for current US Pacific rules. This
  // guarded minute scan is only a timezone-database safety net.
  for (let candidate = nowMs - nowMs % 60000 + 60000; candidate <= nowMs + 3 * 86400000; candidate += 60000) {
    const got = Object.fromEntries(fmt.formatToParts(new Date(candidate)).map(x => [x.type, x.value]));
    if (got.hour === "00" && got.minute === "00" && got.second === "00") return candidate;
  }
  throw new Error("unable to calculate next America/Los_Angeles midnight");
}
export function parseGemini(payload, options = {}) {
  const nowMs = options.nowMs ?? Date.now();
  const body = asObject(payload), error = asObject(body.error), details = Array.isArray(error.details) ? error.details : [];
  const violations = details.filter(row => row?.["@type"]?.includes("QuotaFailure"))
    .flatMap(row => Array.isArray(row.violations) ? row.violations : []);
  const out = base({...options, provider:"gemini", scope:options.scope || "project-model-endpoint", scopeId:options.projectId || options.scopeId, source:"response-body", nowMs});
  const seen = new Set();
  for (const violation of violations) {
    const metricText = [violation.quotaMetric, violation.quotaId, violation.description, violation.subject].filter(Boolean).join(" ");
    const dim = geminiDimension(metricText, nowMs, options);
    if (seen.has(dim.kind)) continue;
    seen.add(dim.kind);
    const quotaValue = Number(violation.quotaValue);
    out.dimensions.push({...dim, quotaId:violation.quotaId || null, metric:violation.quotaMetric || null, quotaValue:Number.isFinite(quotaValue) ? quotaValue : null});
  }
  const fallbackMetric = body.quotaMetric;
  if (!out.dimensions.length && fallbackMetric) out.dimensions.push({...geminiDimension(fallbackMetric, nowMs, options), metric:fallbackMetric, quotaValue:null});
  const retry = details.find(row => row?.["@type"]?.includes("RetryInfo"))?.retryDelay || body.retryDelay;
  out.retryAfterMs = parseDurationMs(retry);
  const hasDaily = out.dimensions.some(row => row.kind === "daily-requests");
  out.classification = hasDaily ? "quota-window-exhausted" : !violations.length && !fallbackMetric ? "provider-capacity" : "rate-limited";
  return finalize(out, nowMs);
}
const rateLimitEventsFile = root => path.join(root, "build", "runtime", "rate_limit_events.jsonl");
export function appendRateLimitEvent(root, row) {
  const event = {t:Number(row?.t),provider:String(row?.provider || ""),model:String(row?.model || ""),bucket:String(row?.bucket || ""),status:Number(row?.status),kind:String(row?.kind || ""),dimensions:Array.isArray(row?.dimensions) ? row.dimensions.map(String) : [],quotaValues:Array.isArray(row?.quotaValues) ? row.quotaValues.map(value => value != null && Number.isFinite(Number(value)) ? Number(value) : null) : [],
    // W737: the provider's own words (bounded, long tokens masked) tell a per-key window from model overload without a rerun.
    ...(typeof row?.message === "string" && row.message ? {message:row.message.replace(/[A-Za-z0-9_-]{24,}/g, "[r]").slice(0, 200)} : {}),
    ...(typeof row?.providerStatus === "string" && row.providerStatus ? {providerStatus:row.providerStatus.slice(0, 40)} : {})};
  if (!Number.isFinite(event.t) || !Number.isFinite(event.status)) throw new Error("rate limit event requires finite t and status");
  const file = rateLimitEventsFile(root);
  fs.mkdirSync(path.dirname(file), {recursive:true});
  let rows = [];
  try { rows = fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean); } catch {}
  rows.push(JSON.stringify(event));
  if (rows.length > 5000) rows = rows.slice(-4000);
  fs.writeFileSync(file, `${rows.join("\n")}\n`);
  return event;
}
export function rateLimitEventsBetween(root, startMs, endMs) {
  let lines;
  try { lines = fs.readFileSync(rateLimitEventsFile(root), "utf8").split(/\r?\n/).filter(Boolean); } catch { return []; }
  return lines.map(line => { try { return JSON.parse(line); } catch { return null; } }).filter(row => row && Number.isFinite(Number(row.t)) && Number(row.t) >= startMs && Number(row.t) < endMs);
}
export function parseOpenCodeGoUsage(usage, options = {}) { const nowMs=options.nowMs??Date.now(), out=base({...options,provider:"opencode-go",scope:usage.modelSpecific?"model-endpoint":"account-subscription",scopeId:usage.accountSubscriptionId||usage.accountId||options.scopeId,model:usage.modelSpecific?usage.model:options.model,source:usage.source||"runtime-usage",nowMs}); for(const [kind,key] of [["five-hour-spend","fiveHour"],["weekly-spend","weekly"],["monthly-spend","monthly"]]) { const w=usage[key]; if(w) out.dimensions.push({kind,limit:w.limit??null,remaining:w.remaining??null,windowMs:w.windowMs??null,resetAt:w.resetAt||null}); } return finalize(out,nowMs); }
export function parseGenericResponse({status,headers={},body=null,provider="generic",model,endpoint,scope,scopeId,nowMs=Date.now()}={}) { const h=headerMap(headers), retry=parseRetryAfter(h["retry-after"],nowMs), out=base({provider,model,endpoint,scope:scope||"endpoint",scopeId,source:"response",nowMs}); out.retryAfterMs=retry; if(status===401){out.classification="credential-blocked";out.retryable=false;} else if(status===403){out.classification="permission-blocked";out.retryable=false;} else if(status===400){out.classification="permanent-request-error";out.retryable=false;} else if(status===408||status===429){out.classification=status===429?"rate-limited":"unknown-transient";} else if(status===503){out.classification="transient-overload";} else if(status>=500){out.classification="unknown-transient";} else return null; return finalize(out,nowMs); }
function finalize(observation, nowMs) {
  const blocking = observation.dimensions.filter(d => d.remaining === 0 || d.remaining == null && d.limit == null && d.resetAt);
  const times = blocking.map(d => Date.parse(d.resetAt)).filter(Number.isFinite);
  const retryAt = observation.retryAfterMs == null ? null : nowMs + observation.retryAfterMs;
  // Retry-After is a lower bound only. It can never shorten an identified
  // exhausted quota window, and non-exhausted dimensions never block.
  const candidates = [...times, ...(retryAt == null ? [] : [retryAt])];
  if (candidates.length) observation.eligibleAt = new Date(Math.max(...candidates)).toISOString();
  return observation;
}
export function observeProviderResponse(input={}) { const provider=String(input.provider||"generic").toLowerCase(); if(provider==="openai") return parseOpenAI(input.headers,input); if(provider==="assemblyai") return parseAssemblyAI(input.headers,input); if(provider==="gemini" && input.body) return parseGemini(input.body,input); if(provider==="opencode-go" && input.usage) return parseOpenCodeGoUsage(input.usage,input); return parseGenericResponse(input); }
export function fallbackEligibility(attempt, nowMs=Date.now(), policy=DEFAULT_FALLBACK, random=Math.random) { policy={...DEFAULT_FALLBACK,...policy,baseMs:policy.baseMs??policy.fallbackBackoffBaseMs,maxMs:policy.maxMs??policy.fallbackBackoffMaxMs,maxAttempts:policy.maxAttempts??policy.fallbackMaxAttempts}; const p=Math.max(1,Number(attempt)||1); if(p>Number(policy.maxAttempts)) return {eligibleAt:null,source:"fallback-backoff-exhausted",providerResetAt:null,attempt:p,terminal:true,status:"retry-budget-exhausted"}; const raw=Math.min(policy.maxMs,policy.baseMs*2**(p-1)), jitter=raw*Number(policy.jitterRatio||0)*((random()*2)-1); return {eligibleAt:new Date(nowMs+Math.max(0,raw+jitter)).toISOString(),source:"fallback-backoff",providerResetAt:null,attempt:p,terminal:false}; }
export function loadLimitState(root, file="build/runtime/provider_rate_limit_state.json") { try{return JSON.parse(fs.readFileSync(path.join(root,file),"utf8"));}catch{return {schemaVersion:1,observations:{},reservations:{}};} }
export function saveLimitState(root,state,file="build/runtime/provider_rate_limit_state.json") { const target=path.join(root,file), safe=sanitizeSerialized(state); writeJson(target,safe); return safe; }
const stateSleep = ms => { const signal = new Int32Array(new SharedArrayBuffer(4)); Atomics.wait(signal, 0, 0, ms); };
function withStateLock(target, fn) {
  const lock = `${target}.lock`;
  fs.mkdirSync(path.dirname(target), {recursive:true});
  const started = Date.now();
  for (;;) {
    try {
      fs.mkdirSync(lock);
      try { fs.writeFileSync(path.join(lock, "owner.json"), `${JSON.stringify({pid: process.pid, acquiredAt: new Date().toISOString()})}\n`, {flag: "wx"}); }
      catch (error) { fs.rmSync(lock, {recursive:true,force:true}); throw error; }
      break;
    }
    catch (error) {
      const contended = error?.code === "EEXIST" || ((error?.code === "EPERM" || error?.code === "EACCES") && fs.existsSync(lock));
      if (!contended) throw error;
      if (Date.now() - started >= 15_000) throw new Error(`provider rate-limit state lock timed out: ${target}`);
      stateSleep(15);
    }
  }
  try { return fn(); } finally { try { fs.rmSync(lock, {recursive:true,force:true}); } catch {} }
}

// A provider observation is written after a response arrives.  That is sufficient for ordinary
// quota backoff, but it leaves a small TOCTOU window for capability lanes: several temporal
// workers can all pass the pre-dispatch snapshot before the first malformed response circuits the
// exact model+contract.  Keep a short-lived, durable dispatch lease beside the same state file so
// every NEW dispatch rechecks the circuit under the state lock.  In-flight calls retain their lease
// until completion; once one of them records a circuit, later callers fail closed without probing
// a replacement model or amplifying retries.  The lease is lane-specific and expires defensively
// if a worker is killed, so it cannot stall unrelated image/provider work forever.
export function reserveProviderDispatch(root, {
  provider,
  model,
  endpoint = "*",
  scope = "project-model-endpoint",
  scopeIdHash = null,
  contract = null,
  nowMs = Date.now(),
  ttlMs = 120_000,
  file = "build/runtime/provider_rate_limit_state.json",
} = {}) {
  const target = path.join(root, file);
  return withStateLock(target, () => {
    const state = loadLimitState(root, file);
    state.dispatches ||= {};
    for (const [id, row] of Object.entries(state.dispatches)) {
      if (!row?.expiresAt || Date.parse(row.expiresAt) <= nowMs) delete state.dispatches[id];
    }
    const snapshot = providerBackoffSnapshot(root, {
      state,
      provider,
      model,
      endpoint,
      scopeIdHash,
      nowMs,
    });
    if (snapshot.modelCooling || snapshot.providerCooling) {
      // Persist cleanup even when this caller is rejected; this keeps the state deterministic
      // across a restart and avoids treating an expired peer as an active in-flight call.
      saveLimitState(root, state, file);
      return {
        acquired: false,
        reason: "provider-circuit-active",
        nextEligibleAt: snapshot.nextEligibleAt,
        modelEligibleAt: snapshot.modelEligibleAt,
        providerEligibleAt: snapshot.providerEligibleAt,
      };
    }
    const dispatchId = crypto.randomUUID();
    const lease = {
      dispatchId,
      provider: String(provider || "generic").toLowerCase(),
      model: String(model || ""),
      endpoint: String(endpoint || "*"),
      scope,
      scopeIdHash: scopeIdHash || null,
      contract: contract || null,
      startedAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + Math.max(1_000, Number(ttlMs) || 120_000)).toISOString(),
    };
    state.dispatches[dispatchId] = lease;
    saveLimitState(root, state, file);
    return {acquired: true, ...lease};
  });
}

export function releaseProviderDispatch(root, dispatchId, {file = "build/runtime/provider_rate_limit_state.json"} = {}) {
  if (!dispatchId) return false;
  const target = path.join(root, file);
  return withStateLock(target, () => {
    const state = loadLimitState(root, file);
    const existed = Boolean(state.dispatches?.[dispatchId]);
    if (state.dispatches) delete state.dispatches[dispatchId];
    saveLimitState(root, state, file);
    return existed;
  });
}

export function recordLimitObservation(root, observation, options={}) {
  const file = options.file || "build/runtime/provider_rate_limit_state.json";
  const target = path.join(root, file);
  return withStateLock(target, () => {
    const state=loadLimitState(root,file);
    const key=canonicalScopeKey(observation);
    state.observations[key]=sanitizeSerialized({...observation});
    saveLimitState(root,state,file);
    return observation;
  });
}
export function reserveQuota(state, {reservationId=crypto.randomUUID(),scopeKey,kind,amount=1,nowMs=Date.now(),ttlMs=60000}={}) { state.reservations ||= {}; const active=Object.values(state.reservations).filter(x=>x.expiresAt>nowMs&&x.scopeKey===scopeKey&&x.kind===kind); const limit=state.observations?.[scopeKey]?.dimensions?.find(x=>x.kind===kind)?.remaining; if(limit!=null && active.reduce((n,x)=>n+x.amount,0)+amount>limit) return null; state.reservations[reservationId]={reservationId,scopeKey,kind,amount,expiresAt:nowMs+ttlMs}; return state.reservations[reservationId]; }
export function releaseQuota(state,reservationId){if(state.reservations) delete state.reservations[reservationId]; return state;}
export function reapExpiredReservations(state,nowMs=Date.now()){for(const [id,r] of Object.entries(state.reservations||{}))if(r.expiresAt<=nowMs)delete state.reservations[id];return state;}
