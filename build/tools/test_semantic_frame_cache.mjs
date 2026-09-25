#!/usr/bin/env node
import assert from "node:assert/strict";
import {
  SEMANTIC_FRAME_EXTRACTION_CONTRACT,
  reusableSemanticFrameRow,
  semanticFrameExtractionIdentity,
  semanticFrameSourceProjectionMatches,
} from "./lib/semantic_frame_cache.mjs";

const renderHash = "a".repeat(64);
const frameHash = "b".repeat(64);
const base = {
  beat: "beat-01",
  frame: "build\\semantic_qa\\EP742\\beat-01.png",
  chapter: "ch0_intro",
  chapterRenderSha256: renderHash,
  window: [10, 14],
  midpoint: 12,
  localTimestamp: 2,
  intent: {must_show: ["label"], viewer_takeaway: "Read the label"},
};

const identity = semanticFrameExtractionIdentity(base);
assert.match(identity, /^[a-f0-9]{64}$/);
assert.equal(identity, semanticFrameExtractionIdentity({...base, frame: "build/semantic_qa/EP742/beat-01.png"}), "path separators are canonical");
assert.equal(identity, semanticFrameExtractionIdentity({...base, intent: {viewer_takeaway: "Read the label", must_show: ["label"]}}), "object key order is canonical");
assert.notEqual(identity, semanticFrameExtractionIdentity({...base, chapterRenderSha256: "c".repeat(64)}), "new render bytes invalidate extraction");
assert.notEqual(identity, semanticFrameExtractionIdentity({...base, localTimestamp: 2.01}), "timestamp drift invalidates extraction");
assert.notEqual(identity, semanticFrameExtractionIdentity({...base, intent: {...base.intent, avoid: ["logo"]}}), "intent drift invalidates extraction");
assert.notEqual(identity, semanticFrameExtractionIdentity({...base, contract: `${SEMANTIC_FRAME_EXTRACTION_CONTRACT}-next`}), "contract upgrades invalidate extraction");
for (const patch of [
  {beat: ""},
  {chapter: ""},
  {chapterRenderSha256: "bad"},
  {window: [10]},
  {midpoint: null},
  {localTimestamp: ""},
]) {
  assert.throws(() => semanticFrameExtractionIdentity({...base, ...patch}), /identity is incomplete/);
}

const expectedRow = {...base, frame: "build/semantic_qa/EP742/beat-01.png", extractionInputSha256: identity};
const priorRow = {...expectedRow, frameSha256: frameHash};
assert.equal(reusableSemanticFrameRow({priorRow, expectedRow, currentFrameSha256: frameHash}), true);
assert.equal(reusableSemanticFrameRow({priorRow, expectedRow: {...expectedRow, extractionInputSha256: "d".repeat(64)}, currentFrameSha256: frameHash}), false);
assert.equal(reusableSemanticFrameRow({priorRow, expectedRow, currentFrameSha256: "e".repeat(64)}), false);
assert.equal(reusableSemanticFrameRow({priorRow: {...priorRow, beat: "other"}, expectedRow, currentFrameSha256: frameHash}), false);

const sourceHashes = {"build/data.mjs": "1".repeat(64), "build/storyboard/final.json": "2".repeat(64)};
const frames = [priorRow];
const sheet = {episode: "EP742", sourceHashes, frames};
assert.equal(semanticFrameSourceProjectionMatches(sheet, {episode: "EP742", sourceHashes: {...sourceHashes}, frames: structuredClone(frames)}), true);
assert.equal(semanticFrameSourceProjectionMatches(sheet, {episode: "EP003", sourceHashes, frames}), false);
assert.equal(semanticFrameSourceProjectionMatches(sheet, {episode: "EP742", sourceHashes: {...sourceHashes, "build/data.mjs": "3".repeat(64)}, frames}), false);
assert.equal(semanticFrameSourceProjectionMatches(sheet, {episode: "EP742", sourceHashes, frames: [{...priorRow, frameSha256: "4".repeat(64)}]}), false);

console.log("semantic frame cache: PASS");
