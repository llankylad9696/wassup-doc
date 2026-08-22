#!/usr/bin/env node
import assert from "node:assert/strict";
import {buildGeminiLiveTemporalRequest, extractTemporalToolObservation, reduceTemporalObservation, validateTemporalObservation, GEMINI_LIVE_TEMPORAL_CONTRACT, TEMPORAL_TOOL_NAME} from "./lib/gemini_live_temporal.mjs";

const frames = [0, 1, 2, 3, 4].map((frameIndex) => ({frameIndex, timestampSec: frameIndex * 0.5, frameHash: `${String(frameIndex + 1).repeat(64)}`, mimeType: "image/jpeg", base64: "aGVsbG8="}));
const request = buildGeminiLiveTemporalRequest({frames, semanticRequirement: "A hand turns the tap on."});
assert.equal(request.contract, GEMINI_LIVE_TEMPORAL_CONTRACT);
assert.equal(request.tools[0].functionDeclarations[0].name, TEMPORAL_TOOL_NAME);
assert.deepEqual(request.frameManifest.map(frame => frame.timestampSec), [0, .5, 1, 1.5, 2]);
assert(!JSON.stringify(request).includes("actionVisibleFrom"), "the provider request must not expose repository-owned action-window fields");
const response = {candidates: [{content: {parts: [{functionCall: {name: TEMPORAL_TOOL_NAME, args: {semanticMatch: true, actionPresent: true, positiveFrameIndices: [0, 1, 2, 3], confidence: .9, rejectReason: null}}}]}}]};
const observation = extractTemporalToolObservation(response);
assert.deepEqual(validateTemporalObservation(observation, frames.length).positiveFrameIndices, [0, 1, 2, 3]);
const reduced = reduceTemporalObservation({frames, observation});
assert.equal(reduced.ok, true); assert.equal(reduced.actionVisibleFrom, 0); assert.equal(reduced.actionVisibleUntil, 2); assert.equal(reduced.reducerVersion, "temporal-reducer-v1");
assert.throws(() => extractTemporalToolObservation({candidates: [{content: {parts: [{text: "plain text"}]}}]}), /typed tool call/);
assert.throws(() => validateTemporalObservation({...observation, actionVisibleFrom: 0}, frames.length), /unknown field/);
assert.equal(reduceTemporalObservation({frames, observation: {...observation, positiveFrameIndices: [0], confidence: .9}}).ok, false, "a short positive run must not become an action window");
console.log("gemini live temporal tests: ok");
