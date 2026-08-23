#!/usr/bin/env node
import assert from "node:assert/strict";
import {buildTemporalFrameVerdictSchema, parseTemporalFrameVerdict, reduceTemporalFrameVerdicts, TEMPORAL_FRAME_VERDICT_REDUCER_VERSION} from "./lib/temporal_frame_verdict.mjs";

const frames = [0, 1, 2, 3, 4].map((frameIndex) => ({
  frameIndex,
  timestampSec: frameIndex * 0.5,
  frameHash: `${String(frameIndex + 1).repeat(64)}`,
}));
const schema = buildTemporalFrameVerdictSchema({frameCount: frames.length});
assert.equal(schema.properties.frames.minItems, 5);
const judgments = {
  frames: frames.map((frame, index) => ({frameIndex: frame.frameIndex, semantic: true, action: index <= 3, confidence: .9})),
};
const parsed = parseTemporalFrameVerdict(JSON.stringify(judgments), {frameCount: frames.length});
const reduced = reduceTemporalFrameVerdicts({frames, judgments: parsed});
assert.equal(reduced.reducerVersion, TEMPORAL_FRAME_VERDICT_REDUCER_VERSION);
assert.equal(reduced.actionWindowValid, true);
assert.equal(reduced.actionWindow.from, 0);
assert.equal(reduced.actionWindow.until, 1.5);
assert.deepEqual(reduced.actionWindow.frameIndices, [0, 1, 2, 3]);
assert.throws(() => parseTemporalFrameVerdict({frames: [{frameIndex: 0, semantic: true, action: true, confidence: .9, timestampSec: 0}]}, {frameCount: 5}), /schema invalid/);
assert.throws(() => parseTemporalFrameVerdict({frames: judgments.frames.slice(0, 4)}, {frameCount: 5}), /schema invalid/);
assert.equal(reduceTemporalFrameVerdicts({frames, judgments: {...judgments, frames: judgments.frames.map(row => ({...row, action: false}))}}).actionWindowValid, false);
console.log("temporal frame verdict tests: ok");
