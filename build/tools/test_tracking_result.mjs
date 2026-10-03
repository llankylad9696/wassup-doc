#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { trackOverlay, validateTrackingResult } from "./tracking_worker.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const checkedInFixture = JSON.parse(fs.readFileSync(new URL("../fixtures/tracking/TrackingResultV1.valid.json", import.meta.url), "utf8"));
assert.equal(validateTrackingResult(checkedInFixture).valid, true, "checked-in TrackingResultV1 fixture must validate");

const root = makeTestTempDir("tracking-result-v1-");
try {
  const mediaPath = path.join(root, "reviewed-source.bin");
  fs.writeFileSync(mediaPath, "stable reviewed source fixture");
  const digest = crypto.createHash("sha256").update(fs.readFileSync(mediaPath)).digest("hex");
  const mapping = { sourceToRender: { cropX: .1, cropY: .1, cropW: .8, cropH: .8 }, timeScale: 2, timeOffsetSec: 1 };
  const tracker = () => ({
    algorithm: "fixture-track-v1", cacheKey: "a".repeat(64), lostFraction: 0,
    keyframes: [
      { t: 1, x: .2, y: .2, w: .2, h: .2, confidence: .9 },
      { t: 2, x: .3, y: .3, w: .2, h: .2, confidence: .8 },
      { t: 3, x: .4, y: .4, w: .2, h: .2, confidence: .9 },
    ],
    provenance: { opencv: "4.10" },
  });
  const result = trackOverlay({ media: { file: mediaPath }, transform: mapping, anchor: { bbox: { x: .2, y: .2, w: .2, h: .2 }, startSec: 1, endSec: 3 }, tracker });
  assert.equal(result.sourceMediaHash, digest);
  assert.deepEqual(result.transformMapping, mapping);
  assert.deepEqual(result.keyframes.map(row => row.t), [0, .5, 1]);
  assert.deepEqual(result.keyframes[0], { t: 0, x: .125, y: .125, w: .25, h: .25, confidence: .9 });
  assert.equal(validateTrackingResult(result, { sourceMediaHash: digest }).valid, true);
  assert.equal(validateTrackingResult(result, { sourceMediaHash: "b".repeat(64) }).valid, false, "source mismatch must fail closed");
  assert.equal(validateTrackingResult({ ...result, transformMapping: { ...mapping, timeScale: 0 } }).valid, false, "invalid speed mapping must fail closed");
  assert.equal(validateTrackingResult({ ...result, confidence: .4 }).valid, false, "low confidence must fail closed");
  assert.equal(validateTrackingResult({ ...result, coverage: .4 }).valid, false, "low coverage must fail closed");
  assert.throws(() => trackOverlay({ media: { file: mediaPath }, transform: mapping, anchor: { bbox: { x: .2, y: .2, w: .2, h: .2 }, startSec: 1, endSec: 3 }, tracker: () => ({ ...tracker(), lostFraction: .4 }) }), error => error.code === "TRACKING_RESULT_REJECTED", "lost track must fail closed");
  assert.throws(() => trackOverlay({ media: { file: mediaPath }, transform: { ...mapping, sourceToRender: { ...mapping.sourceToRender, cropW: 0 } }, anchor: { bbox: { x: .2, y: .2, w: .2, h: .2 }, startSec: 1, endSec: 3 }, tracker }), /transform invalid/, "invalid crop mapping must fail closed");
} finally {
  removeTempDirSafe(root);
}
console.log("test_tracking_result: PASS (source hash, transform binding, confidence/coverage/loss guards)");
