// Pure, dependency-free performance telemetry aggregation.
//
// Callers may pass already-redacted event summaries from stage/provider/model
// workers. This module deliberately does not read the stage journal, prompts,
// media, ledgers, or credentials, and does not write runtime artifacts.
//
// Important: this module only aggregates fields a producer explicitly measured.
// It never infers a provider call, token count, byte count, or cost from a model
// name/status. Unknown is kept distinct from zero so an efficiency dashboard
// cannot accidentally report unmeasured work as free/absent work.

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

function percentile(sorted, fraction) {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0];
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position), upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  const weight = position - lower;
  return sorted[lower] + (sorted[upper] - sorted[lower]) * weight;
}

function stats(values) {
  const usable = values.filter(value => Number.isFinite(value) && value >= 0);
  if (!usable.length) return {count: 0, totalMs: 0, meanMs: null, p50Ms: null, p95Ms: null, maxMs: null};
  const sorted = [...usable].sort((a, b) => a - b);
  const totalMs = usable.reduce((sum, value) => sum + value, 0);
  return {
    count: usable.length,
    totalMs,
    meanMs: totalMs / usable.length,
    p50Ms: percentile(sorted, 0.5),
    p95Ms: percentile(sorted, 0.95),
    maxMs: sorted[sorted.length - 1],
  };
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

function containers(event) {
  return [event, event?.metrics, event?.funnel, event?.usage, event?.tokenUsage].filter(value => value && typeof value === "object" && !Array.isArray(value));
}

function metricFirst(event, keys) {
  for (const object of containers(event)) {
    for (const key of keys) {
      if (typeof object?.[key] === "boolean") continue;
      const value = finite(object?.[key]);
      if (value !== null && value >= 0) return value;
    }
  }
  return null;
}

function metricValue(event, keys) {
  return metricFirst(event, keys) ?? 0;
}

function booleanMetric(event, keys) {
  return containers(event).some(object => keys.some(key => object?.[key] === true));
}

function sumExplicit(events, keys) {
  let total = 0, measuredEvents = 0;
  for (const event of events) {
    const value = metricFirst(event, keys);
    if (value === null) continue;
    total += value;
    measuredEvents += 1;
  }
  return {total, measuredEvents};
}

function maxExplicit(events, keys) {
  const values = events.map(event => metricFirst(event, keys)).filter(value => value !== null);
  return {max: values.length ? Math.max(...values) : null, measuredEvents: values.length};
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

function summarizeTokens(events) {
  const inputKeys = ["inputTokens", "promptTokens", "input_tokens", "prompt_tokens"];
  const outputKeys = ["outputTokens", "completionTokens", "output_tokens", "completion_tokens"];
  const cachedKeys = ["cachedTokens", "cacheReadTokens", "cached_tokens", "cache_read_tokens"];
  const totalKeys = ["totalTokens", "total_tokens"];
  const input = sumExplicit(events, inputKeys);
  const output = sumExplicit(events, outputKeys);
  const cached = sumExplicit(events, cachedKeys);
  let tokenEvidenceEvents = 0, totalMeasuredEvents = 0, providerTotalMeasuredEvents = 0, total = 0;

  // Aggregate a total per event. A provider's explicit total is authoritative for that event;
  // otherwise a total is derivable only when both input and output counts were actually measured.
  // Mixing one explicit provider total with unrelated input/output-only events used to silently
  // undercount the episode by dropping the latter events from totalTokens.
  for (const event of events) {
    const inputValue = metricFirst(event, inputKeys);
    const outputValue = metricFirst(event, outputKeys);
    const cachedValue = metricFirst(event, cachedKeys);
    const explicitTotal = metricFirst(event, totalKeys);
    if ([inputValue, outputValue, cachedValue, explicitTotal].every(value => value === null)) continue;
    tokenEvidenceEvents += 1;
    if (explicitTotal !== null) {
      total += explicitTotal;
      totalMeasuredEvents += 1;
      providerTotalMeasuredEvents += 1;
    } else if (inputValue !== null && outputValue !== null) {
      total += inputValue + outputValue;
      totalMeasuredEvents += 1;
    }
  }

  const totalComplete = tokenEvidenceEvents > 0 && totalMeasuredEvents === tokenEvidenceEvents;
  return {
    inputTokens: input.measuredEvents ? input.total : null,
    outputTokens: output.measuredEvents ? output.total : null,
    cachedTokens: cached.measuredEvents ? cached.total : null,
    totalTokens: totalComplete ? total : null,
    measuredEvents: tokenEvidenceEvents,
    inputMeasuredEvents: input.measuredEvents,
    outputMeasuredEvents: output.measuredEvents,
    cachedMeasuredEvents: cached.measuredEvents,
    totalMeasuredEvents,
    providerTotalMeasuredEvents,
    totalComplete,
  };
}

function summarizeSpend(events) {
  let knownPricedUsd = 0, pricedEvents = 0, unpricedEvents = 0, explicitlyFreeEvents = 0;
  for (const event of events) {
    const priced = containers(event).find(object => typeof object.priced === "boolean")?.priced;
    const costUsd = metricFirst(event, ["costUsd", "estimatedCostUsd", "usd"]);
    if (priced === false) {
      unpricedEvents += 1;
      continue;
    }
    if (costUsd === null) continue;
    pricedEvents += 1;
    knownPricedUsd += costUsd;
    if (costUsd === 0 && priced === true) explicitlyFreeEvents += 1;
  }
  const measuredEvents = pricedEvents + unpricedEvents;
  const fullyPriced = measuredEvents ? unpricedEvents === 0 : null;
  return {
    totalUsd: fullyPriced === true ? knownPricedUsd : null,
    knownPricedUsd,
    pricedEvents,
    unpricedEvents,
    explicitlyFreeEvents,
    measuredEvents,
    fullyPriced,
  };
}

function summarizeTimeClasses(events) {
  const byClass = {};
  for (const event of events) {
    const name = event?.timeClass || event?.elapsedClass || event?.executionClass;
    if (!name) continue;
    const value = durationMs(event);
    if (value === null) continue;
    (byClass[String(name)] ||= []).push(value);
  }
  return Object.fromEntries(Object.entries(byClass).sort(([a], [b]) => a.localeCompare(b)).map(([name, values]) => [name, stats(values)]));
}

function summarizeWork(events, reviewFunnel) {
  const definitions = {
    providerCalls: ["providerCalls", "providerRequestAttempts", "providerDispatches"],
    modelCalls: ["modelCalls", "llmCalls"],
    queryCalls: ["queryCalls", "providerQueries", "searchCalls"],
    inputItems: ["inputItems", "itemsIn"],
    outputItems: ["outputItems", "itemsOut"],
    filesRead: ["filesRead"],
    filesWritten: ["filesWritten"],
    bytesTransferred: ["bytesTransferred", "transferBytes"],
    bytesDownloaded: ["bytesDownloaded", "downloadBytes"],
    bytesUsed: ["bytesUsed", "consumedBytes"],
    reusedWork: ["reusedWork", "reusedItems", "reusedArtifacts"],
    recomputedWork: ["recomputedWork", "recomputedItems", "recomputedArtifacts"],
    materializations: ["materializations", "materializationCalls"],
    ffmpegCalls: ["ffmpegCalls", "ffmpegInvocations"],
    renderedFrames: ["renderedFrames"],
    deliveredFrames: ["deliveredFrames"],
  };
  const counters = {};
  for (const [name, keys] of Object.entries(definitions)) counters[name] = sumExplicit(events, keys);
  const peakMemory = maxExplicit(events, ["peakMemoryBytes", "rssPeakBytes", "peakRssBytes"]);
  const resolved = reviewFunnel.resolvedAllocations;
  const recomputeDenominator = counters.reusedWork.total + counters.recomputedWork.total;
  return {
    counters,
    peakMemoryBytes: peakMemory.max,
    peakMemoryMeasuredEvents: peakMemory.measuredEvents,
    amplification: {
      providerCallsPerResolvedAllocation: resolved && counters.providerCalls.measuredEvents ? counters.providerCalls.total / resolved : null,
      modelCallsPerResolvedAllocation: resolved && counters.modelCalls.measuredEvents ? counters.modelCalls.total / resolved : null,
      queriesPerResolvedAllocation: resolved && counters.queryCalls.measuredEvents ? counters.queryCalls.total / resolved : null,
      reuseFraction: recomputeDenominator ? counters.reusedWork.total / recomputeDenominator : null,
      byteUtilization: counters.bytesTransferred.measuredEvents && counters.bytesUsed.measuredEvents && counters.bytesTransferred.total > 0
        ? counters.bytesUsed.total / counters.bytesTransferred.total : null,
      deliveredFrameFraction: counters.renderedFrames.measuredEvents && counters.deliveredFrames.measuredEvents && counters.renderedFrames.total > 0
        ? counters.deliveredFrames.total / counters.renderedFrames.total : null,
    },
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
  const reviewFunnel = summarizeReviewFunnel(events);
  return {
    schemaVersion: 2,
    eventCount: events.length,
    stage: {
      eventCount: stageEvents.length,
      criticalPathMs: criticalPathMs(stageEvents),
      duration: stats(stageEvents.map(durationMs)),
      queueWait: stats(stageEvents.map(queueWaitMs)),
    },
    providerLatency: Object.fromEntries(Object.entries(byProvider).map(([provider, values]) => [provider, stats(values)])),
    timeClasses: summarizeTimeClasses(events),
    tokens: summarizeTokens(events),
    spend: summarizeSpend(events),
    cache,
    retries: {total: retries.reduce((sum, value) => sum + value, 0), eventsWithRetry: retries.filter(value => value > 0).length},
    resultClasses,
    reviewFunnel,
    work: summarizeWork(events, reviewFunnel),
  };
}
