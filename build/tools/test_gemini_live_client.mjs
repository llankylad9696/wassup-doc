#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {GEMINI_LIVE_MODEL, GEMINI_LIVE_CAPABILITY_FILE, GEMINI_LIVE_MEDIA_REVIEW_CONTRACT, GEMINI_LIVE_TEMPORAL_ENDPOINT, geminiLiveLaneState, loadGeminiLiveQualification, runGeminiLiveStructuredReview, runGeminiLiveTemporalReview} from "./lib/gemini_live_client.mjs";
import {GEMINI_LIVE_TEMPORAL_CONTRACT} from "./lib/gemini_live_temporal.mjs";
import {qualifyGeminiLive} from "./qualify_gemini_live.mjs";
import {recordProviderBackoff} from "./lib/provider_rate_limits.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "gemini-live-client-"));
fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
fs.copyFileSync(path.join(process.cwd(), "build", "config", "llm_routing.json"), path.join(root, "build", "config", "llm_routing.json"));
fs.copyFileSync(path.join(process.cwd(), "build", "config", "provider_rate_limits.json"), path.join(root, "build", "config", "provider_rate_limits.json"));
fs.mkdirSync(path.join(root, path.dirname(GEMINI_LIVE_CAPABILITY_FILE)), {recursive: true});
fs.writeFileSync(path.join(root, GEMINI_LIVE_CAPABILITY_FILE), JSON.stringify({
  schemaVersion: 1,
  models: {
    [GEMINI_LIVE_MODEL]: {
      model: GEMINI_LIVE_MODEL,
      status: "qualified",
      contract: GEMINI_LIVE_TEMPORAL_CONTRACT,
      checkedAt: new Date().toISOString(),
    },
  },
}));
assert.equal(loadGeminiLiveQualification(root).model, GEMINI_LIVE_MODEL);
const lane = geminiLiveLaneState(root, {episode: "fixture-episode"});
assert.equal(lane.qualified, false, "qualification alone must not open the network lane without scoped authority");
assert.equal(lane.reason, "transmission-authorization-required");
const deferred = await runGeminiLiveTemporalReview({root, episode: "fixture-episode", frames: []});
assert.equal(deferred.fallback, true);
assert.equal(deferred.contract, GEMINI_LIVE_TEMPORAL_CONTRACT);
fs.rmSync(root, {recursive: true, force: true});

const qualificationRoot = fs.mkdtempSync(path.join(os.tmpdir(), "gemini-live-qualification-"));
try {
  const delegationDir = path.join(qualificationRoot, "build", "runtime");
  fs.mkdirSync(path.join(qualificationRoot, "build", "config"), {recursive: true});
  fs.copyFileSync(path.join(process.cwd(), "build", "config", "llm_routing.json"), path.join(qualificationRoot, "build", "config", "llm_routing.json"));
  fs.copyFileSync(path.join(process.cwd(), "build", "config", "provider_rate_limits.json"), path.join(qualificationRoot, "build", "config", "provider_rate_limits.json"));
  fs.mkdirSync(path.join(qualificationRoot, "node_modules", "@google", "genai"), {recursive: true});
  fs.writeFileSync(path.join(qualificationRoot, "node_modules", "@google", "genai", "package.json"), JSON.stringify({version: "test-sdk"}));
  fs.mkdirSync(delegationDir, {recursive: true});
  fs.writeFileSync(path.join(delegationDir, "build_delegation.json"), JSON.stringify({
    schemaVersion: 1,
    delegationId: "test-delegation",
    authorizedBy: "user",
    authority: "delegated-by-user",
    userStatement: "The user authorizes this Gemini live-client fixture transmission.",
    userStatementSha256: crypto.createHash("sha256").update("The user authorizes this Gemini live-client fixture transmission.").digest("hex"),
    status: "active",
    approvals: [],
    mediaReviewTransmission: {
      enabled: true,
      delegationId: "test-delegation",
      authority: "delegated-by-user",
      userStatement: "The user authorizes this Gemini live-client fixture transmission.",
      userStatementSha256: crypto.createHash("sha256").update("The user authorizes this Gemini live-client fixture transmission.").digest("hex"),
      episodeScope: ["FIXTURE-EPISODE"],
      allowedPurposes: ["candidate-review"],
      allowedProviders: ["gemini"],
      authorizedAt: new Date().toISOString(),
    },
  }));
  const testFrames = [{frameIndex: 0, timestampSec: 0, frameHash: "a".repeat(64), mimeType: "image/jpeg", base64: "aGVsbG8="}];
  const fixture = path.join(process.cwd(), "assets", "fixtures", "corpus", "a-glass-filling-with.mp4");
  const realtimeSequence = [];
  const probe = await qualifyGeminiLive({
    root: qualificationRoot,
    episode: "fixture-episode",
    videoPath: fixture,
    aiFactory: async () => ({
      live: {
        connect: async ({callbacks, config}) => {
          callbacks.onmessage({setupComplete: {}});
          assert.equal(config.toolConfig.functionCallingConfig.mode, "ANY");
          return {
          sendRealtimeInput: (input) => {
            realtimeSequence.push(input);
            if (input.video && realtimeSequence.filter(entry => entry.video).length === 1) callbacks.onmessage({toolCall: {functionCalls: [{id: "probe", name: "submitTemporalObservation", args: {
            semanticMatch: true, actionPresent: true, positiveFrameIndices: [0, 1, 2], confidence: 0.95, rejectReason: null,
          }}]}});
          },
          sendToolResponse: () => {},
          close: () => {},
          };
        },
      },
    }),
    sleep: async () => {},
  });
  assert.equal(probe.ok, true, probe.error || "mock qualification probe failed");
  assert.equal(loadGeminiLiveQualification(qualificationRoot).model, GEMINI_LIVE_MODEL);
  assert.equal(loadGeminiLiveQualification(qualificationRoot).sdkVersion, "test-sdk");
  assert.equal(realtimeSequence.find(input => input.text)?.text.includes("Synthetic qualification fixture"), true);
  assert.equal(realtimeSequence.filter(input => input.video?.mimeType === "image/jpeg").length, probe.capability.models[GEMINI_LIVE_MODEL].probe.frameCount);

  const structuredSchema = {type: "object", required: ["ok", "score"], additionalProperties: false, properties: {ok: {type: "boolean"}, score: {type: "number", minimum: 0, maximum: 10}}};
  const structured = await runGeminiLiveStructuredReview({
    root: qualificationRoot,
    episode: "fixture-episode",
    frames: testFrames,
    userText: "Return the fixture verdict.",
    systemText: "Offline structured review test.",
    responseJsonSchema: structuredSchema,
    routeProvenance: {requestedCapability: "image-semantic", candidateId: "candidate:structured-fixture", artifactHash: "c".repeat(64)},
    aiFactory: async () => ({live: {connect: async ({callbacks, config}) => {
      assert.equal(config.toolConfig.functionCallingConfig.allowedFunctionNames[0], "submitMediaReview");
      callbacks.onmessage({setupComplete: {}});
      return {
        sendRealtimeInput: input => { if (input.text) callbacks.onmessage({toolCall: {functionCalls: [{id: "structured", name: "submitMediaReview", args: {ok: true, score: 8}}]}}); },
        sendToolResponse: () => {}, close: () => {},
      };
    }}}),
    sleep: async () => {},
  });
  assert.equal(JSON.parse(structured.text).score, 8);
  assert.equal(structured.authoredBy.actualResolvedModel, GEMINI_LIVE_MODEL);
  assert.equal(structured.authoredBy.adapterContractVersion, GEMINI_LIVE_MEDIA_REVIEW_CONTRACT);
  const fallbackModel = "gemini-3.1-flash-live-preview";
  const fallbackProbe = await qualifyGeminiLive({
    root: qualificationRoot,
    episode: "fixture-episode",
    videoPath: fixture,
    model: fallbackModel,
    now: new Date("2026-09-29T00:00:00Z"),
    aiFactory: async () => ({live: {connect: async ({callbacks}) => {
      callbacks.onmessage({setupComplete: {}});
      return {
        sendRealtimeInput: input => { if (input.video) callbacks.onmessage({toolCall: {functionCalls: [{id: "fallback-probe", name: "submitTemporalObservation", args: {semanticMatch: true, actionPresent: true, positiveFrameIndices: [0, 1, 2], confidence: 0.95, rejectReason: null}}]}}); },
        sendToolResponse: () => {}, close: () => {},
      };
    }}}),
    sleep: async () => {},
  });
  assert.equal(fallbackProbe.ok, true, fallbackProbe.error || "fallback model fixture qualification failed");
  assert.equal(loadGeminiLiveQualification(qualificationRoot, GEMINI_LIVE_MODEL).model, GEMINI_LIVE_MODEL, "renewing one model must preserve other per-model qualification records");
  assert.equal(loadGeminiLiveQualification(qualificationRoot, fallbackModel).model, fallbackModel);
  const capabilityDoc = JSON.parse(fs.readFileSync(path.join(qualificationRoot, GEMINI_LIVE_CAPABILITY_FILE), "utf8"));
  capabilityDoc.models[GEMINI_LIVE_MODEL].checkedAt = "2026-08-01T00:00:00.000Z";
  fs.writeFileSync(path.join(qualificationRoot, GEMINI_LIVE_CAPABILITY_FILE), JSON.stringify(capabilityDoc));
  assert.equal(geminiLiveLaneState(qualificationRoot, {episode: "fixture-episode"}).model, fallbackModel, "the dispatcher should choose a fresh qualified configured fallback model");
  capabilityDoc.models[GEMINI_LIVE_MODEL].checkedAt = new Date().toISOString();
  fs.writeFileSync(path.join(qualificationRoot, GEMINI_LIVE_CAPABILITY_FILE), JSON.stringify(capabilityDoc));
  let sealedStructuredCalls = 0;
  const sealedStructured = await runGeminiLiveStructuredReview({root: qualificationRoot, episode: "fixture-episode", frames: testFrames, userText: "sealed", responseJsonSchema: structuredSchema, routeProvenance: {dispatchSeal: {episode: "fixture-episode"}}, aiFactory: async () => { sealedStructuredCalls += 1; }});
  assert.equal(sealedStructured.errorClass, "resolved-provider-mismatch");
  assert.equal(sealedStructuredCalls, 0, "Live scorecard overflow must not substitute into a sealed S15 route");

  // A successful direct Live observation must carry the same route/evidence identity shape as an
  // OmniRoute result. Qualification probes use fixture authority and intentionally have no real
  // key bucket; an exact S15 dispatch with that omission is rejected before media egress.
  const provenanceFrames = [0, 1, 2].map((frameIndex) => ({frameIndex, timestampSec: frameIndex * 0.5, frameHash: String(frameIndex + 1).repeat(64), mimeType: "image/jpeg", base64: "aGVsbG8="}));
  const provenanceResult = await runGeminiLiveTemporalReview({
    root: qualificationRoot,
    episode: "fixture-episode",
    frames: provenanceFrames,
    qualificationProbe: true,
    routeProvenance: {
      requestedCapability: "temporal-video-review",
      routeId: "direct-qualified-gemini-live-adapter",
      requestedProvider: "gemini",
      requestedModel: GEMINI_LIVE_MODEL,
      adapterContractVersion: GEMINI_LIVE_TEMPORAL_CONTRACT,
      qualificationFingerprint: "fixture-qualification-fingerprint",
      candidateId: "candidate:fixture-live",
      artifactHash: "f".repeat(64),
    },
    aiFactory: async () => ({
      live: {
        connect: async ({callbacks}) => {
          callbacks.onmessage({setupComplete: {}});
          return {
            sendRealtimeInput: (input) => { if (input.video) callbacks.onmessage({toolCall: {functionCalls: [{id: "provenance", name: "submitTemporalObservation", args: {semanticMatch: true, actionPresent: true, positiveFrameIndices: [0, 1, 2], confidence: 0.95, rejectReason: null}}]}}); },
            sendToolResponse: () => {},
            close: () => {},
          };
        },
      },
    }),
  });
  assert.equal(provenanceResult.ok, true, "fixture Live result should reduce successfully");
  assert.deepEqual(provenanceResult.authoredBy, {
    schemaVersion: 1,
    requestedCapability: "temporal-video-review",
    routeId: "direct-qualified-gemini-live-adapter",
    requestedProvider: "gemini",
    requestedModel: GEMINI_LIVE_MODEL,
    actualResolvedProvider: "gemini",
    actualResolvedModel: GEMINI_LIVE_MODEL,
    providerProjectKeyBucket: null,
    actualProviderProjectKeyBucket: null,
    adapterContractVersion: GEMINI_LIVE_TEMPORAL_CONTRACT,
    qualificationFingerprint: "fixture-qualification-fingerprint",
    actualQualificationFingerprint: "fixture-qualification-fingerprint",
    qualificationProbeSha256: loadGeminiLiveQualification(qualificationRoot).probeSha256,
    candidateId: "candidate:fixture-live",
    artifactHash: "f".repeat(64),
    directBypassReason: null,
    transmissionAuthority: provenanceResult.transmissionAuthority,
  });
  assert.equal(provenanceResult.routeProvenance.actualResolvedProvider, "gemini");
  assert.equal(provenanceResult.routeProvenance.actualResolvedModel, GEMINI_LIVE_MODEL);

  // The provider boundary must not recover sealed edge identity from nested review units. Both
  // missing top-level fields fail before SDK construction/provider invocation, even when the
  // nested unit is complete. payloadArtifactHash remains an independent transport identity.
  const nestedTemporalUnit = {
    allocationId: "allocation:live-provenance-guard",
    candidateId: "candidate:fixture-live",
    artifactHash: "f".repeat(64),
    reviewContract: "s15-temporal-fallback-v1",
    capability: "temporal-video-review",
  };
  let provenanceGuardCalls = 0;
  const provenanceGuardRoute = {
    requestedCapability: "temporal-video-review",
    routeId: "direct-qualified-gemini-live-adapter",
    requestedProvider: "gemini",
    requestedModel: GEMINI_LIVE_MODEL,
    adapterContractVersion: GEMINI_LIVE_TEMPORAL_CONTRACT,
    qualificationFingerprint: "fixture-qualification-fingerprint",
    candidateId: "candidate:fixture-live",
    artifactHash: "f".repeat(64),
    payloadArtifactHash: "p".repeat(64),
    reviewUnits: [nestedTemporalUnit],
  };
  const missingCandidate = await runGeminiLiveTemporalReview({
    root: qualificationRoot,
    episode: "fixture-episode",
    frames: provenanceFrames,
    qualificationProbe: true,
    routeProvenance: {...provenanceGuardRoute, candidateId: undefined},
    aiFactory: async () => { provenanceGuardCalls += 1; throw new Error("provider must not be called without top-level candidate identity"); },
  });
  assert.equal(missingCandidate.errorClass, "resolved-provider-mismatch");
  assert.equal(provenanceGuardCalls, 0, "missing top-level candidate identity must fail before Live SDK/provider invocation");
  const missingArtifact = await runGeminiLiveTemporalReview({
    root: qualificationRoot,
    episode: "fixture-episode",
    frames: provenanceFrames,
    qualificationProbe: true,
    routeProvenance: {...provenanceGuardRoute, artifactHash: "not-a-sha256"},
    aiFactory: async () => { provenanceGuardCalls += 1; throw new Error("provider must not be called without top-level sealed artifact hash"); },
  });
  assert.equal(missingArtifact.errorClass, "resolved-provider-mismatch");
  assert.equal(provenanceGuardCalls, 0, "invalid top-level sealed artifact hash must fail before Live SDK/provider invocation");
  const validCompleteRoute = await runGeminiLiveTemporalReview({
    root: qualificationRoot,
    episode: "fixture-episode",
    frames: provenanceFrames,
    qualificationProbe: true,
    routeProvenance: provenanceGuardRoute,
    aiFactory: async () => ({
      live: {
        connect: async ({callbacks}) => {
          callbacks.onmessage({setupComplete: {}});
          return {
            sendRealtimeInput: (input) => { if (input.video) callbacks.onmessage({toolCall: {functionCalls: [{id: "complete-route", name: "submitTemporalObservation", args: {semanticMatch: true, actionPresent: true, positiveFrameIndices: [0, 1, 2], confidence: 0.95, rejectReason: null}}]}}); },
            sendToolResponse: () => {},
            close: () => {},
          };
        },
      },
    }),
  });
  assert.equal(validCompleteRoute.ok, true, "complete top-level and nested temporal edge identity remains admissible");

  // The real SDK resolves connect() only after the setupComplete callback.  A setup marker can
  // therefore win the first boundary race even though the actual Live Session is returned one
  // tick later.  The adapter must await that session rather than treating the marker as one.
  let delayedSessionVideoFrames = 0;
  const delayedSetupResult = await runGeminiLiveTemporalReview({
    root: qualificationRoot,
    episode: "fixture-episode",
    frames: provenanceFrames,
    qualificationProbe: true,
    aiFactory: async () => ({
      live: {
        connect: async ({callbacks}) => {
          callbacks.onmessage({setupComplete: {}});
          await new Promise((resolve) => setTimeout(resolve, 10));
          return {
            sendRealtimeInput: (input) => {
              if (!input.video) return;
              delayedSessionVideoFrames += 1;
              if (delayedSessionVideoFrames === provenanceFrames.length) callbacks.onmessage({toolCall: {functionCalls: [{id: "delayed-setup", name: "submitTemporalObservation", args: {semanticMatch: true, actionPresent: true, positiveFrameIndices: [0, 1, 2], confidence: 0.95, rejectReason: null}}]}});
            },
            sendToolResponse: () => {},
            close: () => {},
          };
        },
      },
    }),
    sleep: async () => {},
  });
  assert.equal(delayedSetupResult.ok, true, delayedSetupResult.error || "delayed setup Live session should remain usable");
  assert.equal(delayedSessionVideoFrames, provenanceFrames.length);

  const mismatch = await runGeminiLiveTemporalReview({
    root: qualificationRoot,
    episode: "fixture-episode",
    frames: provenanceFrames,
    qualificationProbe: true,
    routeProvenance: {requestedProvider: "gemini", requestedModel: "gemini-3.5-flash-lite"},
    aiFactory: async () => { throw new Error("provider must not be called after route mismatch"); },
  });
  assert.equal(mismatch.errorClass, "resolved-provider-mismatch", "Live must fail closed on a mismatched requested model");

  // A caller may preserve the candidate/hash but relabel the sealed temporal unit as an image
  // request. The direct Live adapter must reject that capability mutation before aiFactory/session
  // creation, independently of llm_client.
  const exactSummaryPath = path.join(qualificationRoot, "build", "runtime", "maintenance", "s15_exact_dispatch_summary.json");
  const exactUnit = {
    allocationId: "allocation:live-fixture",
    candidateId: "candidate:fixture-live",
    artifactHash: "f".repeat(64),
    reviewContract: "s15-temporal-fallback-v1",
    capability: "temporal-video-review",
    modality: "video",
    allocationIds: ["allocation:live-fixture"],
    evidenceSources: [],
    evidenceValidation: {admissible: false, role: null, errors: []},
  };
  const exactSeal = {episode: "fixture-episode", stage: "S15", batchHash: "b".repeat(64), recoveryId: "S15R-live-fixture", frontierDigest: "d".repeat(64), dispatchSummaryPath: "build/runtime/maintenance/s15_exact_dispatch_summary.json"};
  fs.writeFileSync(exactSummaryPath, JSON.stringify({schemaVersion: 1, status: "read-only-plan", episode: exactSeal.episode, stage: exactSeal.stage, batchHash: exactSeal.batchHash, recoveryId: exactSeal.recoveryId, frontierDigest: exactSeal.frontierDigest, units: [exactUnit]}));
  let capabilityMutationCalls = 0;
  const capabilityMutation = await runGeminiLiveTemporalReview({
    root: qualificationRoot,
    episode: "fixture-episode",
    frames: provenanceFrames,
    qualificationProbe: true,
    routeProvenance: {
      requestedCapability: "image-semantic",
      routeId: "direct-qualified-gemini-adapter",
      requestedProvider: "gemini",
      requestedModel: GEMINI_LIVE_MODEL,
      adapterContractVersion: GEMINI_LIVE_TEMPORAL_CONTRACT,
      qualificationFingerprint: "fixture-qualification-fingerprint",
      candidateId: exactUnit.candidateId,
      artifactHash: exactUnit.artifactHash,
      dispatchSeal: exactSeal,
      reviewUnits: [exactUnit],
    },
    aiFactory: async () => { capabilityMutationCalls += 1; throw new Error("provider must not be called for a capability mutation"); },
  });
  assert.equal(capabilityMutation.errorClass, "resolved-provider-mismatch", "Live must reject a temporal-to-image capability mutation");
  assert.equal(capabilityMutationCalls, 0, "capability mutation must fail before Live session creation");

  recordProviderBackoff(qualificationRoot, {
    provider: "gemini",
    model: GEMINI_LIVE_MODEL,
    endpoint: GEMINI_LIVE_TEMPORAL_ENDPOINT,
    classification: "rate-limited",
    retryAfterMs: 15 * 60 * 1000,
    source: "test-temporal-contract-circuit",
  });
  const contractCircuit = geminiLiveLaneState(qualificationRoot, {episode: "fixture-episode", model: GEMINI_LIVE_MODEL});
  assert.equal(contractCircuit.qualified, false, "inadmissible Live temporal output must circuit the exact model/contract lane");
  assert.equal(contractCircuit.reason, "temporal-contract-circuited");
  assert.ok(contractCircuit.nextEligibleAt);

  const serverError = await runGeminiLiveTemporalReview({
    root: qualificationRoot,
    episode: "fixture-episode",
    frames: testFrames,
    qualificationProbe: true,
    aiFactory: async () => ({
      live: {
        connect: async ({callbacks}) => {
          callbacks.onmessage({setupComplete: {}});
          return {
          sendRealtimeInput: (input) => { if (input.video) callbacks.onmessage({error: {message: "permission denied"}}); },
          sendToolResponse: () => {},
          close: () => {},
          };
        },
      },
    }),
  });
  assert.equal(serverError.errorClass, "provider-error");
  assert.match(serverError.error, /Gemini Live server error: permission denied/);

  const closeError = await runGeminiLiveTemporalReview({
    root: qualificationRoot,
    episode: "fixture-episode",
    frames: testFrames,
    qualificationProbe: true,
    aiFactory: async () => ({
      live: {
        connect: async ({callbacks}) => {
          callbacks.onmessage({setupComplete: {}});
          return {
          sendRealtimeInput: (input) => { if (input.video) callbacks.onclose({code: 1008, reason: "policy violation"}); },
          sendToolResponse: () => {},
          close: () => {},
          };
        },
      },
    }),
  });
  assert.equal(closeError.errorClass, "provider-error");
  assert.match(closeError.error, /code=1008 reason=policy violation/);

  const preSetupInputs = [];
  const setupTimeout = await runGeminiLiveTemporalReview({
    root: qualificationRoot,
    episode: "fixture-episode",
    frames: testFrames,
    timeoutMs: 20,
    qualificationProbe: true,
    aiFactory: async () => ({
      live: {
        connect: async () => ({
          sendRealtimeInput: (input) => preSetupInputs.push(input),
          sendToolResponse: () => {},
          close: () => {},
        }),
      },
    }),
  });
  assert.equal(setupTimeout.errorClass, "provider-error");
  assert.match(setupTimeout.error, /setup did not complete before timeout/);
  assert.deepEqual(preSetupInputs, []);

  const quotaClose = await runGeminiLiveTemporalReview({
    root: qualificationRoot,
    episode: "fixture-episode",
    frames: testFrames,
    qualificationProbe: true,
    aiFactory: async () => ({
      live: {
        connect: async ({callbacks}) => {
          callbacks.onmessage({setupComplete: {}});
          return {
            sendRealtimeInput: (input) => { if (input.video) callbacks.onclose({code: 1011, reason: "You exceeded your current quota, please check your plan and billing details."}); },
            sendToolResponse: () => {},
            close: () => {},
          };
        },
      },
    }),
    sleep: async () => {},
  });
  assert.equal(quotaClose.errorClass, "quota-window-exhausted");
  assert.equal(quotaClose.provider, "gemini");
  assert.equal(quotaClose.retryable, true);
  assert.equal(typeof quotaClose.nextEligibleAt, "string");

  const connectQuota = await runGeminiLiveTemporalReview({
    root: qualificationRoot,
    episode: "fixture-episode",
    frames: testFrames,
    qualificationProbe: true,
    aiFactory: async () => {
      const error = new Error("You exceeded your current quota, please check your plan and billing details.");
      error.code = 1011;
      throw error;
    },
    sleep: async () => {},
  });
  assert.equal(connectQuota.fallback, true, "a quota rejection during Live setup must remain a typed fallback");
  assert.equal(connectQuota.errorClass, "quota-window-exhausted");
  assert.equal(connectQuota.status, 1011);
  assert.equal(connectQuota.retryable, true);
  assert.equal(typeof connectQuota.nextEligibleAt, "string");
  const liveCooldown = JSON.parse(fs.readFileSync(path.join(qualificationRoot, "build", "runtime", "provider_rate_limit_state.json"), "utf8"));
  assert(Object.values(liveCooldown.observations || {}).some(row => row.provider === "gemini" && row.model === GEMINI_LIVE_MODEL && row.classification === "quota-window-exhausted" && row.status === 1011), "Live quota setup failures must persist a typed model cooldown");

  const preSetupQuotaClose = await runGeminiLiveTemporalReview({
    root: qualificationRoot,
    episode: "fixture-episode",
    frames: testFrames,
    timeoutMs: 200,
    qualificationProbe: true,
    aiFactory: async () => ({
      live: {
        connect: async ({callbacks}) => {
          queueMicrotask(() => callbacks.onclose({code: 1011, reason: "You exceeded your current quota"}));
          return new Promise(() => {});
        },
      },
    }),
    sleep: async () => {},
  });
  assert.equal(preSetupQuotaClose.fallback, true, "a pre-setup Live quota close must not escape while SDK connect is pending");
  assert.equal(preSetupQuotaClose.errorClass, "quota-window-exhausted");
  assert.equal(preSetupQuotaClose.status, 1011);
} finally {
  fs.rmSync(qualificationRoot, {recursive: true, force: true});
}
console.log("gemini live client tests: ok");
