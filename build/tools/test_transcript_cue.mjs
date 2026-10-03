#!/usr/bin/env node
// TRANSCRIPT CUE-RESOLUTION TEST (2026-08-07, Phase 2.5).
//
// WHY THIS MODULE FIRST. lib/transcript_cue.mjs is the remediation for the first full episode's
// timing-drift incident: every section start was taken from an AssemblyAI segment boundary on the assumption
// that one segment equals one script section. AssemblyAI segments on silence, not on editorial
// structure, so segment 0 held the entire hook AND all of item 10's narration, and up to 74 seconds
// of drift propagated into the media plan, census, a 194-beat storyboard, and data.mjs -- because
// nothing cross-checked an assumed start against what the narrator was actually saying.
//
// The module is pure and small, and everything downstream of it inherits whatever it gets wrong.
// That combination -- high blast radius, cheap to test -- is why it is the first target in 2.5.
//
// THE PROPERTY UNDER TEST IS NOT "IT FINDS CUES". It is that an unresolvable cue FAILS rather than
// returning a nearest guess. The module's own header states the rule ("never a best-effort guess");
// a mis-timed beat is silent and ships, a thrown cue error stops the run and names the phrase. Most
// checks below exist to pin the failure, not the success.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {adaptRetainedS05, writeNarrationAlignmentArtifact} from "./lib/narration_alignment.mjs";
import {
  buildWarp, findCue, loadWords, norm, resolveCue, resolveOrderedCues, tokenize,
} from "./lib/transcript_cue.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

let failures = 0;
const check = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); }
  catch (error) { failures += 1; console.error(`  FAIL ${name}\n       ${error.message}`); }
};

const tmpRoot = makeTestTempDir("transcript-cue-");
let seq = 0;
const writeTranscript = (doc, episode = `EP${String(++seq).padStart(3, "0")}`) => {
  const audioFile = path.join(tmpRoot, "assets", `${episode}.mp3`);
  fs.mkdirSync(path.dirname(audioFile), {recursive: true});
  const audioBytes = Buffer.from(`fixture audio ${episode}`);
  fs.writeFileSync(audioFile, audioBytes);
  const audioSha256 = crypto.createHash("sha256").update(audioBytes).digest("hex");
  const words = Array.isArray(doc.words) ? doc.words : (doc.segments || []).flatMap(segment => segment.words || []);
  const durationMs = Number(doc.audioDurationMs) || Math.max(1000, ...words.map(word => Math.round(Number(word.end) * 1000)));
  const transcript = {...doc, audioSha256, audioDurationMs: durationMs, sampleRateHz: 48000, audioFile: path.relative(tmpRoot, audioFile).replaceAll("\\", "/")};
  const file = path.join(tmpRoot, "videos", episode, "build", "transcript", "audio.json");
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, JSON.stringify(transcript));
  try {
    const artifact = adaptRetainedS05({
      transcript,
      audio: {sha256: audioSha256, durationMs, sampleRateHz: 48000},
      chapters: [],
      episodeId: episode,
      engineCommit: "b".repeat(40),
    });
    writeNarrationAlignmentArtifact({root: tmpRoot, episode, artifact});
  } catch {}
  return file;
};
// Word list shaped the way loadWords returns it, for the pure matchers.
const wordsFrom = (sentence, startAt = 0) => sentence.split(/\s+/).map((text, i) => ({
  text, norm: norm(text), start: startAt + i, end: startAt + i + 0.5,
}));

console.log("LOAD WORDS");

check("reads the retained S05 word alignment", () => {
  const file = writeTranscript({ segments: [{ id: 0, words: [{ word: "hello", start: 0.2, end: 0.6, confidence: 0.99 }, { word: "there", start: 0.6, end: 1.0, confidence: 0.99 }] }] });
  const { words, durationSec } = loadWords(file);
  assert.equal(words.length, 2);
  assert.deepEqual(words[0], { text: "hello", norm: "hello", start: 0.2, end: 0.6 });
  assert.equal(durationSec, 1.0);
});

check("a segment-only transcript cannot become a timing source", () => {
  // This is the incident, in one assertion. A segment-only transcript is exactly what the old code
  // consumed happily, and consuming it is what produced 74 seconds of drift.
  const file = writeTranscript({ segments: [{ id: 3, start: 0.2, end: 121.9, text: "the whole hook and item ten" }] });
  assert.throws(() => loadWords(file), /NarrationAlignmentV1 is missing/, "a transcript with no word timings cannot verify anything");
});

check("raw transcript shapes are rejected without a retained alignment", () => {
  const file = writeTranscript({ segments: [{ id: 7, words: [] }] });
  assert.throws(() => loadWords(file), /NarrationAlignmentV1 is missing/);
});

check("an unrecognised transcript shape does not yield timing", () => {
  assert.throws(() => loadWords(writeTranscript({ text: "just a string" })), /NarrationAlignmentV1 is missing/);
});

check("an empty transcript does not yield timing", () => {
  assert.throws(() => loadWords(writeTranscript({ segments: [] })), /NarrationAlignmentV1 is missing/);
});

check("alternate transcription shapes are not timing fallbacks", () => {
  const file = writeTranscript({ transcription: [{ tokens: [{text: "right", offsets: {from: 0, to: 500}}] }] });
  assert.throws(() => loadWords(file), /NarrationAlignmentV1 is missing/);
});

check("the hash is content-bound and stable", () => {
  const doc = { segments: [{ id: 0, words: [{ word: "a", start: 0, end: 1, confidence: 0.99 }] }] };
  assert.equal(loadWords(writeTranscript(doc, "EP900")).hash, loadWords(writeTranscript(doc, "EP900")).hash);
  const other = { segments: [{ id: 0, words: [{ word: "b", start: 0, end: 1, confidence: 0.99 }] }] };
  assert.notEqual(loadWords(writeTranscript(doc, "EP900")).hash, loadWords(writeTranscript(other, "EP900")).hash);
});

console.log("\nCUE MATCHING");

const WORDS = wordsFrom("welcome back to the show today we rank item number five the canned tuna");

check("an exact phrase resolves to the first word's start time", () => {
  const hit = findCue(WORDS, tokenize("we rank"));
  assert.equal(WORDS[hit.idx].text, "we");
  assert.equal(WORDS[hit.endIdx].text, "rank");
});

check("punctuation and case are normalised away", () => {
  assert.deepEqual(tokenize("We, Rank!"), ["we", "rank"]);
  assert.ok(findCue(WORDS, tokenize("  We,   RANK!  ")));
});

check("AN EMPTY CUE MATCHES NOTHING", () => {
  // Without the explicit guard, matched===cueTokens.length is trivially 0===0 on the first
  // iteration and an empty cue returns a bogus hit at fromIdx -- a silently mis-timed beat, which
  // is the one outcome this module exists to make impossible.
  assert.equal(findCue(WORDS, tokenize("")), null);
  assert.equal(findCue(WORDS, tokenize("   ")), null);
  assert.equal(findCue(WORDS, []), null);
});

check("one skipped transcript word inside the phrase is tolerated", () => {
  // Real transcripts insert fillers and mis-split words; a cue written from the script should still
  // land. The tolerance is exactly one, so it cannot drift into matching loosely.
  const words = wordsFrom("we are going to rank these");
  assert.ok(findCue(words, tokenize("going rank")), "one intervening word is absorbed");
});

check("two skipped words are NOT tolerated -- it fails instead of guessing", () => {
  const words = wordsFrom("we are really very going to rank these");
  assert.equal(findCue(words, tokenize("really rank")), null,
    "beyond one skip the match is a guess, and a guess is what the incident was made of");
});

check("a leading skip is not allowed -- the phrase must start where it says", () => {
  const words = wordsFrom("alpha beta gamma");
  assert.equal(findCue(words, tokenize("alpha gamma")).idx, 0, "an interior skip after a match is fine");
  assert.equal(findCue(words, tokenize("zulu beta")), null, "a phrase whose first token is absent does not match");
});

check("spoken numbers and digits are equivalent", () => {
  const words = wordsFrom("item number 5 the tuna");
  assert.ok(findCue(words, tokenize("item number five")), "'five' must find '5'");
  assert.ok(findCue(wordsFrom("item number five"), tokenize("item number 5")), "and the reverse");
});

check("the round tens are covered", () => {
  assert.ok(findCue(wordsFrom("we counted to 50"), tokenize("to fifty")));
  assert.ok(findCue(wordsFrom("we counted to 90"), tokenize("to ninety")));
});

check("possessive ASR spelling resolves without broad fuzzy matching", () => {
  assert.ok(findCue(wordsFrom("Thomas's Original English Muffins"), tokenize("Thomas' Original English Muffins")));
  assert.ok(findCue(wordsFrom("Martin's Potato Bread"), tokenize("Martin Potato Bread")));
});

check("COMPOUND numbers are deliberately NOT equivalent, and fail loudly", () => {
  // Documented limitation: equivalence is per-token, so "twenty five" (two tokens) can never equal
  // "25" (one). Pinned so it stays a KNOWN failure rather than becoming a silent near-match if the
  // matcher is ever loosened. The failure mode is a thrown, named cue error -- recoverable by
  // rewording -- not a mis-timed beat.
  assert.equal(findCue(wordsFrom("ranked at 25 overall"), tokenize("at twenty five")), null);
  assert.throws(() => resolveCue(wordsFrom("ranked at 25 overall"), "at twenty five"), /cue not found/);
});

check("search starts at fromIdx, so a later cue cannot match an earlier position", () => {
  const words = wordsFrom("the tuna is good the tuna is bad");
  const first = findCue(words, tokenize("the tuna"));
  const second = findCue(words, tokenize("the tuna"), first.endIdx + 1);
  assert.ok(second.idx > first.idx, "the second occurrence must be found, not the first again");
});

console.log("\nRESOLUTION");

check("resolveCue THROWS on a missing cue rather than returning null", () => {
  // Callers cannot accidentally treat a miss as a skip: there is no falsy return to ignore.
  assert.throws(() => resolveCue(WORDS, "this phrase is not in the transcript"), /cue not found/);
});

check("the throw quotes the cue and the time it searched from", () => {
  try { resolveCue(WORDS, "absent phrase", 5); assert.fail("should have thrown"); }
  catch (error) {
    assert.match(error.message, /"absent phrase"/);
    assert.match(error.message, /searched from t=/);
  }
});

check("the resolved start is the real word start, rounded to centiseconds", () => {
  const words = [{ text: "go", norm: "go", start: 12.3456, end: 12.9 }];
  assert.equal(resolveCue(words, "go").startSec, 12.35);
});

check("matchedWords returns the transcript's own words, for eyeballing a suspect bind", () => {
  assert.equal(resolveCue(WORDS, "we rank").matchedWords, "we rank");
});

check("ordered cues each search after the previous match", () => {
  const words = wordsFrom("intro the tuna then outro the tuna again");
  const resolved = resolveOrderedCues(words, [{ id: "a", cue: "the tuna" }, { id: "b", cue: "the tuna" }]);
  assert.equal(resolved.length, 2);
  assert.ok(resolved[1].startSec > resolved[0].startSec, "two identical cues must resolve to different positions");
});

check("a cue that only appears BEFORE the previous one is a hard failure", () => {
  // Chronological order is part of the truth check: a cue matching out of order means the cue text
  // is wrong, not that the search should keep looking.
  const words = wordsFrom("alpha beta gamma");
  assert.throws(
    () => resolveOrderedCues(words, [{ id: "a", cue: "gamma" }, { id: "b", cue: "alpha" }]),
    /cue not found/,
  );
});

console.log("\nTIME WARP");

check("zero anchors is refused", () => {
  assert.throws(() => buildWarp([]), /at least one anchor/);
  assert.throws(() => buildWarp(null), /at least one anchor/);
});

check("a single anchor maps everything to that anchor", () => {
  const warp = buildWarp([[10, 20]]);
  assert.equal(warp(0), 20);
  assert.equal(warp(10), 20);
  assert.equal(warp(999), 20);
});

check("interpolation is linear between anchors", () => {
  const warp = buildWarp([[0, 0], [10, 20]]);
  assert.equal(warp(5), 10);
  assert.equal(warp(2.5), 5);
});

check("times outside the anchor range clamp to the nearest anchor", () => {
  const warp = buildWarp([[10, 100], [20, 200]]);
  assert.equal(warp(5), 100, "before the first anchor");
  assert.equal(warp(99), 200, "after the last anchor");
});

check("anchors given out of order are sorted, not rejected", () => {
  const warp = buildWarp([[10, 20], [0, 0]]);
  assert.equal(warp(5), 10);
});

check("duplicate old-times are refused -- the mapping would be ambiguous", () => {
  assert.throws(() => buildWarp([[5, 10], [5, 20]]), /not strictly increasing/);
});

check("a backwards new-time is refused -- warping must not reorder the timeline", () => {
  // Relative ordering and spacing of already-reviewed beats is the thing the warp exists to
  // preserve. A non-monotonic anchor pair would silently swap two beats.
  assert.throws(() => buildWarp([[0, 100], [10, 50]]), /not monotonic/);
});

check("equal new-times are allowed -- a flat stretch is legitimate", () => {
  const warp = buildWarp([[0, 5], [10, 5]]);
  assert.equal(warp(5), 5);
});

removeTempDirSafe(tmpRoot);

check("en-GB ASR spellings match US script spellings; short words never collapse", () => {
  const words = "the region heat travelled with the men underground colour of the centre four".split(" ").map((text, i) => ({text, norm: norm(text), start: i}));
  assert.deepEqual(findCue(words, tokenize("Heat traveled with the men underground")), {idx: 2, endIdx: 7});
  assert.ok(findCue(words, tokenize("color of the center")), "our/or and tre/ter variants");
  assert.equal(findCue(words, tokenize("for")), null, "four is not for");
});

if (failures) {
  console.error(`\nTRANSCRIPT CUE TEST FAIL: ${failures} check(s) failed.`);
  process.exit(1);
}
console.log(`\nTRANSCRIPT CUE TEST PASS: an unresolvable cue fails loudly instead of guessing, segment-only transcripts are refused, and the warp cannot reorder a reviewed timeline.`);
