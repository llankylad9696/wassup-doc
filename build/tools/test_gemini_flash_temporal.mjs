#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {geminiFlashTemporalLaneState, runGeminiFlashTemporalReview, normalizeTemporalReviewResult, temporalReviewRequired, temporalFlashFallbackRequired, GEMINI_FLASH_TEMPORAL_CAPABILITY_FILE, GEMINI_FLASH_TEMPORAL_CONTRACT, GEMINI_FLASH_TEMPORAL_ENDPOINT, GEMINI_FLASH_TEMPORAL_MODEL} from "./lib/gemini_flash_temporal.mjs";
import {buildTemporalFrameVerdictSchema} from "./lib/temporal_frame_verdict.mjs";
import {activateBuildDelegation, authorizeMediaReviewTransmission} from "./lib/build_delegation.mjs";
import {recordProviderBackoff} from "./lib/provider_rate_limits.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "gemini-flash-temporal-"));
const testEpisode = `EP${"9".repeat(3)}`;
fs.mkdirSync(path.join(root, "build", "runtime", "maintenance"), {recursive: true});
assert.equal(geminiFlashTemporalLaneState(root, {episode: testEpisode}).qualified, false, "no qualification record must fail closed");
const capabilityPath = path.join(root, GEMINI_FLASH_TEMPORAL_CAPABILITY_FILE);
fs.writeFileSync(capabilityPath, JSON.stringify({models: {[GEMINI_FLASH_TEMPORAL_MODEL]: {
  status: "qualified",
  model: GEMINI_FLASH_TEMPORAL_MODEL,
  contract: GEMINI_FLASH_TEMPORAL_CONTRACT,
  reducerVersion: "temporal-frame-verdict-reducer-v1",
  checkedAt: new Date().toISOString(),
}}}));
assert.equal(geminiFlashTemporalLaneState(root, {episode: testEpisode}).qualified, false, "qualification alone must not mint transmission authority");
process.env.PRODUCTION_AGENT = "agent";
activateBuildDelegation({root, actor: "agent", reason: "test-only delegated temporal lane circuit", episode: testEpisode, expiresAt: new Date(Date.now() + 60_000).toISOString(), capabilities: ["production-recovery"]});
authorizeMediaReviewTransmission({root, actor: "agent", reason: "test-only candidate review transmission scope", episodes: [testEpisode], purposes: ["candidate-review"], providers: ["gemini"]});
const nullTemporalResult = await runGeminiFlashTemporalReview({
  root,
  episode: testEpisode,
  purpose: "candidate-review",
  frames: [{frameIndex: 0, timestampSec: 0, frameHash: "frame-hash", mimeType: "image/jpeg", base64: "AA=="}],
  llmTask: async () => null,
});
assert.equal(nullTemporalResult.fallback, true, "null temporal adapter result must fail closed");
assert.equal(nullTemporalResult.errorClass, "temporal-review-unavailable", "null temporal result must be typed as unavailable");
assert.equal(normalizeTemporalReviewResult(null).fallback, true, "normalizer must convert empty temporal results to a typed outcome");
assert.equal(normalizeTemporalReviewResult({}).errorClass, "temporal-review-unavailable", "empty temporal adapter result must be typed as unavailable");
assert.equal(temporalReviewRequired({isVideo: false, actionRequired: true}), false, "image review must not enter the temporal lane");
assert.equal(temporalReviewRequired({isVideo: true, actionRequired: true}), true, "action-required video must enter the temporal lane");
assert.equal(temporalFlashFallbackRequired({liveMatchesPlan: false, liveQualified: true, liveTransportDeferred: false}), true, "healthy Live must not suppress the exact direct Flash plan");
assert.equal(temporalFlashFallbackRequired({liveMatchesPlan: true, liveQualified: true, liveTransportDeferred: false}), false, "matching healthy Live plan may remain on Live");
recordProviderBackoff(root, {provider: "gemini", model: GEMINI_FLASH_TEMPORAL_MODEL, endpoint: GEMINI_FLASH_TEMPORAL_ENDPOINT, classification: "rate-limited", retryAfterMs: 15 * 60 * 1000, source: "test-temporal-contract-circuit"});
const circuited = geminiFlashTemporalLaneState(root, {episode: testEpisode});
assert.equal(circuited.qualified, false, "inadmissible temporal output must circuit the exact model/contract lane");
assert.equal(circuited.reason, "temporal-contract-circuited", "lane state must expose the typed circuit reason");
assert.ok(circuited.nextEligibleAt, "lane circuit must persist a bounded next eligibility time");
const schema = buildTemporalFrameVerdictSchema({frameCount: 2});
fs.rmSync(root, {recursive: true, force: true});
console.log("gemini flash temporal tests: ok");
