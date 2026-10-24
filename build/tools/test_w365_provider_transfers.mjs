import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {loadProviderContract, contractHash, validateProviderContract} from "./lib/provider_contracts.mjs";
import {normalizeCandidateV2} from "./lib/candidate_normalizer.mjs";
import {providerAdapterFingerprint} from "./lib/provider_clients.mjs";
import {materializePProviderTransfer} from "./lib/p_provider_transfer.mjs";
import {isProviderMaterializationError} from "./lib/candidate_batch_integrity.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const testRoot = fs.mkdtempSync(path.join(ROOT, "build", ".tmp-w365a-transfer-"));

// Fixture provenance: Unsplash trigger/header/pacing behavior from 06c8ce3:build/tools/fetch_history_media.mjs (W365 inventory R30); Pixabay exact-ID refresh from bb2f1ee:build/tools/fetch_history_media.mjs. Sanitized to provider/item/rendition identity only.
function unsplashCandidate() {
  const contract = loadProviderContract(ROOT, "unsplash");
  return normalizeCandidateV2({providerId: "unsplash", contract, raw: {
    providerItemId: "photo-7", directUrl: "https://images.example.test/photo-7.jpg?access_token=discard-this", recordUrl: "https://unsplash.com/photos/photo-7",
    downloadLocation: "https://api.unsplash.com/photos/photo-7/download", description: "bridge workers", mediaType: "image", mimeType: "image/jpeg", bytes: 512,
    width: 640, height: 480, license: "cc-by", mediaResolutionSource: "regular",
  }, requestContext: {query: "bridge workers", queryVariantId: "fixture-query"}});
}

function qualifiedFixtureContract(providerId) {
  const contract = loadProviderContract(ROOT, providerId);
  contract.routeState = "QUALIFIED"; contract.ineligibleReasons = [];
  contract.costPolicy = {billingClass: "free", incrementalCostUsd: 0, currency: "USD", evidenceRef: "offline fixture only"};
  contract.queryLimitApplies = true; contract.documentedMaxQueryChars = 100; contract.engineSafetyCap = 80; contract.effectiveMaxQueryChars = 80;
  contract.queryLimitEvidence = {status: "documented", evidenceRef: "https://provider.example.test/docs", sourceSha256: hash(`${providerId}-fixture-docs`), reviewedAt: "2026-10-03T00:00:00.000Z", statement: "Offline fixture contract only", unit: "characters"};
  assert.equal(validateProviderContract(contract).ok, true);
  return contract;
}

function candidateFor(providerId, itemId, contract, {mediaType = "image", directUrl = "https://media.example.test/file.bin", raw = {}} = {}) {
  return normalizeCandidateV2({providerId, contract, raw: {
    providerItemId: itemId, directUrl, recordUrl: `https://provider.example.test/item/${itemId}`, sourceUrl: `https://provider.example.test/item/${itemId}`,
    description: "recorded fixture subject", mediaType, mimeType: mediaType === "video" ? "video/mp4" : "image/jpeg", bytes: 512,
    width: 640, height: 480, license: "cc-by", rightsStatement: "fixture rights evidence", ...raw,
  }, requestContext: {query: "recorded fixture subject", queryVariantId: "fixture-query"}});
}

const unsplash = unsplashCandidate();
const unsplashContract = loadProviderContract(ROOT, "unsplash");
const unsplashContext = {root: ROOT, contract: unsplashContract, qualification: {providerId: "unsplash", status: "QUALIFIED", contractHash: contractHash(unsplashContract)}};
const writes = async (destination, url, options) => {
  await fs.promises.writeFile(destination, Buffer.from("mock-media-bytes"));
  return {bytes: 16, contentType: "image/jpeg", url, options};
};

try {
  assert.equal(unsplash.directUrl, "https://images.example.test/photo-7.jpg", "credential query is not persisted in CandidateV2");
  let downloadCalls = 0;
  await assert.rejects(materializePProviderTransfer({context: unsplashContext, candidate: unsplash, destination: path.join(testRoot, "no-trigger.jpg"), services: {download: async () => { downloadCalls++; }}}), error => error.code === "TRANSFER_TRIGGER_REQUIRED");
  assert.equal(downloadCalls, 0);
  let triggerHeaders;
  let slept = 0;
  const unsplashResult = await materializePProviderTransfer({context: {...unsplashContext, triggerEvidence: {selectionId: "selection-one"}}, candidate: unsplash, purpose: "selected", destination: path.join(testRoot, "unsplash.jpg"), services: {
    env: {UNSPLASH_ACCESS_KEY: "fixture-secret"}, unsplashPreviousTriggerAt: Date.now(), sleep: async ms => { slept += ms; },
    requestJson: async (url, options) => { assert.equal(url, "https://api.unsplash.com/photos/photo-7/download"); triggerHeaders = options.headers; return {url: "https://images.example.test/photo-7-current.jpg"}; },
    download: async (url, destination, options) => { downloadCalls++; assert.equal(url, "https://images.example.test/photo-7-current.jpg"); return writes(destination, url, options); },
  }});
  assert.equal(triggerHeaders.authorization, "Client-ID fixture-secret"); assert.equal(triggerHeaders["accept-version"], "v1");
  assert.ok(slept >= 1400); assert.equal(unsplashResult.receipt.recipe.providerMetadata.downloadLocation, unsplash.transferRecipe.providerMetadata.downloadLocation);
  assert.equal(JSON.stringify(unsplashResult).includes("fixture-secret"), false);

  const pixabayContract = qualifiedFixtureContract("pixabay");
  const pixabay = candidateFor("pixabay", "asset-733", pixabayContract, {raw: {providerId: "pixabay", mediaResolutionSource: "large"}});
  const pixabayOriginal = JSON.stringify(pixabay);
  const pixabayResult = await materializePProviderTransfer({context: {root: ROOT, contract: pixabayContract, qualification: {providerId: "pixabay", status: "QUALIFIED", contractHash: contractHash(pixabayContract)}, selectedRendition: "large"}, candidate: pixabay, destination: path.join(testRoot, "pixabay.jpg"), services: {
    refreshPixabay: async ({providerItemId}) => ({providerItemId, selectedRendition: "large", directUrl: "https://media.example.test/refreshed-large.jpg"}),
    download: async (url, destination, options) => { assert.equal(url, "https://media.example.test/refreshed-large.jpg"); return writes(destination, url, options); },
  }});
  assert.equal(JSON.stringify(pixabay), pixabayOriginal, "exact-ID refresh never rewrites frozen CandidateV2 URL/hash/identity");
  assert.equal(pixabayResult.receipt.providerItemId, "asset-733");
  await assert.rejects(materializePProviderTransfer({context: {root: ROOT, contract: pixabayContract, qualification: {providerId: "pixabay", status: "QUALIFIED", contractHash: contractHash(pixabayContract)}, selectedRendition: "large"}, candidate: pixabay, destination: path.join(testRoot, "wrong-id.jpg"), services: {refreshPixabay: async () => ({providerItemId: "another-item", selectedRendition: "large", directUrl: "https://media.example.test/other.jpg"})}}), error => error.code === "STALE_CHECKPOINT");

  // EP001 P05 2026-10-15: an aborted download (http.mjs ProviderMaterializationError PROVIDER_TRANSFER_FAILED) lost its errorClass
  // in this re-wrap, so P05 failed the whole stage as nonretryable. The class survives, so P05 closes that pair and continues (W583).
  const aborted = Object.assign(new Error("This operation was aborted"), {code: "PROVIDER_TRANSFER_FAILED", errorClass: "provider-materialization-error"});
  await assert.rejects(materializePProviderTransfer({context: {root: ROOT, contract: pixabayContract, qualification: {providerId: "pixabay", status: "QUALIFIED", contractHash: contractHash(pixabayContract)}, selectedRendition: "large"}, candidate: pixabay, destination: path.join(testRoot, "aborted.jpg"), services: {
    refreshPixabay: async ({providerItemId}) => ({providerItemId, selectedRendition: "large", directUrl: "https://media.example.test/refreshed-large.jpg"}),
    download: async () => { throw aborted; },
  }}), error => error.code === "PROVIDER_TRANSFER_FAILED" && error.errorClass === aborted.errorClass && isProviderMaterializationError(error));

  const youtubeContract = qualifiedFixtureContract("youtube");
  const youtube = candidateFor("youtube", "video-88", youtubeContract, {mediaType: "video", raw: {providerId: "youtube", mediaResolutionSource: "720p", width: 1280, height: 720}});
  let executable; let args;
  const youtubeDestination = path.join(testRoot, "youtube.mp4");
  const youtubeResult = await materializePProviderTransfer({context: {root: ROOT, contract: youtubeContract, qualification: {providerId: "youtube", status: "QUALIFIED", contractHash: contractHash(youtubeContract)}}, candidate: youtube, destination: youtubeDestination, limits: {maxBytes: 4096, startSec: 5, endSec: 25, maxClipSec: 30, maxDurationMs: 20000}, services: {
    resolveYoutubeExecutable: async ({root}) => { assert.equal(root, ROOT); return {command: "mock-yt-dlp", argsPrefix: []}; },
    spawn: async (file, argv, options) => { executable = file; args = argv; assert.equal(options.shell, false); assert.ok(Array.isArray(argv)); await fs.promises.writeFile(youtubeDestination, Buffer.from("mock-clip-bytes")); return {status: 0, stdout: JSON.stringify({id: "video-88"})}; },
  }});
  assert.equal(executable, "mock-yt-dlp"); assert.ok(args.includes("--download-sections")); assert.ok(args.includes("*5-25"));
  assert.equal(youtubeResult.receipt.transferKind, "clip"); assert.equal(youtubeResult.receipt.derivativeHash, youtubeResult.receipt.materializedHash); assert.notEqual(youtubeResult.receipt.sourceAssetHash, youtubeResult.receipt.derivativeHash);

  // W729: an original over the transfer ceiling is fetched as a bounded clip (video) or a downscaled rendition (image), read
  // remotely; without the oversized policy, or over plain HTTP, the cap still fails the transfer.
  const genericContract = qualifiedFixtureContract("wikimedia"), genericContext = {root: ROOT, contract: genericContract, qualification: {providerId: "wikimedia", status: "QUALIFIED", contractHash: contractHash(genericContract)}};
  const tooLarge = async () => { throw Object.assign(new Error("Download exceeds 4096 bytes"), {code: "PROVIDER_CONTENT_TOO_LARGE"}); };
  const oversized = {videoClipStartShare: 0.1, videoClipSec: 30, imageMaxEdge: 3840};
  const bigVideo = candidateFor("wikimedia", "big-film", genericContract, {mediaType: "video", directUrl: "https://upload.example.test/big.mp4"});
  let excerpt = null;
  const clip = await materializePProviderTransfer({context: genericContext, candidate: bigVideo, destination: path.join(testRoot, "big.mp4"), limits: {maxBytes: 4096, oversized}, services: {download: tooLarge,
    remoteVideoDurationMs: async () => 200_000, excerptRemoteVideo: async (url, destination, window) => { excerpt = {url, ...window}; await fs.promises.writeFile(destination, Buffer.from("remote-clip")); return {bytes: 11}; }}});
  assert.equal(clip.receipt.transferKind, "clip"); assert.equal(clip.receipt.derivativeHash, clip.receipt.materializedHash);
  assert.deepEqual({url: excerpt.url, startSec: excerpt.startSec, durationSec: excerpt.durationSec, maxBytes: excerpt.maxBytes}, {url: "https://upload.example.test/big.mp4", startSec: 20, durationSec: 30, maxBytes: 4096}, "a 30 s window from 10% in, under the byte cap");
  // W730: a judged window wins over the fixed share, and the receipt records where the clip sits in the source.
  excerpt = null;
  const located = await materializePProviderTransfer({context: genericContext, candidate: bigVideo, destination: path.join(testRoot, "located.mp4"), limits: {maxBytes: 4096, oversized: {...oversized, window: {startSec: 3035.5, durationSec: 29}}}, services: {download: tooLarge,
    remoteVideoDurationMs: async () => { throw new Error("a located window needs no duration probe"); }, excerptRemoteVideo: async (url, destination, window) => { excerpt = window; await fs.promises.writeFile(destination, Buffer.from("located-clip")); return {bytes: 12}; }}});
  assert.deepEqual([excerpt.startSec, excerpt.durationSec], [3035.5, 29]); assert.deepEqual(located.receipt.derivativeWindow, {sourceStartMs: 3035500, sourceDurationMs: 29000});
  const bigImage = candidateFor("wikimedia", "big-scan", genericContract, {directUrl: "https://upload.example.test/scan.jpg"});
  let edge = null;
  const rendition = await materializePProviderTransfer({context: genericContext, candidate: bigImage, destination: path.join(testRoot, "scan.jpg"), limits: {maxBytes: 4096, oversized}, services: {download: tooLarge,
    renditionRemoteImage: async (url, destination, {maxEdge}) => { edge = maxEdge; await fs.promises.writeFile(destination, Buffer.from("rendition")); return {bytes: 9}; }}});
  assert.equal(rendition.receipt.transferKind, "rendition"); assert.equal(edge, 3840);
  await assert.rejects(materializePProviderTransfer({context: genericContext, candidate: bigImage, destination: path.join(testRoot, "scan2.jpg"), limits: {maxBytes: 4096}, services: {download: tooLarge}}), error => error.code === "PROVIDER_CONTENT_TOO_LARGE", "no oversized policy keeps the cap");

  const unsupported = structuredClone(unsplash); unsupported.transferRecipe.sourceKind = "model3d";
  await assert.rejects(materializePProviderTransfer({context: {...unsplashContext, triggerEvidence: {selectionId: "selection-one"}}, candidate: unsupported, destination: path.join(testRoot, "model.bin"), services: {env: {UNSPLASH_ACCESS_KEY: "fixture-only"}, requestJson: async () => ({url: "https://media.example.test/file.jpg"}), download: async () => assert.fail("generic image transfer must not consume a model")}}), error => error.code === "CAPABILITY_UNAVAILABLE");
  console.log("W365 TRANSFERS PASS: Unsplash trigger and pacing, Pixabay exact-ID/rendition refresh, YouTube local clip, immutable identity, and typed unsupported-model hold");
} finally { fs.rmSync(testRoot, {recursive: true, force: true}); }
