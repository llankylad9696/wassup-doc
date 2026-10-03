#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createLocalVision, LOCAL_VISION_OPERATIONS} from "./lib/local_vision.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("canonical-local-vision-");
const video = path.join(root, "fixture.bin");
fs.writeFileSync(video, "local-vision-fixture-v1\n");
const parentTemp = process.env.TEMP;
const storage = {
  status: "ready",
  paths: {cache: path.join(root, "cache")},
  env: {TEMP: path.join(root, "scratch"), TMP: path.join(root, "scratch"), HF_HOME: path.join(root, "models"), TORCH_HOME: path.join(root, "models", "torch")},
};
try {
  const vision = createLocalVision({storage, backend: "deterministic"});
  assert.deepEqual(LOCAL_VISION_OPERATIONS, ["detectScenes", "extractTimestampedFrames", "embedFrames", "captionFrames", "analyzeRegions", "proposeActionWindows", "reviewVideo"]);
  const scenes = await vision.detectScenes(video, {durationSec: 4, sceneDetector: "fallback"});
  assert.equal(scenes.ok, true);
  assert.equal(scenes.identity.operation, "detectScenes");
  assert.match(scenes.identity.content.hash, /^[a-f0-9]{64}$/);
  assert.equal(typeof scenes.telemetry.latencyMs, "number");

  const frames = await vision.extractTimestampedFrames(video, {durationSec: 2, sceneDetector: "fallback", frameExtractor: ({outputPath}) => fs.writeFileSync(outputPath, "frame")});
  assert.equal(frames.ok, true);
  assert.equal(frames.value.evidenceStatus, "preprocessing-only");
  assert.equal((await vision.embedFrames([])).error.classification, "LOCAL_CAPABILITY_UNWIRED");
  assert.equal((await vision.reviewVideo({id: "candidate-1"}, {requirements: {actionRequired: false}})).error.classification, "LOCAL_PROVIDER_UNQUALIFIED");

  const qualified = createLocalVision({storage, qualification: {qualified: true, providerId: "local-video-review"}, provider: {review: async () => ({ok: true, output: {
    verifiedContent: "A clearly visible test subject is present in the supplied frame sequence.",
    scorecard: {semantic: 9, action: 9, tone: 8, audienceFit: 8, editability: 8, quality: 8},
    reason: "The fixture response is bound to the candidate and reports the observed content.",
    mustShowEvidence: [], mustAvoidEvidence: [], actionVisibleFrom: null, actionVisibleUntil: null, hasCameraMotion: false,
  }})}});
  const review = await qualified.reviewVideo({id: "candidate-1"}, {requirements: {actionRequired: false}});
  assert.equal(review.ok, true);
  assert.equal(review.value.validation.admissible, true);
  assert.equal(review.value.providerId, "local-video-review");
  assert.equal(process.env.TEMP, parentTemp, "parent environment remains untouched");
  console.log("test_local_vision: PASS (canonical typed operations, identity/telemetry, fail-closed promotion, strict review validation)");
} finally {
  removeTempDirSafe(root);
}
