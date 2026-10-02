import assert from "node:assert/strict";
import {adaptRetainedS05, validateNarrationAlignment} from "../tools/lib/narration_alignment.mjs";

const audioHash = "a".repeat(64);
const aligned = adaptRetainedS05({
  episodeId: "EP742",
  engineCommit: "b".repeat(40),
  audio: {sha256: audioHash, durationMs: 1000, sampleRateHz: 48000},
  transcript: {
    audioSha256: audioHash,
    audioDurationMs: 1000,
    words: [{text: "hello", startMs: 0, endMs: 450, confidence: 0.9}],
  },
  chapters: [],
});
assert.equal(validateNarrationAlignment(aligned).valid, true);
assert.equal(aligned.words[0].wordId, "w-000001");
assert.equal(validateNarrationAlignment({...aligned, phonemes: []}).valid, false);
console.log("PASS compatibility narration alignment test");
