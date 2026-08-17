// Pure, dependency-free performance telemetry aggregation.
//
// Callers may pass already-redacted event summaries from stage/provider/model
// workers. This module deliberately does not read the stage journal, prompts,
// media, ledgers, or credentials, and does not write runtime artifacts.

const finite = value => Number.isFinite(Number(value)) ? Number(value) : null;

function timestamp(value) {
  const parsed = Date.parse(value || "");
  return Number.isFinite(parsed) ? parsed : null;
}

function durationMs(event) {
  for (const key of ["durationMs", "latencyMs", "elapsedMs"]) {
    const value = finite(event?.[key]);
    if (value !== null && value >= 0) return value;
  }
  const start = timestamp(event?.startedAt || event?.startAt);
  const end = timestamp(event?.completedAt || event?.endedAt || event?.endAt);
  return start !== null && end !== null && end >= start ? end - start : null;
}

function queueWaitMs(event) {
  const explicit = finite(event?.queueWaitMs ?? event?.waitMs);
  if (explicit !== null && explicit >= 0) return explicit;
  const queued = timestamp(event?.queuedAt || event?.queueEnteredAt);
  const started = timestamp(event?.startedAt || event?.startAt);
  return queued !== null && started !== null && started >= queued ? started - queued : null;
}

function stats(values) {
  const usable = values.filter(value => Number.isFinite(value) && value >= 0);
  if (!usable.length) return {count: 0, totalMs: 0, meanMs: null, p50Ms: null, maxMs: null};
  const sorted = [...usable].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const p50 = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return {count: usable.length, totalMs: usable.reduce((sum, value) => sum + value, 0), meanMs: usable.reduce((sum, value) => sum + value, 0) / usable.length, p50Ms: p50, maxMs: sorted[sorted.length - 1]};
}

function criticalPathMs(events) {
  const intervals = events.map(event => {
    const start = timestamp(event?.startedAt || event?.startAt);
    const end = timestamp(event?.completedAt || event?.endedAt || event?.endAt);
    return start !== null && end !== null && end >= start ? [start, end] : null;
  }).filter(Boolean).sort((a, b) => a[0] - b[0]);
  let total = 0, open = null;
  for (const [start, end] of intervals) {
    if (!open) open = [start, end];
    else if (start <= open[1]) open[1] = Math.max(open[1], end);
    else { total += open[1] - open[0]; open = [start, end]; }
  }
  if (open) total += open[1] - open[0];
  return total;
}

const increment = (map, key) => { const name = String(key || "unknown"); map[name] = (map[name] || 0) + 1; };

function metricValue(event, keys) {
  for (const key of keys) {
    const direct = typeof event?.[key] === "boolean" ? null : finite(event?.[key]);
    if (direct !== null && direct >= 0) return direct;
    const funnel = typeof event?.funnel?.[key] === "boolean" ? null : finite(event?.funnel?.[key]);
    if (funnel !== null && funnel >= 0) return funnel;
  }
  return 0;
}

function booleanMetric(event, keys) {
  return keys.some(key => event?.[key] === true || event?.funnel?.[key] === true);
}

/** Aggregate already-redacted S15 narrowing summaries without changing review authority. */
function summarizeReviewFunnel(events) {
  const totals = {
    candidatesBefore: 0, candidatesAfter: 0, exactLedgerHits: 0,
    reviewCallsAvoided: 0, providerDeferred: 0, cacheReuse: 0,
    reviewCalls: 0, resolvedAllocations: 0,
  };
  for (const event of events) {
    totals.candidatesBefore += metricValue(event, ["candidatesBefore"]);
    totals.candidatesAfter += metricValue(event, ["candidatesAfter"]);
    totals.exactLedgerHits += metricValue(event, ["exactLedgerHits", "ledgerHits"]);
    totals.reviewCallsAvoided += metricValue(event, ["reviewCallsAvoided", "callsAvoided"]);
    totals.providerDeferred += metricValue(event, ["providerDeferred", "providerDeferredCount"]);
    totals.cacheReuse += metricValue(event, ["cacheReuse", "cacheReuseCount"]);
    totals.reviewCalls += metricValue(event, ["reviewCalls", "reviewCallCount"]);
    totals.resolvedAllocations += metricValue(event, ["resolvedAllocations", "allocationsResolved"]);
    if (booleanMetric(event, ["reviewCallAvoided", "reviewAvoided"])) totals.reviewCallsAvoided++;
    if (booleanMetric(event, ["providerDeferred", "deferredRateLimit"])) totals.providerDeferred++;
    if (booleanMetric(event, ["cacheReuse", "reusedFromCache"])) totals.cacheReuse++;
    if (booleanMetric(event, ["reviewCall", "reviewed"])) totals.reviewCalls++;
    if (booleanMetric(event, ["allocationResolved", "resolved"])) totals.resolvedAllocations++;
  }
  return {
    ...totals,
    candidatesRemoved: Math.max(0, totals.candidatesBefore - totals.candidatesAfter),
    callsPerResolvedAllocation: totals.resolvedAllocations
      ? totals.reviewCalls / totals.resolvedAllocations : null,
  };
}

/**
 * Summarize redacted telemetry events. Event fields are intentionally loose so
 * this can consume stage, provider, and model-worker summaries without wiring
 * those producers together. No raw request/response content is retained.
 */
export function summarizePerformanceMetrics(events = []) {
  if (!Array.isArray(events)) throw new TypeError("events must be an array");
  const stageEvents = events.filter(event => event?.kind === "stage" || event?.stage);
  const providerEvents = events.filter(event => event?.kind === "provider" || event?.provider);
  const cache = {hits: 0, misses: 0, bySource: {}};
  const resultClasses = {}, retries = [];
  for (const event of events) {
    const cacheHit = event?.cacheHit;
    if (cacheHit === true || (typeof cacheHit === "string" && cacheHit.length > 0 && cacheHit !== "miss")) {
      cache.hits++;
      increment(cache.bySource, cacheHit === true ? "cache" : cacheHit);
    } else if (cacheHit === false || cacheHit === "miss") cache.misses++;
    const attempts = finite(event?.attempts);
    const retryCount = finite(event?.retryCount);
    retries.push(Math.max(0, retryCount ?? (attempts === null ? 0 : attempts - 1)));
    increment(resultClasses, event?.resultClass || event?.outcome || event?.status || "unknown");
  }
  const byProvider = {};
  for (const event of providerEvents) {
    const provider = String(event.provider || "unknown");
    (byProvider[provider] ||= []).push(durationMs(event));
  }
  return {
    schemaVersion: 1,
    eventCount: events.length,
    stage: {eventCount: stageEvents.length, criticalPathMs: criticalPathMs(stageEvents), duration: stats(stageEvents.map(durationMs)), queueWait: stats(stageEvents.map(queueWaitMs))},
    providerLatency: Object.fromEntries(Object.entries(byProvider).map(([provider, values]) => [provider, stats(values)])),
    cache,
    retries: {total: retries.reduce((sum, value) => sum + value, 0), eventsWithRetry: retries.filter(value => value > 0).length},
    resultClasses,
    reviewFunnel: summarizeReviewFunnel(events),
  };
}
