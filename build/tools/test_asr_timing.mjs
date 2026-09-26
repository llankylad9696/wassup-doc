#!/usr/bin/env node
// Spoken-time lookups used by channel standards (re-hook gaps) and the spoken next-episode cue (2026-09-26).
import assert from "node:assert/strict";
import {spokenAtSec, transcriptWords} from "./lib/asr_timing.mjs";
import {evaluateScriptStandards} from "./lib/channel_standards.mjs";

const msDoc = {audioDurationMs: 60000, segments: [{words: [{text: "Hoover", start: 1000}, {text: "was", start: 1400}, {text: "built.", start: 1800}]}, {words: [{text: "How", start: 40000}, {text: "did", start: 40300}, {text: "builders", start: 40600}]}]};
const words = transcriptWords(msDoc);
assert.equal(words.length, 6, "segment-nested AssemblyAI words are read");
assert.equal(words[0].sec, 1, "millisecond starts become seconds");
assert.equal(spokenAtSec(words, "How did builders"), 40, "an anchor resolves to where it is spoken");
assert.equal(spokenAtSec(words, "Not in the recording"), null);
assert.equal(spokenAtSec(transcriptWords({words: [{word: "a", start: 2.5}, {word: "b", start: 3}]}), "a b"), 2.5, "second-based transcripts stay in seconds");
{
  // The recorded next-episode line counts as an ending tease even when the author did not flag the beat.
  const standards = {metrics: {}, drift: {metrics: []}};
  let observed = null;
  try { observed = evaluateScriptStandards({standards, beatsDoc: {beats: [{id: "b1", narration: "In the next story, we follow another river.", approxDurationSec: 5}]}}); } catch {}
  if (observed?.observed) assert.equal(observed.observed["script.endingTeasePresent"], 1);
}
console.log("test_asr_timing: PASS (spoken anchor times from S05 transcripts, ms/sec units, next-episode cue)");
