import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  dispatchReviewGatewayLane,
  eligibleReviewGatewayLanes,
  gatewayQualificationStatus,
  laneHealthy,
  loadReviewGatewayHealth,
  recordReviewGatewayAdmissibility,
  recordReviewGatewayTransport,
  workConservingLaneOrder,
} from "./lib/review_provider_pool.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "review-provider-pool-"));
fs.mkdirSync(path.join(root, "build", "runtime", "maintenance"), {recursive: true});
fs.mkdirSync(path.join(root, "build", "runtime"), {recursive: true});
fs.mkdirSync(path.join(root, "build", "analytics"), {recursive: true});

const qualifiedRow = (gatewayId, model, routeState = "ACTIVE_FUNDED") => ({
  gatewayId,
  credentialPresent: true,
  routeState,
  selectedModel: model,
  actualModel: model,
  actualModelStable: true,
  benchmarkQualified: true,
  checks: {strictReviewSchema: true, benchmark: true},
});
const capabilities = {
  schemaVersion: 1,
  gateways: {
    bluesminds: qualifiedRow("bluesminds", "vision-a"),
    orcarouter: qualifiedRow("orcarouter", "vision-b", "ACTIVE_FREE"),
    omniroute: qualifiedRow("omniroute", "antigravity/gemini-3.5-flash-low", "ACTIVE_UNKNOWN_BILLING"),
    agentrouter: {...qualifiedRow("agentrouter", "vision-c"), routeState: "AUTH_FAILED"},
  },
};
const authority = (_root, {episode, purpose, provider}) => episode === "EPTEST" && purpose === "candidate-review" && ["agentrouter", "bluesminds", "omniroute", "orcarouter"].includes(provider)
  ? {authority: "delegated-by-user", provider, purpose: "candidate-review", minimumNecessaryPayload: true, secretsAllowed: false}
  : null;
const media = [{mimeType: "image/png", base64: Buffer.from("synthetic-image").toString("base64")}];

assert.equal(gatewayQualificationStatus(root, "agentrouter", {capabilities, requireCurrentEvidence: false}).qualified, false);
assert.match(gatewayQualificationStatus(root, "agentrouter", {capabilities, requireCurrentEvidence: false}).reasons.join(","), /route-state-AUTH_FAILED/);
const lanes = eligibleReviewGatewayLanes(root, {
  episode: "EPTEST",
  purpose: "candidate-review",
  media,
  capabilities,
  requireCurrentEvidence: false,
  transmissionAuthority: authority,
});
assert.deepEqual(lanes.map(lane => lane.gatewayId), ["bluesminds", "omniroute", "orcarouter"]);
capabilities.gateways.agentrouter.routeState = "ACTIVE_FUNDED";
const agentRouterLanes = eligibleReviewGatewayLanes(root, {
  episode: "EPTEST",
  purpose: "candidate-review",
  media,
  capabilities,
  requireCurrentEvidence: false,
  transmissionAuthority: authority,
});
assert.deepEqual(agentRouterLanes.map(lane => lane.gatewayId), ["agentrouter", "bluesminds", "omniroute", "orcarouter"], "a repaired AgentRouter credential may enter the same qualified pool without a source edit");
capabilities.gateways.agentrouter.routeState = "AUTH_FAILED";
assert.equal(eligibleReviewGatewayLanes(root, {episode: "EPTEST", purpose: "candidate-review", media: [{mimeType: "video/mp4", base64: "x"}], capabilities, requireCurrentEvidence: false, transmissionAuthority: authority}).length, 0, "image-only gateways must not receive temporal media");

// OmniRoute free discovery remains inert until a candidate is explicitly promoted with the exact
// contract, qualification fingerprint, project/key bucket, and transmission-open marker.
fs.writeFileSync(path.join(root, "build", "runtime", "maintenance", "omniroute_free_lane_inventory.json"), JSON.stringify({
  schemaVersion: 2,
  generatedAt: "2026-08-24T00:00:00.000Z",
  transmissionOpened: true,
  routingMutation: false,
  health: {status: "healthy"},
  freeCandidates: [
    {
      provider: "nvidia",
      modelId: "antigravity/gemini-3.5-flash-low",
      modality: ["image"],
      claimedFreeTier: "fixture-free",
      enabled: true,
      qualificationStatus: "qualified",
      contract: "s15-image-semantic-v1",
      qualificationFingerprint: "fixture-qualification",
      providerProjectKeyBucket: "fixture-project/key-1",
      actualResolvedProvider: "gemini",
      actualResolvedModel: "gemini-3.5-flash-low",
      transmissionAuthorized: true,
      sourceUrls: ["https://provider.example/limits"],
    },
    {
      provider: "nvidia",
      modelId: "antigravity/unqualified-image",
      modality: ["image"],
      enabled: false,
      qualificationStatus: "unqualified",
      contract: "s15-image-semantic-v1",
    },
  ],
}), "utf8");
const freeInventoryLanes = eligibleReviewGatewayLanes(root, {
  episode: "EPTEST",
  purpose: "candidate-review",
  media,
  capabilities,
  requireCurrentEvidence: false,
  transmissionAuthority: authority,
});
const promotedFreeLane = freeInventoryLanes.find(lane => lane.freeInventory === true);
assert.ok(promotedFreeLane, "an explicitly promoted free inventory candidate enters the OmniRoute image pool");
assert.equal(promotedFreeLane.gatewayId, "omniroute");
assert.equal(promotedFreeLane.model, "antigravity/gemini-3.5-flash-low");
assert.equal(freeInventoryLanes.filter(lane => lane.freeInventory === true).length, 1, "unqualified/disabled inventory candidates remain closed");

const firstOrder = workConservingLaneOrder(lanes, "pool-test");
const secondOrder = workConservingLaneOrder(lanes, "pool-test");
assert.equal(firstOrder.length, 3);
assert.notEqual(firstOrder[0].laneId, secondOrder[0].laneId, "independent work should rotate across healthy lanes");

let successResponseFormat = null;
const success = await dispatchReviewGatewayLane({
  root,
  lane: lanes[0],
  episode: "EPTEST",
  purpose: "candidate-review",
  transmissionAuthority: authority,
  media,
  responseJsonSchema: {type: "object", required: ["verdict"], properties: {verdict: {type: "string"}}, additionalProperties: false},
  userText: "return the strict review object",
  callReviewGatewayImpl: async (request) => { successResponseFormat = request.responseFormat; return {
    ok: true,
    actualModel: "vision-a",
    requestId: "request-a",
    text: JSON.stringify({ok: true}),
    usage: {inputTokens: 3, outputTokens: 4, totalTokens: 7},
    actualCostUsd: 0.0001,
    latencyMs: 8,
  }; },
});
assert.equal(success.fallback, undefined);
assert.equal(success.authoredBy.provider, "bluesminds");
assert.equal(success.authoredBy.model, "vision-a");
assert.equal(success.authoredBy.transmissionAuthority.secretsAllowed, false);
assert.deepEqual(successResponseFormat, {type: "json_schema", json_schema: {name: "s15_media_review", strict: true, schema: {type: "object", required: ["verdict"], properties: {verdict: {type: "string"}}, additionalProperties: false}}}, "the exact S15 schema must reach OpenAI-compatible gateway adapters");
const freeResult = await dispatchReviewGatewayLane({
  root,
  lane: promotedFreeLane,
  episode: "EPTEST",
  purpose: "candidate-review",
  transmissionAuthority: authority,
  routeProvenance: {requestedCapability: "image-semantic", candidateId: "candidate-free", artifactHash: "a".repeat(64)},
  media,
  callReviewGatewayImpl: async () => ({ok: true, actualProvider: "gemini", actualModel: "gemini-3.5-flash-low", providerProjectKeyBucket: "fixture-project/key-1", text: JSON.stringify({ok: true}), actualCostUsd: 0}),
});
assert.equal(freeResult.authoredBy.routeProvenance.requestedCapability, "image-semantic");
assert.equal(freeResult.authoredBy.routeProvenance.qualificationFingerprint, "fixture-qualification");
assert.equal(freeResult.authoredBy.routeProvenance.providerProjectKeyBucket, "fixture-project/key-1");
let health = loadReviewGatewayHealth(root).lanes[lanes[0].laneId];
assert.equal(health.transport.successes, 1);
assert.equal(health.admissibility.rejectedResponses, 0, "transport success must not imply admissibility");

recordReviewGatewayAdmissibility(root, lanes[0], {admissible: false, reason: "invalid-json-schema"});
health = loadReviewGatewayHealth(root).lanes[lanes[0].laneId];
assert.equal(health.transport.state, "healthy");
assert.equal(health.admissibility.state, "cooldown");
assert.equal(laneHealthy(health), false);
recordReviewGatewayAdmissibility(root, lanes[0], {admissible: false, reason: "invalid-json-schema"});
health = loadReviewGatewayHealth(root).lanes[lanes[0].laneId];
assert.equal(health.admissibility.state, "open", "repeated inadmissible output must circuit only the offending lane");
assert.equal(laneHealthy(loadReviewGatewayHealth(root).lanes[lanes[1].laneId]), true, "another lane remains eligible");

const invalid = await dispatchReviewGatewayLane({
  root,
  lane: lanes[1],
  episode: "EPTEST",
  purpose: "candidate-review",
  transmissionAuthority: authority,
  media,
  callReviewGatewayImpl: async () => ({ok: true, actualModel: "antigravity/gemini-3.5-flash-low", text: "prose instead of JSON", latencyMs: 4}),
});
assert.equal(invalid.fallback, undefined, "raw provider output remains visible to the strict parser");
health = loadReviewGatewayHealth(root).lanes[lanes[1].laneId];
assert.equal(health.transport.successes, 1);
assert.equal(health.admissibility.rejectedResponses, 1);

let deniedCalls = 0;
const denied = await dispatchReviewGatewayLane({
  root,
  lane: lanes[0],
  episode: "EPTEST",
  purpose: "wrong-purpose",
  transmissionAuthority: authority,
  media,
  callReviewGatewayImpl: async () => { deniedCalls += 1; return {ok: true, text: "should not be sent"}; },
});
assert.equal(denied.authorizationRequired, true, "direct gateway dispatch rechecks exact transmission scope");
assert.equal(denied.errorClass, "authorization-required");
assert.equal(deniedCalls, 0, "denied gateway dispatch does not invoke the provider transport");
assert.equal(denied.costUsd, 0, "denied gateway dispatch has zero cost");
assert.match(fs.readFileSync(path.join(root, "build", "analytics", "review_gateway_metrics.jsonl"), "utf8"), /transmission-denied/);

recordReviewGatewayTransport(root, lanes[1], {ok: false, errorClass: "COOLDOWN", retryAfterMs: 60000});
const afterCooldown = loadReviewGatewayHealth(root).lanes[lanes[1].laneId];
assert.equal(afterCooldown.transport.state, "cooldown");
assert.equal(afterCooldown.admissibility.state, "cooldown", "transport and admissibility health remain separately observable");
const metrics = fs.readFileSync(path.join(root, "build", "analytics", "review_gateway_metrics.jsonl"), "utf8");
assert.ok(metrics.includes("transport-success"));
assert.ok(!metrics.includes("synthetic-secret"));

fs.rmSync(root, {recursive: true, force: true});
console.log("test_review_provider_pool: PASS (qualification gating, AgentRouter quarantine, scoped image lanes, work-conserving rotation, separate transport/admissibility health, telemetry redaction)");
