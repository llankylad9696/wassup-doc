#!/usr/bin/env node
import assert from "node:assert/strict";
import {containsAgentSpaceRouteMetadata, inspectProductionWorkerRoute, isBuildTimeAgentSpaceRoute, selectProductionWorkerRoute} from "./lib/production_worker_router.mjs";

const local = (overrides = {}) => ({
  laneId: "local-luna-xhigh",
  provider: "local-luna",
  model: "gpt-5.6-luna-xhigh",
  qualificationStatus: "qualified",
  qualificationFingerprint: "a".repeat(64),
  qualification: {status: "qualified", source: "build/runtime/local_luna_qualification.json", contract: "s06-local-luna-worker-v1", available: true, healthy: true},
  available: true,
  healthy: true,
  executionLocation: "local-process",
  networkAllowed: false,
  networkRequests: 0,
  configuredProvider: "codex-local",
  verifiedProviderOrigin: "codex-local",
  providerOriginEvidence: "local-provider-boundary-receipt",
  capabilities: ["text", "reasoning", "structured-output"],
  latencyMs: 40,
  costUsd: 0,
  quotaRemaining: 20,
  quotaLimit: 20,
  maxConcurrent: 2,
  inFlight: 0,
  ...overrides,
});

const omni = (overrides = {}) => ({
  laneId: "omniroute-luna",
  provider: "omniroute",
  model: "aug/gpt5.6-luna",
  qualificationStatus: "qualified",
  qualificationFingerprint: "b".repeat(64),
  qualification: {status: "qualified", source: "build/runtime/maintenance/omniroute-qualified.json", contract: "production-worker-routing-v1", available: true, healthy: true},
  available: true,
  healthy: true,
  routeProvenance: {gateway: "omniroute", provider: "aug", model: "gpt5.6-luna", providerProjectKeyBucket: "project/key-1"},
  actualProvider: "aug",
  actualModel: "gpt5.6-luna",
  providerProjectKeyBucket: "project/key-1",
  transmissionAuthorized: true,
  capabilities: ["text", "reasoning", "structured-output"],
  latencyMs: 120,
  costUsd: 0.01,
  quotaRemaining: 100,
  quotaLimit: 100,
  maxConcurrent: 2,
  inFlight: 0,
  ...overrides,
});

const direct = (overrides = {}) => ({
  laneId: "direct-gemini",
  provider: "gemini",
  adapter: "direct-key",
  model: "gemini-3.5-flash-lite",
  credentialEnv: "GEMINI_API_KEY",
  qualificationStatus: "qualified",
  qualificationFingerprint: "c".repeat(64),
  qualification: {status: "qualified", source: "build/runtime/maintenance/gemini-qualified.json", contract: "direct-provider-worker-v1", available: true, healthy: true, taskTypes: ["episode-artifact"]},
  available: true,
  healthy: true,
  actualProvider: "gemini",
  actualModel: "gemini-3.5-flash-lite",
  providerProjectKeyBucket: "gemini-project/key-1",
  transmissionAuthorized: true,
  capabilities: ["text", "structured-output"],
  latencyMs: 80,
  costUsd: 0,
  quotaRemaining: 40,
  quotaLimit: 40,
  maxConcurrent: 3,
  inFlight: 0,
  ...overrides,
});

const task = {requiredCapabilities: ["text", "structured-output"]};

assert.equal(containsAgentSpaceRouteMetadata({effectiveProvider: {name: "agent_space"}}), true, "nested effective-provider aliases are detected");
assert.equal(containsAgentSpaceRouteMetadata({routeProvenance: {provider: "omniroute", model: "gpt-5.6-luna"}}), false, "non-Agent.Space metadata remains usable");

let decision = selectProductionWorkerRoute({task, routes: [local(), omni()]});
assert.equal(decision.ok, true);
assert.equal(decision.route.provider, "local-luna", "local route wins when it has the better live latency/cost profile");
assert.equal(decision.candidates.length, 2, "default failover set is bounded to the primary plus one qualified alternate");
assert.equal(decision.providerCalls, 0);
assert.equal(decision.networkRequests, 0);

decision = selectProductionWorkerRoute({task, routes: [local({latencyMs: 900, costUsd: 1.5}), omni({latencyMs: 20, costUsd: 0})]});
assert.equal(decision.route.provider, "omniroute", "OmniRoute may be primary when its qualified latency/cost profile is better");

decision = selectProductionWorkerRoute({task: {...task, routeWeights: {latency: 12, cost: 1, quota: 1}}, routes: [local({latencyMs: 15, costUsd: 0.5}), omni({latencyMs: 400, costUsd: 0, quotaRemaining: 1000, quotaLimit: 1000})]});
assert.equal(decision.route.provider, "local-luna", "task capability/latency policy can select local without a provider hard-code");

decision = selectProductionWorkerRoute({task: {...task, routeWeights: {policy: 20, latency: 0, cost: 0, quota: 0, capacity: 0, provenance: 0}}, routes: [local({policyRank: 20}), omni({policyRank: 1})]});
assert.equal(decision.route.provider, "omniroute", "an explicit policy rank can choose OmniRoute without a provider hard-code");

decision = selectProductionWorkerRoute({task: {...task, taskType: "episode-artifact"}, routes: [omni({latencyMs: 700, costUsd: 1}), direct({latencyMs: 10, costUsd: 0})]});
assert.equal(decision.route.provider, "direct-provider", "a qualified direct provider-key lane may be primary when its task fit and live profile win");
assert.equal(decision.route.provenance.actualProvider, "gemini");
assert.equal(decision.route.provenance.providerProjectKeyBucket, "gemini-project/key-1");
assert.equal(inspectProductionWorkerRoute(direct({qualification: {status: "qualified", source: "fixture", contract: "direct-provider-worker-v1", taskTypes: ["other-task"]}}), {task: {...task, taskType: "episode-artifact"}}).code, "DIRECT_TASK_NOT_QUALIFIED", "direct provider qualification is task-specific");
assert.equal(inspectProductionWorkerRoute(direct({providerProjectKeyBucket: null, qualification: {status: "qualified", source: "fixture", contract: "direct-provider-worker-v1", taskTypes: ["all"], transmissionAuthorized: true}}), {task: {...task, taskType: "episode-artifact"}}).code, "DIRECT_KEY_BUCKET_MISSING", "direct provider routes require a stable key bucket");

// Gemini Live/Flash emit resolved identity under actualResolved* fields.  The selector must
// preserve that adapter contract instead of requiring a second, lossy provenance translation.
const resolvedDirect = direct({
  actualProvider: undefined,
  actualModel: undefined,
  providerProjectKeyBucket: undefined,
  actualResolvedProvider: "gemini",
  actualResolvedModel: "gemini-3.5-flash-lite",
  actualResolvedProviderProjectKeyBucket: "gemini-project/key-1",
  routeProvenance: {
    requestedProvider: "gemini",
    requestedModel: "gemini-3.5-flash-lite",
    actualResolvedProvider: "gemini",
    actualResolvedModel: "gemini-3.5-flash-lite",
    actualResolvedProviderProjectKeyBucket: "gemini-project/key-1",
  },
});
assert.equal(inspectProductionWorkerRoute(resolvedDirect, {task: {...task, taskType: "episode-artifact"}}).ok, true, "direct adapter actualResolved provenance is normalized");

decision = selectProductionWorkerRoute({task, routes: [local({healthy: false}), omni({transmissionAuthorized: false})]});
assert.equal(decision.ok, false, "no healthy/authorized candidate fails closed");
assert.equal(decision.status, "no-qualified-production-route");
assert(decision.rejected.some(row => row.code === "ROUTE_UNHEALTHY"));
assert(decision.rejected.some(row => row.code === "OMNI_TRANSMISSION_UNAUTHORIZED"));

for (const route of [
  local({effectiveProvider: "agent-space"}),
  local({metadata: {resolvedProvider: "Agent.Space"}}),
  omni({routeProvenance: {gateway: "omniroute", provider: "Agent_Space", model: "x", providerProjectKeyBucket: "bucket"}}),
]) {
  const checked = inspectProductionWorkerRoute(route, {task});
  assert.equal(checked.ok, false);
  assert.equal(checked.code, "AGENT_SPACE_PRODUCTION_FORBIDDEN", "Agent.Space is rejected even when hidden in effective/provenance metadata");
}

assert.equal(inspectProductionWorkerRoute(local({qualificationStatus: "qualified", qualificationFingerprint: undefined, qualification: {status: "qualified"}}), {task}).code, "QUALIFICATION_EVIDENCE_MISSING", "catalog/status alone is not qualification evidence");
assert.equal(inspectProductionWorkerRoute(local({configuredProvider: "agentrouter", verifiedProviderOrigin: "agentrouter"}), {task}).code, "LOCAL_PROVIDER_ORIGIN_REMOTE");
assert.equal(inspectProductionWorkerRoute(local({networkAllowed: true}), {task}).code, "LOCAL_NETWORK_FORBIDDEN");
assert.equal(inspectProductionWorkerRoute(omni({providerProjectKeyBucket: null, routeProvenance: {gateway: "omniroute", provider: "aug", model: "gpt5.6-luna", providerProjectKeyBucket: null}}), {task}).code, "OMNI_KEY_BUCKET_MISSING");
assert.equal(inspectProductionWorkerRoute(local({quotaRemaining: 0}), {task}).code, "ROUTE_QUOTA_EXHAUSTED");
assert.equal(inspectProductionWorkerRoute(local({inFlight: 2}), {task}).code, "ROUTE_CAPACITY_EXHAUSTED");
assert.equal(inspectProductionWorkerRoute(local({nextEligibleAt: "2099-01-01T00:00:00Z"}), {task, now: "2026-01-01T00:00:00Z"}).code, "ROUTE_COOLDOWN");
assert.equal(inspectProductionWorkerRoute(local({capabilities: ["text"]}), {task}).code, "CAPABILITY_MISMATCH");

assert.equal(isBuildTimeAgentSpaceRoute({buildScope: "Build-1", executionOnly: true, provider: "agent-space", model: "gpt-5.6-luna"}), true, "Agent.Space remains representable only as an explicit Build-1 route");
assert.equal(isBuildTimeAgentSpaceRoute({buildScope: "Build-1", executionOnly: true, provider: "local-luna", model: "gpt-6-astra"}), false, "a local provider cannot claim the Astra build-time exception");
assert.equal(isBuildTimeAgentSpaceRoute({buildScope: "production", executionOnly: true, provider: "agent-space", model: "gpt-5.6-luna"}), false, "production cannot claim the build-time Agent.Space exception");

console.log("test_production_worker_router: PASS (dynamic qualified local/Omni/direct-key selection, capability/health/quota/capacity gating, bounded failover, Agent.Space alias rejection, build-time boundary)");
