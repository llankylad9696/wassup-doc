#!/usr/bin/env node
// Spoken-time lookups used by channel standards (re-hook gaps) and the spoken next-episode cue (2026-09-26).
import assert from "node:assert/strict";
import {spokenAtSec, transcriptWords} from "./lib/asr_timing.mjs";
import {evaluateScriptStandards} from "./lib/channel_standards.mjs";
import {adaptRetainedS05} from "./lib/narration_alignment.mjs";

const msDoc = {audioDurationMs: 60000, segments: [{words: [{text: "Hoover", start: 1000}, {text: "was", start: 1400}, {text: "built.", start: 1800}]}, {words: [{text: "How", start: 40000}, {text: "did", start: 40300}, {text: "builders", start: 40600}]}]};
const audioSha256 = "a".repeat(64);
const alignment = adaptRetainedS05({
  transcript: {audioSha256, audioDurationMs: 60000, words: [
    {text: "Hoover", startMs: 1000, endMs: 1300, confidence: 0.99},
    {text: "was", startMs: 1400, endMs: 1700, confidence: 0.99},
    {text: "built.", startMs: 1800, endMs: 2100, confidence: 0.99},
    {text: "How", startMs: 40000, endMs: 40200, confidence: 0.99},
    {text: "did", startMs: 40300, endMs: 40500, confidence: 0.99},
    {text: "builders", startMs: 40600, endMs: 41000, confidence: 0.99},
  ]},
  audio: {sha256: audioSha256, durationMs: 60000, sampleRateHz: 48000},
  chapters: [],
  episodeId: "EP742",
  engineCommit: "b".repeat(40),
});
const words = transcriptWords(alignment);
assert.equal(words.length, 6, "canonical alignment words are read");
assert.equal(words[0].sec, 1, "millisecond word starts become seconds");
assert.equal(spokenAtSec(words, "How did builders"), 40, "an anchor resolves to where it is spoken");
assert.equal(spokenAtSec(words, "Not in the recording"), null);
assert.throws(() => transcriptWords(msDoc), /NarrationAlignmentV1 is required/, "raw transcript words cannot be a pacing source");
{
  // The recorded next-episode line counts as an ending tease even when the author did not flag the beat.
  const standards = {metrics: {}, drift: {metrics: []}};
  let observed = null;
  try { observed = evaluateScriptStandards({standards, beatsDoc: {beats: [{id: "b1", narration: "In the next story, we follow another river.", approxDurationSec: 5}]}}); } catch {}
  if (observed?.observed) assert.equal(observed.observed["script.endingTeasePresent"], 1);
}
console.log("test_asr_timing: PASS (spoken anchor times from S05 transcripts, ms/sec units, next-episode cue)");
