#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {buildGeminiFlashTemporalRouteProvenance, geminiFlashTemporalLaneState, runGeminiFlashTemporalReview, normalizeTemporalReviewResult, temporalReviewRequired, temporalFlashFallbackRequired, GEMINI_FLASH_TEMPORAL_CAPABILITY_FILE, GEMINI_FLASH_TEMPORAL_CONTRACT, GEMINI_FLASH_TEMPORAL_ENDPOINT, GEMINI_FLASH_TEMPORAL_MODEL} from "./lib/gemini_flash_temporal.mjs";
import {buildTemporalFrameVerdictSchema} from "./lib/temporal_frame_verdict.mjs";
import {activateBuildDelegation, authorizeMediaReviewTransmission} from "./lib/build_delegation.mjs";
import {recordProviderBackoff, providerBackoffSnapshot} from "./lib/provider_rate_limits.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "gemini-flash-temporal-"));
const testEpisode = `EP${"9".repeat(3)}`;
fs.mkdirSync(path.join(root, "build", "runtime", "maintenance"), {recursive: true});
fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
fs.copyFileSync(path.join(process.cwd(), "build", "config", "llm_routing.json"), path.join(root, "build", "config", "llm_routing.json"));
assert.equal(geminiFlashTemporalLaneState(root, {episode: testEpisode}).qualified, false, "no qualification record must fail closed");
const capabilityPath = path.join(root, GEMINI_FLASH_TEMPORAL_CAPABILITY_FILE);
fs.writeFileSync(capabilityPath, JSON.stringify({models: {[GEMINI_FLASH_TEMPORAL_MODEL]: {
  status: "qualified",
  model: GEMINI_FLASH_TEMPORAL_MODEL,
  contract: GEMINI_FLASH_TEMPORAL_CONTRACT,
  reducerVersion: "temporal-frame-verdict-reducer-v1",
  probeSha256: "flash-qualified-probe-sha",
  checkedAt: new Date().toISOString(),
}}}));
assert.equal(geminiFlashTemporalLaneState(root, {episode: testEpisode}).qualified, false, "qualification alone must not mint transmission authority");
process.env.PRODUCTION_AGENT = "agent";
activateBuildDelegation({root, actor: "agent", userStatement: "The user authorizes this fixture's temporary recovery delegation.", reason: "test-only delegated temporal lane circuit", episode: testEpisode, expiresAt: new Date(Date.now() + 60_000).toISOString(), capabilities: ["production-recovery"]});
authorizeMediaReviewTransmission({root, actor: "agent", userStatement: "The user authorizes this fixture's candidate review transmission.", reason: "test-only candidate review transmission scope", episodes: [testEpisode], purposes: ["candidate-review"], providers: ["gemini"]});
let unsealedQualificationCalls = 0;
const nullTemporalResult = await runGeminiFlashTemporalReview({
  root,
  episode: testEpisode,
  purpose: "candidate-review",
  qualificationProbe: true,
  frames: [{frameIndex: 0, timestampSec: 0, frameHash: "frame-hash", mimeType: "image/jpeg", base64: "AA=="}],
  llmTask: async (_root, _task, input) => {
    unsealedQualificationCalls += 1;
    assert.equal(input.routeProvenance.candidateId, undefined, "unsealed Flash qualification route intentionally has no candidate identity");
    assert.equal(input.routeProvenance.artifactHash, undefined, "unsealed Flash qualification route intentionally has no sealed artifact hash");
    return null;
  },
});
assert.equal(nullTemporalResult.fallback, true, "null temporal adapter result must fail closed");
assert.equal(nullTemporalResult.errorClass, "temporal-review-unavailable", "null temporal result must be typed as unavailable");
assert.equal(unsealedQualificationCalls, 1, "unsealed Flash qualification must reach its fixture adapter without edge identity");
assert.equal(normalizeTemporalReviewResult(null).fallback, true, "normalizer must convert empty temporal results to a typed outcome");
assert.equal(normalizeTemporalReviewResult({}).errorClass, "temporal-review-unavailable", "empty temporal adapter result must be typed as unavailable");
assert.equal(temporalReviewRequired({isVideo: false, actionRequired: true}), false, "image review must not enter the temporal lane");
assert.equal(temporalReviewRequired({isVideo: true, actionRequired: true}), true, "action-required video must enter the temporal lane");
assert.equal(temporalFlashFallbackRequired({liveMatchesPlan: false, liveQualified: true, liveTransportDeferred: false}), true, "healthy Live must not suppress the exact direct Flash plan");
assert.equal(temporalFlashFallbackRequired({liveMatchesPlan: true, liveQualified: true, liveTransportDeferred: false}), false, "matching healthy Live plan may remain on Live");

// FALLBACK ROUTE PROVENANCE REGRESSION. The exact S15 plan can still carry the
// Live route as parent lineage when that lane is circuited. The Flash adapter must
// replace the provider identity/contract with its own current qualification while
// preserving the sealed parent unit identity and recording the typed reason.
const flashFallbackRoute = buildGeminiFlashTemporalRouteProvenance({
  routeProvenance: {
    requestedCapability: "temporal-video-review",
    routeId: "direct-qualified-gemini-live-adapter",
    requestedProvider: "gemini",
    requestedModel: "gemini-3.1-flash-live-preview",
    adapterContractVersion: "gemini-live-temporal-review-v1",
    qualificationFingerprint: "stale-live-probe-sha",
    candidateId: "fixture:temporal-candidate",
    artifactHash: "a".repeat(64),
    dispatchSeal: {dispatchSummaryPath: "build/runtime/maintenance/s15_exact_dispatch_summary.json"},
    reviewUnits: [{allocationId: "allocation-1", candidateId: "fixture:temporal-candidate", artifactHash: "a".repeat(64), reviewContract: "contract-1"}],
    fallbackReason: "live-contract-circuit",
  },
  qualification: {probeSha256: "current-flash-probe-sha"},
});
assert.equal(flashFallbackRoute.requestedCapability, "temporal-video-review");
assert.equal(flashFallbackRoute.routeId, "direct-qualified-flash-temporal-adapter");
assert.equal(flashFallbackRoute.requestedProvider, "gemini");
assert.equal(flashFallbackRoute.requestedModel, GEMINI_FLASH_TEMPORAL_MODEL);
assert.equal(flashFallbackRoute.adapterContractVersion, GEMINI_FLASH_TEMPORAL_CONTRACT);
assert.equal(flashFallbackRoute.qualificationFingerprint, "current-flash-probe-sha");
assert.equal(flashFallbackRoute.fallbackReason, "live-contract-circuit");
assert.equal(flashFallbackRoute.candidateId, "fixture:temporal-candidate");
assert.equal(flashFallbackRoute.artifactHash, "a".repeat(64));
assert.equal(flashFallbackRoute.reviewUnits.length, 1);

let fallbackRouteAtDispatch = null;
const fallbackDispatchResult = await runGeminiFlashTemporalReview({
  root,
  episode: testEpisode,
  purpose: "candidate-review",
  frames: [0, 1, 2].map(frameIndex => ({frameIndex, timestampSec: frameIndex, frameHash: `fallback-frame-${frameIndex}`, mimeType: "image/jpeg", base64: "AA=="})),
  routeProvenance: {
    requestedCapability: "temporal-video-review",
    routeId: "direct-qualified-gemini-live-adapter",
    requestedProvider: "gemini",
    requestedModel: "gemini-3.1-flash-live-preview",
    adapterContractVersion: "gemini-live-temporal-review-v1",
    qualificationFingerprint: "stale-live-probe-sha",
    candidateId: "fixture:temporal-candidate",
    artifactHash: "a".repeat(64),
    fallbackReason: "live-transport-defer",
  },
  llmTask: async (_root, _task, input) => {
    fallbackRouteAtDispatch = input.routeProvenance;
    return {text: JSON.stringify({frames: [0, 1, 2].map(frameIndex => ({frameIndex, semantic: true, action: true, confidence: 0.95}))}), authoredBy: {provider: "gemini", model: GEMINI_FLASH_TEMPORAL_MODEL}};
  },
});
assert.equal(fallbackDispatchResult.ok, true, "qualified Flash fallback fixture should admit a valid action window");
assert.equal(fallbackRouteAtDispatch.routeId, "direct-qualified-flash-temporal-adapter");
assert.equal(fallbackRouteAtDispatch.requestedModel, GEMINI_FLASH_TEMPORAL_MODEL, "Live model must never reach the Flash adapter boundary");
assert.equal(fallbackRouteAtDispatch.adapterContractVersion, GEMINI_FLASH_TEMPORAL_CONTRACT);
assert.equal(fallbackRouteAtDispatch.qualificationFingerprint, "flash-qualified-probe-sha");
assert.equal(fallbackRouteAtDispatch.fallbackReason, "live-transport-defer");
assert.equal(fallbackRouteAtDispatch.candidateId, "fixture:temporal-candidate");
assert.equal(fallbackRouteAtDispatch.artifactHash, "a".repeat(64));

// CONCURRENT CIRCUIT REGRESSION. Two requests can already hold a dispatch lease when the first
// malformed response trips the exact model+contract circuit. Both in-flight calls are allowed to
// finish, but the second response is typed/rejected and a NEW caller is refused before its injected
// provider function is entered. No replacement/retry amplification is permitted.
const temporalFrames = [
  {frameIndex: 0, timestampSec: 0, frameHash: "frame-0", mimeType: "image/jpeg", base64: "AA=="},
  {frameIndex: 1, timestampSec: 1, frameHash: "frame-1", mimeType: "image/jpeg", base64: "AA=="},
  {frameIndex: 2, timestampSec: 2, frameHash: "frame-2", mimeType: "image/jpeg", base64: "AA=="},
];
const validTemporalText = JSON.stringify({frames: temporalFrames.map(frame => ({
  frameIndex: frame.frameIndex,
  semantic: true,
  action: true,
  confidence: 0.95,
}))});

// PARSED-BUT-INADMISSIBLE REGRESSION. A transport-successful response can satisfy the
// frame schema yet fail the required action-window reducer. That result must circuit only
// this temporal model+contract and be non-retryable; it must not become another provider
// attempt while image lanes remain independent.
const noWindowRoot = fs.mkdtempSync(path.join(os.tmpdir(), "gemini-flash-temporal-no-window-"));
const noWindowEpisode = `EP${"8".repeat(3)}`;
fs.mkdirSync(path.join(noWindowRoot, "build", "runtime", "maintenance"), {recursive: true});
fs.mkdirSync(path.join(noWindowRoot, "build", "config"), {recursive: true});
fs.copyFileSync(path.join(process.cwd(), "build", "config", "llm_routing.json"), path.join(noWindowRoot, "build", "config", "llm_routing.json"));
fs.writeFileSync(path.join(noWindowRoot, GEMINI_FLASH_TEMPORAL_CAPABILITY_FILE), JSON.stringify({models: {[GEMINI_FLASH_TEMPORAL_MODEL]: {
  status: "qualified",
  model: GEMINI_FLASH_TEMPORAL_MODEL,
  contract: GEMINI_FLASH_TEMPORAL_CONTRACT,
  reducerVersion: "temporal-frame-verdict-reducer-v1",
  probeSha256: "flash-qualified-probe-sha",
  checkedAt: new Date().toISOString(),
}}}));
activateBuildDelegation({root: noWindowRoot, actor: "agent", userStatement: "The user authorizes this fixture's temporary recovery delegation.", reason: "test-only parsed temporal inadmissibility circuit", episode: noWindowEpisode, expiresAt: new Date(Date.now() + 60_000).toISOString(), capabilities: ["production-recovery"]});
authorizeMediaReviewTransmission({root: noWindowRoot, actor: "agent", userStatement: "The user authorizes this fixture's candidate review transmission.", reason: "test-only parsed temporal review transmission", episodes: [noWindowEpisode], purposes: ["candidate-review"], providers: ["gemini"]});
const noWindowText = JSON.stringify({frames: temporalFrames.map(frame => ({
  frameIndex: frame.frameIndex,
  semantic: true,
  action: false,
  confidence: 0.95,
}))});
let noWindowProviderCalls = 0;
const noWindowResult = await runGeminiFlashTemporalReview({
  root: noWindowRoot,
  episode: noWindowEpisode,
  purpose: "candidate-review",
  frames: temporalFrames,
  llmTask: async () => { noWindowProviderCalls += 1; return {text: noWindowText, authoredBy: {provider: "gemini", model: GEMINI_FLASH_TEMPORAL_MODEL}}; },
});
assert.equal(noWindowProviderCalls, 1, "parsed no-window fixture should make exactly one initial provider call");
assert.equal(noWindowResult.fallback, true, "parsed no-window temporal output must fail closed");
assert.equal(noWindowResult.retryable, false, "parsed no-window temporal output must not earn a replacement retry");
assert.equal(noWindowResult.errorClass, "temporal-contract-circuited", "parsed no-window output must circuit the exact temporal contract");
assert.equal(noWindowResult.ok, false, "parsed no-window temporal output must never be admitted");
assert.equal(providerBackoffSnapshot(noWindowRoot, {
  provider: "gemini",
  model: GEMINI_FLASH_TEMPORAL_MODEL,
  endpoint: GEMINI_FLASH_TEMPORAL_ENDPOINT,
}).modelCooling, true, "parsed no-window output must persist the exact temporal circuit");
let noWindowReplacementCalls = 0;
const noWindowReplacement = await runGeminiFlashTemporalReview({
  root: noWindowRoot,
  episode: noWindowEpisode,
  purpose: "candidate-review",
  frames: temporalFrames,
  llmTask: async () => { noWindowReplacementCalls += 1; return {text: validTemporalText}; },
});
assert.equal(noWindowReplacementCalls, 0, "a parsed no-window circuit must block replacement provider dispatch");
assert.equal(noWindowReplacement.errorClass, "temporal-contract-circuited", "replacement after parsed no-window circuit must be typed");
assert.equal(providerBackoffSnapshot(noWindowRoot, {
  provider: "gemini",
  model: GEMINI_FLASH_TEMPORAL_MODEL,
  endpoint: "s15-image-semantic-contract",
}).modelCooling, false, "parsed temporal inadmissibility must not cool the image endpoint");
fs.rmSync(noWindowRoot, {recursive: true, force: true});

let concurrentCalls = 0;
let releaseConcurrentCalls;
const concurrentGate = new Promise(resolve => { releaseConcurrentCalls = resolve; });
const concurrentTask = async () => {
  const call = concurrentCalls++;
  await concurrentGate;
  return {
    text: call === 0 ? "{ malformed temporal output" : validTemporalText,
    authoredBy: {provider: "gemini", model: GEMINI_FLASH_TEMPORAL_MODEL},
  };
};
const firstInFlight = runGeminiFlashTemporalReview({root, episode: testEpisode, purpose: "candidate-review", frames: temporalFrames, llmTask: concurrentTask});
const secondInFlight = runGeminiFlashTemporalReview({root, episode: testEpisode, purpose: "candidate-review", frames: temporalFrames, llmTask: concurrentTask});
// Both calls must have claimed their leases before either provider result is released.
await new Promise(resolve => setTimeout(resolve, 25));
assert.equal(concurrentCalls, 2, "concurrent temporal workers should be in flight before circuit transition");
releaseConcurrentCalls();
const [firstInFlightResult, secondInFlightResult] = await Promise.all([firstInFlight, secondInFlight]);
assert.equal(firstInFlightResult.fallback, true, "malformed in-flight temporal output must fail closed");
assert.equal(firstInFlightResult.retryable, false, "circuit-triggering malformed output must not earn a replacement retry");
assert.match(String(firstInFlightResult.errorClass), /TEMPORAL_FRAME_VERDICT|temporal-frame-verdict/i);
assert.equal(secondInFlightResult.fallback, true, "a sibling finishing after the circuit must not admit evidence");
assert.equal(secondInFlightResult.errorClass, "temporal-contract-circuited-in-flight", "in-flight sibling must be typed as circuit-rejected");
let postCircuitProviderCalls = 0;
const postCircuitResult = await runGeminiFlashTemporalReview({
  root,
  episode: testEpisode,
  purpose: "candidate-review",
  frames: temporalFrames,
  llmTask: async () => { postCircuitProviderCalls += 1; return {text: validTemporalText}; },
});
assert.equal(postCircuitProviderCalls, 0, "no provider function may run after the temporal circuit is active");
assert.equal(postCircuitResult.errorClass, "temporal-contract-circuited", "new temporal dispatch must return the typed lane circuit");
const imageLaneAfterTemporalCircuit = providerBackoffSnapshot(root, {
  provider: "gemini",
  model: GEMINI_FLASH_TEMPORAL_MODEL,
  endpoint: "s15-image-semantic-contract",
});
assert.equal(imageLaneAfterTemporalCircuit.modelCooling, false, "temporal circuit must not cool an independent image endpoint");
const providerStateAfterConcurrency = JSON.parse(fs.readFileSync(path.join(root, "build", "runtime", "provider_rate_limit_state.json"), "utf8"));
assert.equal(Object.keys(providerStateAfterConcurrency.dispatches || {}).length, 0, "completed/in-flight temporal leases must be released");
recordProviderBackoff(root, {provider: "gemini", model: GEMINI_FLASH_TEMPORAL_MODEL, endpoint: GEMINI_FLASH_TEMPORAL_ENDPOINT, classification: "rate-limited", retryAfterMs: 15 * 60 * 1000, source: "test-temporal-contract-circuit"});
const circuited = geminiFlashTemporalLaneState(root, {episode: testEpisode});
assert.equal(circuited.qualified, false, "inadmissible temporal output must circuit the exact model/contract lane");
assert.equal(circuited.reason, "temporal-contract-circuited", "lane state must expose the typed circuit reason");
assert.ok(circuited.nextEligibleAt, "lane circuit must persist a bounded next eligibility time");
const schema = buildTemporalFrameVerdictSchema({frameCount: 2});
fs.rmSync(root, {recursive: true, force: true});
console.log("gemini flash temporal tests: ok");
