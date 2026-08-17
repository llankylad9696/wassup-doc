#!/usr/bin/env node
import assert from "node:assert/strict";
import {summarizePerformanceMetrics} from "./lib/performance_metrics.mjs";

const events = [
  {kind: "stage", stage: "S1", startedAt: "2026-01-01T00:00:00.000Z", completedAt: "2026-01-01T00:00:10.000Z", queuedAt: "2026-01-01T00:00:00.000Z", attempts: 2, status: "completed"},
  {kind: "stage", stage: "S2", startedAt: "2026-01-01T00:00:05.000Z", completedAt: "2026-01-01T00:00:15.000Z", queueWaitMs: 250, retryCount: 1, status: "failed"},
  {kind: "provider", provider: "pexels", latencyMs: 80, cacheHit: "ledger", resultClass: "success"},
  {kind: "provider", provider: "pexels", latencyMs: 120, cacheHit: false, resultClass: "retryable"},
  {kind: "provider", provider: "archive", latencyMs: 40, cacheHit: true, resultClass: "success"},
  {kind: "review-funnel", funnel: {candidatesBefore: 10, candidatesAfter: 3, exactLedgerHits: 2, reviewCallsAvoided: 2, cacheReuse: 1, reviewCalls: 3, resolvedAllocations: 1}},
  {kind: "review-funnel", candidatesBefore: 4, candidatesAfter: 2, providerDeferred: true, reviewCall: true, allocationResolved: true},
];
const result = summarizePerformanceMetrics(events);
assert.equal(result.eventCount, 7);
assert.equal(result.stage.criticalPathMs, 15000, "overlapping stages form one 15-second critical path");
assert.equal(result.stage.queueWait.totalMs, 250);
assert.equal(result.providerLatency.pexels.p50Ms, 100);
assert.deepEqual(result.cache, {hits: 2, misses: 1, bySource: {ledger: 1, cache: 1}});
assert.equal(result.retries.total, 2);
assert.deepEqual(result.resultClasses, {completed: 1, failed: 1, success: 2, retryable: 1, unknown: 2});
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
assert.throws(() => summarizePerformanceMetrics(null), /events must be an array/);
console.log("performance metrics: ok");
