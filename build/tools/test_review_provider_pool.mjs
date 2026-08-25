import assert from "node:assert/strict";
import crypto from "node:crypto";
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
import {recordS15VerifierRejection} from "./lib/s15_verifier_exclusions.mjs";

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

// The lower provider boundary must re-read the child summary/candidates/artifact
// immediately before an open-authority gateway call.  A post-seal candidate drift
// is rejected before the injected provider is entered.
const exactRoot = fs.mkdtempSync(path.join(os.tmpdir(), "review-provider-boundary-"));
fs.mkdirSync(path.join(exactRoot, "build", "runtime", "maintenance"), {recursive: true});
const exactArtifactPath = path.join(exactRoot, "assets", "exact.jpg");
fs.mkdirSync(path.dirname(exactArtifactPath), {recursive: true});
fs.writeFileSync(exactArtifactPath, Buffer.from("exact-artifact"));
const exactArtifactHash = crypto.createHash("sha256").update(fs.readFileSync(exactArtifactPath)).digest("hex");
const exactCandidates = {batchHash: "batch-exact", items: {"alloc-exact": {candidates: [{id: "candidate-exact", artifactPath: "assets/exact.jpg"}]}}};
const exactCandidatesPath = path.join(exactRoot, "assets", "candidates.json");
fs.writeFileSync(exactCandidatesPath, JSON.stringify(exactCandidates));
const exactCandidatesSha = crypto.createHash("sha256").update(fs.readFileSync(exactCandidatesPath)).digest("hex");
const exactSummary = {
  status: "read-only-plan", episode: "EPTEST", stage: "S15", batchHash: "batch-exact", recoveryId: "S15R-EP900-boundary", frontierDigest: "f".repeat(64),
  candidateBatchPath: "assets/candidates.json", candidateBatchSha256: exactCandidatesSha,
  units: [{allocationIds: ["alloc-exact"], allocationId: "alloc-exact", candidateId: "candidate-exact", sourceWorkId: "source-exact", reviewContract: "media-review-v4", artifactHash: exactArtifactHash, artifactPath: "assets/exact.jpg", capability: "image-semantic", modality: "image"}],
  routing: {"image-semantic": {selected: "direct-qualified", directQualifiedAdapter: {provider: "bluesminds", model: "vision-a", route: "bluesminds/vision-a", qualificationFingerprint: "fp-exact", providerProjectKeyBucket: "fixture-key", adapterContractVersion: "media-review-v4"}}},
};
const exactSummaryPath = path.join(exactRoot, "build", "runtime", "maintenance", "successor-summary.json");
fs.writeFileSync(exactSummaryPath, JSON.stringify(exactSummary));
const exactSummarySha = crypto.createHash("sha256").update(fs.readFileSync(exactSummaryPath)).digest("hex");
const exactUnit = exactSummary.units[0];
const exactRoute = {requestedCapability: "image-semantic", requestedProvider: "bluesminds", requestedModel: "vision-a", qualificationFingerprint: "fp-exact", providerProjectKeyBucket: "fixture-key", adapterContractVersion: "media-review-v4", dispatchSeal: {episode: "EPTEST", stage: "S15", batchHash: "batch-exact", recoveryId: exactSummary.recoveryId, frontierDigest: exactSummary.frontierDigest, dispatchSummaryPath: "build/runtime/maintenance/successor-summary.json", dispatchSummarySha256: exactSummarySha}, reviewUnits: [exactUnit]};
let exactCalls = 0;
const exactLane = {laneId: "bluesminds/vision-a", gatewayId: "bluesminds", model: "vision-a", actualModel: "vision-a", qualificationFingerprint: "fp-exact", providerProjectKeyBucket: "fixture-key"};
const exactOk = await dispatchReviewGatewayLane({root: exactRoot, lane: exactLane, episode: "EPTEST", purpose: "candidate-review", transmissionAuthority: authority, routeProvenance: exactRoute, media, callReviewGatewayImpl: async () => { exactCalls += 1; return {ok: true, actualProvider: "bluesminds", actualModel: "vision-a", text: JSON.stringify({ok: true})}; }});
assert.equal(exactOk.fallback, undefined, "open-authority exact gateway dispatch admits the sealed selected route");
assert.equal(exactCalls, 1);
assert.equal(exactOk.authoredBy.adapterContractVersion, "media-review-v4", "a response omitting contract telemetry uses the prevalidated sealed contract");
assert.equal(exactOk.authoredBy.routeProvenance.adapterContractVersion, "media-review-v4", "the admitted route provenance persists the validated contract");
// A selected OmniRoute adapter owns the sealed provenance even when the
// summary's direct adapter is absent/informational.  A response resolved to a
// different provider is typed and rejected after transport, never admitted.
const omniSummary = {...exactSummary, routing: {"image-semantic": {selected: "omniroute-free", omniRoute: {provider: "omniroute", model: "gemma-free", route: "omniroute/gemma-free", qualificationFingerprint: "fp-omni", providerProjectKeyBucket: "fixture-omni-key", adapterContractVersion: "media-review-v4"}}}};
fs.writeFileSync(exactSummaryPath, JSON.stringify(omniSummary));
const omniSummarySha = crypto.createHash("sha256").update(fs.readFileSync(exactSummaryPath)).digest("hex");
const omniRoute = {...exactRoute, requestedProvider: "omniroute", requestedModel: "gemma-free", qualificationFingerprint: "fp-omni", providerProjectKeyBucket: "fixture-omni-key", dispatchSeal: {...exactRoute.dispatchSeal, dispatchSummarySha256: omniSummarySha}};
const omniResult = await dispatchReviewGatewayLane({root: exactRoot, lane: {laneId: "omniroute/gemma-free", gatewayId: "omniroute", model: "gemma-free", actualModel: "gemma-free"}, episode: "EPTEST", purpose: "candidate-review", transmissionAuthority: authority, routeProvenance: omniRoute, media, callReviewGatewayImpl: async () => ({ok: true, actualProvider: "omniroute", actualResolvedProvider: "bluesminds", actualModel: "gemma-free", actualResolvedModel: "vision-a", text: JSON.stringify({ok: true})})});
assert.equal(omniResult.errorClass, "resolved-provider-mismatch", "selected OmniRoute provenance rejects a resolved provider mismatch");
assert.equal(exactCalls, 1, "resolved-provider mismatch never admits a response as evidence");
// Restore the exact direct route seal before exercising response-contract
// provenance; the preceding OmniRoute fixture intentionally changed the
// durable summary bytes.
fs.writeFileSync(exactSummaryPath, JSON.stringify(exactSummary));
const contractSummarySha = crypto.createHash("sha256").update(fs.readFileSync(exactSummaryPath)).digest("hex");
exactRoute.dispatchSeal.dispatchSummarySha256 = contractSummarySha;
let foreignCalls = 0;
const foreignContract = await dispatchReviewGatewayLane({root: exactRoot, lane: exactLane, episode: "EPTEST", purpose: "candidate-review", transmissionAuthority: authority, routeProvenance: exactRoute, media, callReviewGatewayImpl: async () => { foreignCalls += 1; return {ok: true, actualProvider: "bluesminds", actualModel: "vision-a", adapterContractVersion: "foreign-contract", text: JSON.stringify({ok: true})}; }});
assert.equal(foreignContract.errorClass, "resolved-provider-mismatch", "foreign response contract is rejected against the sealed selected route");
assert.equal(foreignContract.retryable, false, "a contract mismatch is not retryable through the same route");
assert.equal(foreignContract.text, "", "rejected contract response exposes no admitted text");
assert.equal(foreignContract.authoredBy, undefined, "rejected contract response exposes no authored evidence");
assert.equal(foreignCalls, 1, "foreign contract is checked after exactly one transport");
// The shared lower boundary independently consumes durable verifier exclusions, admissible
// evidence and capability/modality.  Upstream dispatch checks are deliberately bypassed here.
const directSummary = {...exactSummary, routing: {"image-semantic": {selected: "direct-qualified", directQualifiedAdapter: {provider: "bluesminds", model: "vision-a", route: "bluesminds/vision-a", qualificationFingerprint: "fp-exact", providerProjectKeyBucket: "fixture-key", adapterContractVersion: "media-review-v4"}}}};
const excludedState = recordS15VerifierRejection(null, {identity: {allocationId: "alloc-exact", candidateId: "candidate-exact", sourceWorkId: "source-exact", artifactHash: exactArtifactHash, reviewContract: "media-review-v4"}});
const excludedSummary = {...directSummary, verifierExclusions: excludedState};
fs.writeFileSync(exactSummaryPath, JSON.stringify(excludedSummary));
const excludedSha = crypto.createHash("sha256").update(fs.readFileSync(exactSummaryPath)).digest("hex");
const excludedRoute = {...exactRoute, requestedProvider: "bluesminds", requestedModel: "vision-a", qualificationFingerprint: "fp-exact", dispatchSeal: {...exactRoute.dispatchSeal, dispatchSummarySha256: excludedSha}, verifierExclusions: excludedState};
const excludedResult = await dispatchReviewGatewayLane({root: exactRoot, lane: exactLane, episode: "EPTEST", purpose: "candidate-review", transmissionAuthority: authority, routeProvenance: excludedRoute, media, callReviewGatewayImpl: async () => { exactCalls += 1; return {ok: true, actualProvider: "bluesminds", actualModel: "vision-a", text: JSON.stringify({ok: true})}; }});
assert.equal(excludedResult.errorClass, "s15-review-scope-invalid");
assert.equal(exactCalls, 1, "canonical verifier exclusion is rejected before gateway callback");
const evidencedSummary = {...directSummary, units: [{...exactUnit, evidenceSources: ["ledger:fixture"], evidenceValidation: {admissible: true}}]};
fs.writeFileSync(exactSummaryPath, JSON.stringify(evidencedSummary));
const evidencedSha = crypto.createHash("sha256").update(fs.readFileSync(exactSummaryPath)).digest("hex");
const evidencedRoute = {...exactRoute, dispatchSeal: {...exactRoute.dispatchSeal, dispatchSummarySha256: evidencedSha}};
const evidencedResult = await dispatchReviewGatewayLane({root: exactRoot, lane: exactLane, episode: "EPTEST", purpose: "candidate-review", transmissionAuthority: authority, routeProvenance: evidencedRoute, media, callReviewGatewayImpl: async () => { exactCalls += 1; return {ok: true, actualProvider: "bluesminds", actualModel: "vision-a", text: JSON.stringify({ok: true})}; }});
assert.equal(evidencedResult.errorClass, "s15-review-scope-invalid");
assert.equal(exactCalls, 1, "already-admissible evidence is rejected before gateway callback");
const capabilityMutation = {...directSummary, units: [{...exactUnit, capability: "temporal-video-review", modality: "video"}]};
fs.writeFileSync(exactSummaryPath, JSON.stringify(capabilityMutation));
const capabilitySha = crypto.createHash("sha256").update(fs.readFileSync(exactSummaryPath)).digest("hex");
const capabilityRoute = {...exactRoute, dispatchSeal: {...exactRoute.dispatchSeal, dispatchSummarySha256: capabilitySha}, reviewUnits: [{...exactUnit, capability: "image-semantic", modality: "image"}]};
const capabilityResult = await dispatchReviewGatewayLane({root: exactRoot, lane: exactLane, episode: "EPTEST", purpose: "candidate-review", transmissionAuthority: authority, routeProvenance: capabilityRoute, media, callReviewGatewayImpl: async () => { exactCalls += 1; return {ok: true, actualProvider: "bluesminds", actualModel: "vision-a", text: JSON.stringify({ok: true})}; }});
assert.equal(capabilityResult.errorClass, "s15-review-scope-invalid");
assert.equal(exactCalls, 1, "capability/modality mutation is rejected before gateway callback");
// Restore the direct summary before the existing candidate-drift regression.
fs.writeFileSync(exactSummaryPath, JSON.stringify(exactSummary));
const restoredSummarySha = crypto.createHash("sha256").update(fs.readFileSync(exactSummaryPath)).digest("hex");
exactRoute.dispatchSeal.dispatchSummarySha256 = restoredSummarySha;
fs.writeFileSync(exactCandidatesPath, JSON.stringify({...exactCandidates, drifted: true}));
const drifted = await dispatchReviewGatewayLane({root: exactRoot, lane: exactLane, episode: "EPTEST", purpose: "candidate-review", transmissionAuthority: authority, routeProvenance: exactRoute, media, callReviewGatewayImpl: async () => { exactCalls += 1; return {ok: true, actualProvider: "bluesminds", actualModel: "vision-a", text: JSON.stringify({ok: true})}; }});
assert.equal(drifted.errorClass, "s15-review-scope-invalid");
assert.equal(exactCalls, 1, "candidate/SHA drift is rejected before provider egress");
fs.rmSync(exactRoot, {recursive: true, force: true});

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
