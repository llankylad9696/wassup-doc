#!/usr/bin/env node
import assert from "node:assert/strict";
import {summarizePerformanceMetrics} from "./lib/performance_metrics.mjs";

const events = [
  {
    kind: "stage", stage: "S1", startedAt: "2026-01-01T00:00:00.000Z", completedAt: "2026-01-01T00:00:10.000Z",
    queuedAt: "2026-01-01T00:00:00.000Z", attempts: 2, status: "completed", timeClass: "productive",
    metrics: {filesRead: 4, filesWritten: 1, reusedArtifacts: 8, recomputedArtifacts: 2, peakMemoryBytes: 1000},
  },
  {
    kind: "stage", stage: "S2", startedAt: "2026-01-01T00:00:05.000Z", completedAt: "2026-01-01T00:00:15.000Z",
    queueWaitMs: 250, retryCount: 1, status: "failed", timeClass: "engineering-repair",
    metrics: {filesRead: 2, filesWritten: 2, peakMemoryBytes: 2000},
  },
  {
    kind: "provider", provider: "pexels", latencyMs: 80, cacheHit: "ledger", resultClass: "success",
    metrics: {providerCalls: 1, queryCalls: 1, bytesTransferred: 1000, bytesDownloaded: 1000, bytesUsed: 250},
  },
  {
    kind: "provider", provider: "pexels", latencyMs: 120, cacheHit: false, resultClass: "retryable",
    metrics: {providerCalls: 1, queryCalls: 1},
  },
  {
    kind: "provider", provider: "archive", latencyMs: 40, cacheHit: true, resultClass: "success",
    usage: {prompt_tokens: 100, completion_tokens: 20, cached_tokens: 30, total_tokens: 120},
    priced: true, costUsd: 0.01,
    metrics: {providerCalls: 1, modelCalls: 1, materializations: 1},
  },
  {
    kind: "model", provider: "gemini", latencyMs: 60, status: "completed",
    tokenUsage: {inputTokens: 200, outputTokens: 40, cachedTokens: 50}, priced: true, costUsd: 0,
    metrics: {modelCalls: 1, renderedFrames: 300, deliveredFrames: 300},
  },
  {
    kind: "model", provider: "new-provider", latencyMs: 50, status: "blocked",
    tokenUsage: {inputTokens: 10, outputTokens: 1}, priced: false, estimatedCostUsd: 999,
  },
  {kind: "review-funnel", funnel: {candidatesBefore: 10, candidatesAfter: 3, exactLedgerHits: 2, reviewCallsAvoided: 2, cacheReuse: 1, reviewCalls: 3, resolvedAllocations: 1}},
  {kind: "review-funnel", candidatesBefore: 4, candidatesAfter: 2, providerDeferred: true, reviewCall: true, allocationResolved: true},
];

const result = summarizePerformanceMetrics(events);
assert.equal(result.schemaVersion, 2);
assert.equal(result.eventCount, 9);
assert.equal(result.stage.criticalPathMs, 15000, "overlapping stages form one 15-second critical path");
assert.equal(result.stage.queueWait.totalMs, 250);
assert.equal(result.stage.duration.p50Ms, 10000);
assert.equal(result.stage.duration.p95Ms, 10000);
assert.equal(result.providerLatency.pexels.p50Ms, 100);
assert.equal(result.providerLatency.pexels.p95Ms, 118, "p95 is interpolated, not silently treated as max");
assert.deepEqual(result.cache, {hits: 2, misses: 1, bySource: {ledger: 1, cache: 1}});
assert.equal(result.retries.total, 2);
assert.deepEqual(result.resultClasses, {completed: 2, failed: 1, success: 2, retryable: 1, blocked: 1, unknown: 2});
assert.deepEqual(result.reviewFunnel, {
  candidatesBefore: 14,
  candidatesAfter: 5,
  exactLedgerHits: 2,
  reviewCallsAvoided: 2,
  providerDeferred: 1,
  cacheReuse: 1,
  reviewCalls: 4,
  resolvedAllocations: 2,
  candidatesRemoved: 9,
  callsPerResolvedAllocation: 2,
});

assert.deepEqual(result.tokens, {
  inputTokens: 310,
  outputTokens: 61,
  cachedTokens: 80,
  totalTokens: 371,
  measuredEvents: 3,
  inputMeasuredEvents: 3,
  outputMeasuredEvents: 3,
  cachedMeasuredEvents: 2,
  totalMeasuredEvents: 3,
  providerTotalMeasuredEvents: 1,
  totalComplete: true,
}, "each event contributes its explicit total or a complete input+output pair; mixed evidence must not undercount");
assert.deepEqual(result.spend, {
  totalUsd: null,
  knownPricedUsd: 0.01,
  pricedEvents: 2,
  unpricedEvents: 1,
  explicitlyFreeEvents: 1,
  measuredEvents: 3,
  fullyPriced: false,
}, "one unpriced event makes total spend unknown while preserving the known-priced subtotal");
assert.equal(result.timeClasses.productive.totalMs, 10000);
assert.equal(result.timeClasses["engineering-repair"].totalMs, 10000, "engineering repair time stays a separate bucket");
assert.equal(result.work.counters.providerCalls.total, 3);
assert.equal(result.work.counters.modelCalls.total, 2);
assert.equal(result.work.counters.queryCalls.total, 2);
assert.equal(result.work.counters.filesRead.total, 6);
assert.equal(result.work.counters.filesWritten.total, 3);
assert.equal(result.work.counters.bytesTransferred.total, 1000);
assert.equal(result.work.counters.bytesUsed.total, 250);
assert.equal(result.work.peakMemoryBytes, 2000);
assert.equal(result.work.amplification.providerCallsPerResolvedAllocation, 1.5);
assert.equal(result.work.amplification.modelCallsPerResolvedAllocation, 1);
assert.equal(result.work.amplification.queriesPerResolvedAllocation, 1);
assert.equal(result.work.amplification.reuseFraction, 0.8);
assert.equal(result.work.amplification.byteUtilization, 0.25);
assert.equal(result.work.amplification.deliveredFrameFraction, 1);

const unknown = summarizePerformanceMetrics([{kind:"model",status:"done"}]);
assert.deepEqual(unknown.tokens, {
  inputTokens:null, outputTokens:null, cachedTokens:null, totalTokens:null,
  measuredEvents:0, inputMeasuredEvents:0, outputMeasuredEvents:0, cachedMeasuredEvents:0,
  totalMeasuredEvents:0, providerTotalMeasuredEvents:0, totalComplete:false,
}, "unmeasured token work is unknown, never a fabricated zero total");
assert.deepEqual(unknown.spend, {
  totalUsd:null, knownPricedUsd:0, pricedEvents:0, unpricedEvents:0,
  explicitlyFreeEvents:0, measuredEvents:0, fullyPriced:null,
}, "no price evidence is unknown, not a zero-dollar fully-priced run");

const partialTokens = summarizePerformanceMetrics([
  {kind:"model", tokenUsage:{inputTokens:50, outputTokens:5}},
  {kind:"model", tokenUsage:{cachedTokens:20}},
]);
assert.equal(partialTokens.tokens.totalTokens, null, "a token-evidence event without a complete total makes the aggregate total unknown");
assert.equal(partialTokens.tokens.totalMeasuredEvents, 1);
assert.equal(partialTokens.tokens.measuredEvents, 2);
assert.equal(partialTokens.tokens.totalComplete, false);

assert.equal(unknown.work.peakMemoryBytes, null);
assert.equal(unknown.work.amplification.byteUtilization, null);
assert.throws(() => summarizePerformanceMetrics(null), /events must be an array/);
console.log("performance metrics: ok (p95, complete token/cost truth, time classes, resources, amplification)");
