#!/usr/bin/env node
import assert from "node:assert/strict";
import {resolveDispatchRoute, resolvedProviderMismatch, temporalRouteAllowsLive} from "./lib/llm_client.mjs";

const routing = {multimodalModels: ["gemini-3.5-flash-lite", "gemma-4-31b-it"]};
const spec = {provider: "gemini", model: "gemini-3.5-flash-lite", adapterContractVersion: "s15-image-semantic-v1"};

const exact = resolveDispatchRoute({
  taskName: "media-review",
  spec,
  routing,
  input: {
    media: [{mimeType: "image/jpeg", base64: "aW1hZ2U="}],
    routeProvenance: {
      requestedCapability: "image-semantic",
      routeId: "direct-qualified-gemini-adapter",
      requestedProvider: "gemini",
      requestedModel: "gemini-3.5-flash-lite",
      omniRoute: {endpoint: "http://localhost:20128/v1", combo: "gemini/gemma-4-31b-it"},
      adapterContractVersion: "s15-image-semantic-v1",
      qualificationFingerprint: "qualification-fixture-sha256",
      fallbackReason: "live-transport-defer",
      candidateId: "fixture:candidate",
      artifactHash: "a".repeat(64),
      directBypassReason: "OmniRoute exact S15 identity is not qualified",
    },
  },
});
assert.equal(exact.ok, true);
assert.equal(exact.explicit, true);
assert.equal(exact.route.requestedModel, "gemini-3.5-flash-lite");
assert.equal(exact.route.omniRoute.combo, "gemini/gemma-4-31b-it");
assert.equal(exact.route.qualificationFingerprint, "qualification-fixture-sha256");
assert.equal(exact.route.fallbackReason, "live-transport-defer");
assert.equal(exact.route.artifactHash, "a".repeat(64));

const providerMismatch = resolveDispatchRoute({
  taskName: "media-review",
  spec,
  routing,
  input: {media: [{mimeType: "image/jpeg", base64: "aW1hZ2U="}], routeProvenance: {requestedProvider: "omniroute", requestedModel: "gemini/gemma-4-31b-it"}},
});
assert.equal(providerMismatch.ok, false);
assert.equal(providerMismatch.errorClass, "resolved-provider-mismatch");

const modelMismatch = resolveDispatchRoute({
  taskName: "media-review",
  spec,
  routing,
  input: {media: [{mimeType: "image/jpeg", base64: "aW1hZ2U="}], routeProvenance: {requestedProvider: "gemini", requestedModel: "gemini/opaque-auto"}},
});
assert.equal(modelMismatch.ok, false);
assert.equal(modelMismatch.errorClass, "resolved-provider-mismatch");

const typed = resolvedProviderMismatch({expected: exact.route, actual: {provider: "gemini", model: "gemma-4-31b-it", providerProjectKeyBucket: "bucket:fixture"}});
assert.equal(typed.errorClass, "resolved-provider-mismatch");
assert.equal(typed.routeProvenance.actualResolvedModel, "gemma-4-31b-it");
assert.equal(typed.routeProvenance.providerProjectKeyBucket, "bucket:fixture");

assert.equal(temporalRouteAllowsLive({requestedProvider: "gemini", requestedModel: "gemini-3.5-flash-lite"}), false, "a direct Flash-Lite temporal plan must not dispatch the unqualified Live websocket");
assert.equal(temporalRouteAllowsLive({requestedProvider: "omniroute", requestedModel: "gemini/gemini-3.1-flash-live-preview"}), false, "an OmniRoute Live plan requires a faithful native adapter before dispatch");
assert.equal(temporalRouteAllowsLive({requestedProvider: "gemini", requestedModel: "gemini-3.1-flash-live-preview"}), true);

console.log("test_s15_route_provenance: PASS (exact provider/model binding, route metadata, and typed mismatch)");
