#!/usr/bin/env node
import assert from "node:assert/strict";
import {buildNarrationAlignmentInputFingerprint} from "./lib/stage_input_fingerprint.mjs";

const base = {
  audio: {sha256: "a".repeat(64)},
  transcript: {text: "one two", words: [{startMs: 0, endMs: 10}]},
  chapters: [{chapterId: "opening", startMs: 0, endMs: 10}],
  episodeId: "EP742",
  engineCommit: "b".repeat(40),
};
const fingerprint = input => buildNarrationAlignmentInputFingerprint(input);
const original = fingerprint(base);
assert.match(original, /^[a-f0-9]{64}$/);
assert.equal(original, fingerprint(structuredClone(base)), "identical retained inputs fingerprint deterministically");
assert.notEqual(original, fingerprint({...base, audio: {sha256: "c".repeat(64)}}), "audio hash is bound");
assert.notEqual(original, fingerprint({...base, transcript: {...base.transcript, text: "changed"}}), "transcript content is bound");
assert.notEqual(original, fingerprint({...base, chapters: [{...base.chapters[0], endMs: 11}]}), "chapter boundaries are bound");
assert.notEqual(original, fingerprint({...base, episodeId: "EP743"}), "episode identity is bound");
assert.notEqual(original, fingerprint({...base, engineCommit: "d".repeat(40)}), "engine commit is bound");
assert.throws(() => fingerprint({...base, episodeId: "../EP742"}), /episodeId/);
assert.throws(() => fingerprint({...base, audio: {sha256: "bad"}}), /audio.sha256/);
console.log("PASS narration alignment input fingerprint binding");
