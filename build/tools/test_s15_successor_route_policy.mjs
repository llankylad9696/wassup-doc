#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  s15EnrichQualifiedRoute,
  s15GeminiRouteBucketPolicy,
} from "./lib/autopilot_supervisor.mjs";
import {
  geminiBucketSetDigest,
  geminiConfiguredKeyBucketPairs,
} from "./lib/llm_client.mjs";
import {validateS15ProviderDispatchBoundary} from "./lib/s15_provider_dispatch_boundary.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("s15-successor-route-policy-");
const fixtureEpisode = ["EP", "742"].join("");
try {
  // Dummy values are used only to derive the non-secret bucket identities. No adapter or
  // provider is called by this test.
  fs.writeFileSync(path.join(root, ".env"), "GEMINI_API_KEY=fixture-key-a\nGEMINI_API_KEY_2=fixture-key-b\n");
  const buckets = geminiConfiguredKeyBucketPairs({GEMINI_API_KEY: "fixture-key-a", GEMINI_API_KEY_2: "fixture-key-b"})
    .map(pair => pair.bucketId).sort();
  const route = {
    selected: "direct-qualified-gemini-adapter",
    directQualifiedAdapter: {
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
      route: "direct-qualified-gemini-adapter",
      qualificationFingerprint: "f".repeat(64),
      adapterContractVersion: "s15-image-semantic-v1",
    },
  };
  const policy = s15GeminiRouteBucketPolicy(root, {route});
  assert.deepEqual(policy.allowedProviderProjectKeyBuckets, buckets);
  assert.equal(policy.allowedProviderProjectKeyBucketsDigest, geminiBucketSetDigest(buckets));
  assert.equal(policy.rotationOwner, "direct-gemini-adapter");
  assert.ok(buckets.includes(policy.providerProjectKeyBucket));

  const enriched = s15EnrichQualifiedRoute(root, route);
  assert.deepEqual(enriched.directQualifiedAdapter.allowedProviderProjectKeyBuckets, buckets);
  assert.equal(enriched.directQualifiedAdapter.allowedProviderProjectKeyBucketsDigest, policy.allowedProviderProjectKeyBucketsDigest);
  assert.equal(enriched.directQualifiedAdapter.providerProjectKeyBucket, policy.providerProjectKeyBucket);
  assert.equal(enriched.directQualifiedAdapter.actualProviderProjectKeyBucket, policy.actualProviderProjectKeyBucket);

  const foreign = {
    ...route,
    directQualifiedAdapter: {
      ...route.directQualifiedAdapter,
      allowedProviderProjectKeyBuckets: ["bucket:foreign"],
    },
  };
  assert.equal(s15GeminiRouteBucketPolicy(root, {route: foreign}), null, "foreign bucket restriction fails closed");
  const empty = {
    ...route,
    directQualifiedAdapter: {
      ...route.directQualifiedAdapter,
      allowedProviderProjectKeyBuckets: [],
    },
  };
  assert.equal(s15GeminiRouteBucketPolicy(root, {route: empty}), null, "empty bucket restriction fails closed");
  assert.equal(s15GeminiRouteBucketPolicy(root, {
    route: {selected: "direct", directQualifiedAdapter: {...route.directQualifiedAdapter, provider: "bluesminds"}},
  }), null, "non-Gemini routes are untouched");

  const artifactPath = path.join(root, "artifact.jpg");
  fs.writeFileSync(artifactPath, "fixture-artifact");
  const artifactHash = crypto.createHash("sha256").update(fs.readFileSync(artifactPath)).digest("hex");
  const batchHash = "b".repeat(64);
  fs.mkdirSync(path.join(root, "assets", "history", "_review"), {recursive: true});
  fs.writeFileSync(path.join(root, "assets", "history", "_review", "candidates.json"), `${JSON.stringify({batchHash})}\n`);
  const unit = {allocationId: "shot", candidateId: "candidate", sourceWorkId: "source-1", reviewContract: "media-review-v4", artifactHash, artifactPath: "artifact.jpg", capability: "image-semantic", modality: "image", evidenceSources: []};
  const summary = {kind: "s15-successor-dispatch-summary-seal-v1", status: "read-only-plan", episode: fixtureEpisode, stage: "S15", recoveryId: `S15R-${fixtureEpisode}-route-policy`, frontierDigest: "c".repeat(64), batchHash, candidateBatchPath: "assets/history/_review/candidates.json", candidateBatchSha256: crypto.createHash("sha256").update(fs.readFileSync(path.join(root, "assets", "history", "_review", "candidates.json"))).digest("hex"), units: [unit], routing: {"image-semantic": enriched}, verifierExclusions: {entries: []}};
  const summaryPath = path.join(root, "build", "runtime", "maintenance", "summary.json");
  fs.mkdirSync(path.dirname(summaryPath), {recursive: true});
  fs.writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
  const summarySha = crypto.createHash("sha256").update(fs.readFileSync(summaryPath)).digest("hex");
  const boundary = validateS15ProviderDispatchBoundary({root, routeProvenance: {
    requestedProvider: "gemini", requestedModel: "gemini-3.5-flash-lite", qualificationFingerprint: "f".repeat(64),
    adapterContractVersion: "s15-image-semantic-v1", providerProjectKeyBucket: policy.providerProjectKeyBucket,
    allowedProviderProjectKeyBuckets: policy.allowedProviderProjectKeyBuckets,
    allowedProviderProjectKeyBucketsDigest: policy.allowedProviderProjectKeyBucketsDigest,
    rotationOwner: policy.rotationOwner, dispatchSeal: {episode: fixtureEpisode, stage: "S15", batchHash, recoveryId: summary.recoveryId, frontierDigest: summary.frontierDigest, dispatchSummaryPath: "build/runtime/maintenance/summary.json", dispatchSummarySha256: summarySha}, reviewUnits: [unit],
  }});
  assert.equal(boundary.ok, true, "configured bucket policy passes the provider-bound exact gate without egress");
  console.log("test_s15_successor_route_policy: PASS (configured bucket seal, explicit rotation, foreign/empty fail-closed, zero provider calls)");
} finally {
  removeTempDirSafe(root);
}
