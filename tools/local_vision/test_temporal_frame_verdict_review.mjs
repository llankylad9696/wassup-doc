#!/usr/bin/env node
import assert from "node:assert/strict";
import {
  TEMPORAL_FRAME_VERDICT_REDUCER_VERSION,
  buildTemporalFrameVerdictSchema,
  parseTemporalFrameVerdict,
  reduceTemporalFrameVerdicts,
  temporalFrameVerdictFingerprint,
} from "./temporal_frame_verdict_review.mjs";

const frames = [0, 1, 2, 3, 4].map((timestampSec, frameIndex) => ({
  frameIndex,
  timestampSec,
  frameHash: `hash-${frameIndex}`,
}));
const verdict = frames.map((frame, index) => ({frameIndex: index, semantic: true, action: [1, 2, 3].includes(index), confidence: 0.9}));

assert.equal(buildTemporalFrameVerdictSchema({frameCount: 5}).properties.frames.minItems, 5);
assert.deepEqual(parseTemporalFrameVerdict({frames: verdict}, {frameCount: 5}).frames.map(row => row.frameIndex), [0, 1, 2, 3, 4]);
assert.throws(() => parseTemporalFrameVerdict({frames: verdict.slice(1)}, {frameCount: 5}), /minimum 5|expected 5/);
assert.throws(() => parseTemporalFrameVerdict({frames: verdict.map(row => ({...row, frameIndex: 0}))}, {frameCount: 5}), /repeats frameIndex/);

const reduced = reduceTemporalFrameVerdicts({frames, judgments: {frames: verdict}});
assert.equal(reduced.reducerVersion, TEMPORAL_FRAME_VERDICT_REDUCER_VERSION);
assert.deepEqual(reduced.actionWindow, {from: 1, until: 3, duration: 2, startFrameIndex: 1, endFrameIndex: 3, frameIndices: [1, 2, 3]});
assert.deepEqual(reduced.frames.map(row => row.frameHash), frames.map(row => row.frameHash), "frame hashes stay bound outside provider output");

const oneFrameGap = reduceTemporalFrameVerdicts({
  frames,
  judgments: {frames: verdict.map(row => row.frameIndex === 2 ? {...row, action: false} : row)},
});
assert.equal(oneFrameGap.actionWindow.from, 1);
assert.equal(oneFrameGap.actionWindow.until, 3);

const twoFrameGap = reduceTemporalFrameVerdicts({
  frames,
  judgments: {frames: verdict.map(row => [2, 3].includes(row.frameIndex) ? {...row, action: false} : row)},
});
assert.equal(twoFrameGap.actionWindow, null, "more than one missing frame breaks the run");

const lowConfidence = reduceTemporalFrameVerdicts({
  frames,
  judgments: {frames: verdict.map(row => ({...row, confidence: row.frameIndex === 1 ? 0.59 : row.confidence}))},
});
assert.equal(lowConfidence.actionWindow, null, "confidence below the reducer floor is not positive evidence");

const providerWindow = {...verdict[1], actionVisibleFrom: 99, actionVisibleUntil: 100};
assert.throws(() => reduceTemporalFrameVerdicts({frames, judgments: {frames: verdict.map((row, index) => index === 1 ? providerWindow : row)}}), /unexpected property/);

assert.deepEqual(temporalFrameVerdictFingerprint({provider: "bluesminds", model: "gpt-4o", samplingContract: {intervalSec: 1}}), {
  capability: "temporal-frame-verdict-review",
  provider: "bluesminds",
  model: "gpt-4o",
  samplingContract: {intervalSec: 1},
  reducerVersion: TEMPORAL_FRAME_VERDICT_REDUCER_VERSION,
  schemaVersion: 1,
  validatorVersion: "s15-validator",
});

console.log("test_temporal_frame_verdict_review: PASS (strict frame contract, timestamp-bound reducer, one-gap policy, confidence floor, and capability fingerprint)");
