#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import {dispatchProductionWorkerTask} from "../lib/production_worker_dispatch.mjs";

const expiresAt = "2099-01-01T00:00:00.000Z";
const base = {
  qualificationStatus: "qualified",
  qualificationFingerprint: "a".repeat(64),
  qualificationObservedAt: "2026-01-01T00:00:00.000Z",
  qualificationExpiresAt: expiresAt,
  qualification: {status: "qualified", source: "fixture", contract: "production-worker-routing-v1", available: true, healthy: true},
  available: true,
  healthy: true,
  capabilities: ["text", "structured-output"],
  quotaRemaining: 10,
  quotaLimit: 10,
  maxConcurrent: 2,
  inFlight: 0,
};
const local = (overrides = {}) => ({
  ...base,
  laneId: "local-luna-xhigh",
  provider: "local-luna",
  model: "gpt-5.6-luna-xhigh",
  executionLocation: "local-process",
  networkAllowed: false,
  configuredProvider: "codex-local",
  verifiedProviderOrigin: "codex-local",
  providerOriginEvidence: "local-receipt",
  costUsd: 0,
  latencyMs: 40,
  ...overrides,
});
const omni = (overrides = {}) => ({
  ...base,
  laneId: "omniroute-luna",
  provider: "omniroute",
  model: "aug/gpt5.6-luna",
  actualResolvedProvider: "aug",
  actualResolvedModel: "gpt5.6-luna",
  providerProjectKeyBucket: "aug/key-1",
  routeProvenance: {gateway: "omniroute", provider: "aug", model: "gpt5.6-luna", providerProjectKeyBucket: "aug/key-1"},
  transmissionAuthorized: true,
  costUsd: 0.01,
  latencyMs: 100,
  ...overrides,
});
const direct = (overrides = {}) => ({
  ...base,
  laneId: "direct-gemini",
  provider: "gemini",
  adapter: "direct-key",
  model: "gemini-3.5-flash-lite",
  actualResolvedProvider: "gemini",
  actualResolvedModel: "gemini-3.5-flash-lite",
  actualResolvedProviderProjectKeyBucket: "gemini/key-1",
  routeProvenance: {requestedProvider: "gemini", requestedModel: "gemini-3.5-flash-lite", actualResolvedProvider: "gemini", actualResolvedModel: "gemini-3.5-flash-lite", actualResolvedProviderProjectKeyBucket: "gemini/key-1"},
  transmissionAuthorized: true,
  qualification: {...base.qualification, contract: "direct-provider-worker-v1", taskTypes: ["episode-artifact"]},
  taskType: "episode-artifact",
  costUsd: 0,
  latencyMs: 70,
  ...overrides,
});

const task = {taskId: "dispatch-test", role: "episode-artifact", taskType: "episode-artifact", requiredCapabilities: ["text", "structured-output"], routeEvidenceTtlMs: 365 * 24 * 60 * 60 * 1000};
const reserve = async () => ({ok: true, id: "reservation"});
const release = async () => {};

let result = await dispatchProductionWorkerTask({
  task,
  routes: [local()],
  adapters: {"local-luna-xhigh": async ({route}) => ({ok: true, value: {lane: route.laneId}, executionLocation: "local-process", providerCalls: 0, networkRequests: 0})},
  reserveCapacity: reserve,
  releaseCapacity: release,
  now: "2026-09-14T00:00:00Z",
});
assert.equal(result.ok, true, "a qualified local lane dispatches");
assert.equal(result.execution.actualResolvedProvider, "local-luna");

result = await dispatchProductionWorkerTask({
  task: {...task, preferredRoutes: ["omni-first"], routeWeights: {preference: 20, capability: 0, health: 0, provenance: 0, latency: 0, cost: 0, quota: 0, capacity: 0, policy: 0}},
  routes: [omni()],
  adapters: {"omniroute-luna": async () => ({ok: true, value: {lane: "omni"}, actualResolvedProvider: "aug", actualResolvedModel: "gpt5.6-luna", providerProjectKeyBucket: "aug/key-1", providerCalls: 1, networkRequests: 1})},
  reserveCapacity: reserve,
  releaseCapacity: release,
  now: "2026-09-14T00:00:00Z",
});
assert.equal(result.ok, true, "a qualified OmniRoute lane dispatches as a primary");
assert.equal(result.execution.actualResolvedProvider, "aug");

result = await dispatchProductionWorkerTask({
  task,
  routes: [direct()],
  adapters: {"direct-gemini": async () => ({ok: true, value: {lane: "direct"}, actualResolvedProvider: "gemini", actualResolvedModel: "gemini-3.5-flash-lite", actualResolvedProviderProjectKeyBucket: "gemini/key-1", providerCalls: 1, networkRequests: 1})},
  reserveCapacity: reserve,
  releaseCapacity: release,
  now: "2026-09-14T00:00:00Z",
});
assert.equal(result.ok, true, "a qualified direct-key lane dispatches as a primary");
assert.equal(result.execution.providerProjectKeyBucket, "gemini/key-1");

for (const badRoute of [
  local({qualificationStatus: "unknown"}),
  local({qualificationExpiresAt: "2020-01-01T00:00:00Z"}),
  local({qualificationExpiresAt: undefined, qualificationObservedAt: undefined}),
  local({credentialEnv: "GEMINI_API_KEY", qualificationFingerprint: undefined, qualification: {status: "qualified", source: undefined, contract: undefined}}),
]) {
  let invoked = false;
  result = await dispatchProductionWorkerTask({task, routes: [badRoute], adapters: {[badRoute.laneId]: async () => {invoked = true; return {ok: true, value: {}};}}, reserveCapacity: reserve, releaseCapacity: release, now: "2026-09-14T00:00:00Z"});
  assert.equal(result.ok, false, "missing/stale/untrusted evidence is fail-closed");
  assert.equal(invoked, false, "ineligible evidence never invokes an adapter");
}

// The route selected first may be any class; input order cannot create a class preference.
const omniFast = omni({latencyMs: 10, costUsd: 0});
const directSlow = direct({latencyMs: 400, costUsd: 1});
result = await dispatchProductionWorkerTask({
  task,
  routes: [directSlow, omniFast],
  adapters: {
    "omniroute-luna": async () => ({ok: true, value: {lane: "omni"}, actualResolvedProvider: "aug", actualResolvedModel: "gpt5.6-luna", providerProjectKeyBucket: "aug/key-1", providerCalls: 1, networkRequests: 1}),
    "direct-gemini": async () => ({ok: true, value: {lane: "direct"}, actualResolvedProvider: "gemini", actualResolvedModel: "gemini-3.5-flash-lite", actualResolvedProviderProjectKeyBucket: "gemini/key-1", providerCalls: 1, networkRequests: 1}),
  },
  reserveCapacity: reserve,
  releaseCapacity: release,
  now: "2026-09-14T00:00:00Z",
});
assert.equal(result.route.provider, "omniroute");

// Evidence/capacity is rechecked after selection and before the adapter is invoked.
const capacityRoute = local({maxConcurrent: 1, inFlight: 0});
let capacityInvoked = false;
result = await dispatchProductionWorkerTask({
  task,
  routes: [capacityRoute],
  adapters: {[capacityRoute.laneId]: async () => {capacityInvoked = true; return {ok: true, value: {}};}},
  reserveCapacity: reserve,
  releaseCapacity: release,
  beforeDispatch: () => {capacityRoute.inFlight = 1;},
  now: "2026-09-14T00:00:00Z",
});
assert.equal(result.ok, false);
assert.equal(capacityInvoked, false, "capacity exhaustion between select and dispatch blocks invocation");
assert(result.events.some(event => event.code === "ROUTE_CAPACITY_EXHAUSTED"));

// actualResolved* is the direct-adapter identity contract; a mismatch cannot be success.
let identityCalls = 0;
const identityRoute = direct();
result = await dispatchProductionWorkerTask({task, routes: [identityRoute], adapters: {[identityRoute.laneId]: async () => {identityCalls++; return {ok: true, value: {}, actualResolvedProvider: "other", actualResolvedModel: identityRoute.model, actualResolvedProviderProjectKeyBucket: "gemini/key-1", providerCalls: 1, networkRequests: 1};}}, reserveCapacity: reserve, releaseCapacity: release, now: "2026-09-14T00:00:00Z"});
assert.equal(result.ok, false);
assert.equal(result.status, "ROUTE_EXECUTION_IDENTITY_MISMATCH");
assert.equal(identityCalls, 1);

// Exactly one safe failover is allowed; no third adapter may run.
const first = omni({laneId: "omni-first", latencyMs: 10});
const second = direct({laneId: "direct-second", latencyMs: 20});
const third = local({laneId: "local-third", latencyMs: 30});
const calls = [];
result = await dispatchProductionWorkerTask({
  task: {...task, preferredRoutes: ["omni-first"], routeWeights: {preference: 20, capability: 0, health: 0, provenance: 0, latency: 0, cost: 0, quota: 0, capacity: 0, policy: 0}},
  routes: [first, second, third],
  adapters: {
    "omni-first": async () => {calls.push("first"); return {ok: false, error: "transient", retryable: true, sideEffectState: "none", providerCalls: 0, networkRequests: 0};},
    "direct-second": async () => {calls.push("second"); return {ok: true, value: {lane: "second"}, actualResolvedProvider: "gemini", actualResolvedModel: "gemini-3.5-flash-lite", actualResolvedProviderProjectKeyBucket: "gemini/key-1", providerCalls: 1, networkRequests: 1};},
    "local-third": async () => {calls.push("third"); return {ok: true, value: {lane: "third"}, executionLocation: "local-process", providerCalls: 0, networkRequests: 0};},
  },
  reserveCapacity: reserve,
  releaseCapacity: release,
  now: "2026-09-14T00:00:00Z",
});
assert.equal(result.ok, true);
assert.deepEqual(calls, ["first", "second"], "one alternate is the hard dispatch bound");

// Unknown side-effect state is not retried, even when the adapter calls it retryable.
const uncertain = omni({laneId: "omni-uncertain", latencyMs: 1});
const safeAlternate = direct({laneId: "direct-safe", latencyMs: 2});
let uncertainAlternateCalled = false;
result = await dispatchProductionWorkerTask({task, routes: [uncertain, safeAlternate], adapters: {
  "omni-uncertain": async () => ({ok: false, error: "timeout", retryable: true, providerCalls: 1, networkRequests: 1}),
  "direct-safe": async () => {uncertainAlternateCalled = true; return {ok: true, value: {}};},
}, reserveCapacity: reserve, releaseCapacity: release, now: "2026-09-14T00:00:00Z"});
assert.equal(result.ok, false);
assert.equal(uncertainAlternateCalled, false, "uncertain execution cannot be replayed on an alternate");

// No hidden legacy or build-time adapter is synthesized when injection is absent.
result = await dispatchProductionWorkerTask({task, routes: [local()], reserveCapacity: reserve, releaseCapacity: release, now: "2026-09-14T00:00:00Z"});
assert.equal(result.ok, false);
assert(result.events.some(event => event.code === "ADAPTER_UNWIRED"));

const source = fs.readFileSync(new URL("../lib/production_worker_dispatch.mjs", import.meta.url), "utf8");
assert.equal(/agent_space_worker_executor|AGENT_SPACE_API_KEY|opencode-go|ox-alpha/i.test(source), false, "dispatch boundary has no provider SDK, build-time, or legacy-default dependency");

console.log("production_worker_dispatch: PASS (fresh evidence/capacity recheck, equal local/direct/Omni primary eligibility, identity verification, one safe failover, uncertain-side-effect circuit, no injected-adapter fallback)");
