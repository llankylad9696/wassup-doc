#!/usr/bin/env node
import assert from "node:assert/strict";
import {resolveDispatchRoute, resolvedProviderMismatch, temporalRouteAllowsLive, validateSealedReviewCapability, temporalAuthoritativeProvenanceValid, TEMPORAL_SCORECARD_COMPANION_ROLE} from "./lib/llm_client.mjs";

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

const temporalUnit = {
  allocationId: "fixture:allocation",
  candidateId: "fixture:temporal",
  artifactHash: "b".repeat(64),
  capability: "temporal-video-review",
  reviewContract: "s15-temporal-fallback-v1",
};
const temporalRoute = {
  requestedCapability: "temporal-video-review",
  routeId: "direct-qualified-gemini-live-adapter",
  requestedProvider: "gemini",
  requestedModel: "gemini-3.1-flash-live-preview",
  adapterContractVersion: "gemini-live-temporal-review-v1",
  qualificationFingerprint: "live-qualification-fixture",
  candidateId: temporalUnit.candidateId,
  artifactHash: temporalUnit.artifactHash,
  reviewUnits: [temporalUnit],
};
assert.equal(validateSealedReviewCapability({route: temporalRoute}).ok, true, "native Live identity is valid for a sealed temporal unit");
assert.equal(validateSealedReviewCapability({route: {
  ...temporalRoute,
  candidateId: undefined,
  reviewUnits: [temporalUnit],
}}).ok, false, "authoritative temporal route cannot inherit its candidate identity from nested review units");
assert.equal(validateSealedReviewCapability({route: {
  ...temporalRoute,
  artifactHash: "not-a-sha256",
  reviewUnits: [temporalUnit],
}}).ok, false, "authoritative temporal route requires a valid top-level sealed artifact hash");
assert.equal(validateSealedReviewCapability({route: {
  ...temporalRoute,
  requestedCapability: "image-semantic",
  routeId: "direct-qualified-gemini-adapter",
  requestedModel: "gemini-3.5-flash-lite",
  adapterContractVersion: "s15-image-semantic-v1",
}}).ok, false, "an ordinary image route must not carry a sealed temporal unit");

const temporalParent = {
  ...temporalRoute,
  actualResolvedProvider: "gemini",
  actualResolvedModel: "gemini-3.1-flash-live-preview",
  providerProjectKeyBucket: "bucket:temporal-fixture",
};
assert.equal(temporalAuthoritativeProvenanceValid(temporalParent, {
  candidateId: temporalUnit.candidateId,
  artifactHash: temporalUnit.artifactHash,
  requireActual: true,
  requireEvidenceIdentity: true,
}).ok, true, "temporal parent provenance carries the complete authoritative identity");
// Temporal cache admission is bound to the sealed exact-edge artifact, not the native transport
// payload.  These intentionally differ: a cache row authored for the sealed strip remains valid
// even when the Live adapter sent a distinct ordered-frame payload, while either payload-bound or
// foreign-edge provenance must fail closed.
const sealedTemporalArtifactHash = temporalUnit.artifactHash;
const temporalTransportPayloadHash = "c".repeat(64);
assert.notEqual(sealedTemporalArtifactHash, temporalTransportPayloadHash);
assert.equal(temporalAuthoritativeProvenanceValid({
  ...temporalParent,
  artifactHash: sealedTemporalArtifactHash,
}, {
  candidateId: temporalUnit.candidateId,
  artifactHash: sealedTemporalArtifactHash,
  requireActual: true,
  requireEvidenceIdentity: true,
}).ok, true, "valid temporal cache provenance binds to the sealed artifact when payload bytes differ");
assert.equal(temporalAuthoritativeProvenanceValid({
  ...temporalParent,
  artifactHash: temporalTransportPayloadHash,
}, {
  candidateId: temporalUnit.candidateId,
  artifactHash: sealedTemporalArtifactHash,
  requireActual: true,
  requireEvidenceIdentity: true,
}).ok, false, "payload-bound temporal cache provenance cannot suppress a sealed exact-edge review");
assert.equal(temporalAuthoritativeProvenanceValid({
  ...temporalParent,
  artifactHash: "d".repeat(64),
}, {
  candidateId: temporalUnit.candidateId,
  artifactHash: sealedTemporalArtifactHash,
  requireActual: true,
  requireEvidenceIdentity: true,
}).ok, false, "foreign sealed temporal cache provenance fails closed");
const companionRoute = {
  requestedCapability: "image-semantic",
  inferenceRole: TEMPORAL_SCORECARD_COMPANION_ROLE,
  routeId: "direct-qualified-gemini-adapter",
  requestedProvider: "gemini",
  requestedModel: "gemini-3.5-flash-lite",
  adapterContractVersion: "s15-image-semantic-v1",
  candidateId: temporalUnit.candidateId,
  artifactHash: temporalUnit.artifactHash,
  parentTemporalProvenance: temporalParent,
  reviewUnits: [temporalUnit],
};
assert.equal(validateSealedReviewCapability({route: companionRoute}).ok, true, "typed image scorecard companion is allowed only with a bound temporal parent");
assert.equal(validateSealedReviewCapability({route: {...companionRoute, candidateId: undefined}}).ok, false, "temporal scorecard companion cannot inherit its candidate identity from its parent");
assert.equal(validateSealedReviewCapability({route: {...companionRoute, artifactHash: "not-a-sha256"}}).ok, false, "temporal scorecard companion requires a valid top-level sealed artifact hash");
assert.equal(validateSealedReviewCapability({route: {...companionRoute, payloadArtifactHash: "p".repeat(64)}}).ok, true, "a temporal companion may bind a native payload hash separately from the sealed review artifact hash");
assert.equal(validateSealedReviewCapability({route: {...companionRoute, parentTemporalProvenance: null}}).ok, false, "companion without temporal parent provenance fails closed");
assert.equal(validateSealedReviewCapability({route: {...companionRoute, parentTemporalProvenance: {...temporalParent, actualResolvedModel: "gemini-3.5-flash-lite"}}}).ok, false, "companion with a resolved model mismatch fails closed");

const providerTemporalMismatch = resolveDispatchRoute({
  taskName: "media-review",
  spec,
  routing,
  input: {
    media: [{mimeType: "image/jpeg", base64: "aW1hZ2U="}],
    routeProvenance: {
      requestedCapability: "image-semantic",
      requestedProvider: "gemini",
      requestedModel: "gemini-3.5-flash-lite",
      adapterContractVersion: "s15-image-semantic-v1",
      candidateId: temporalUnit.candidateId,
      artifactHash: temporalUnit.artifactHash,
      reviewUnits: [temporalUnit],
    },
  },
});
assert.equal(providerTemporalMismatch.ok, false);
assert.equal(providerTemporalMismatch.errorClass, "resolved-provider-mismatch");

const providerCompanion = resolveDispatchRoute({
  taskName: "media-review",
  spec,
  routing,
  input: {media: [{mimeType: "image/jpeg", base64: "aW1hZ2U="}], routeProvenance: companionRoute},
});
assert.equal(providerCompanion.ok, true, "the explicit companion role passes the provider-bound capability guard");

console.log("test_s15_route_provenance: PASS (exact provider/model binding, route metadata, and typed mismatch)");
