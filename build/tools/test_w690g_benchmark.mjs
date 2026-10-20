import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {bands, parseVttWords, sentences, transcriptMetrics} from "./lib/transcript_metrics.mjs";
import {runCli} from "./competitor_benchmark.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const rollingVtt = `WEBVTT

00:00:00.000 --> 00:00:02.000
<c>What could happen</c>
<c>What could happen next?</c>

00:00:02.000 --> 00:00:03.000
<00:00:02.100><c>They</c><00:00:02.400><c>found it.</c>
`;
const parsed = parseVttWords(rollingVtt);
assert.deepEqual(parsed.map(word => word.text), ["What", "could", "happen", "next?", "They", "found", "it."], "rolling duplicate VTT lines collapse to unique words");
assert.equal(parsed[4].startMs, 2100, "inline timestamp sets the word onset");
assert.equal(sentences(parsed).length, 2, "punctuation splits the parsed transcript into sentences");
assert.equal(sentences([
  {text: "Pause", startMs: 0, endMs: 100},
  {text: "Later.", startMs: 1401, endMs: 1500},
]).length, 2, "gaps greater than twelve hundred milliseconds split sentences");

const words = [];
const addSentence = (text, startMs) => text.split(/\s+/u).forEach((token, index) => {
  const wordStart = startMs + index * 100;
  words.push({text: token, startMs: wordStart, endMs: wordStart + 80});
});
addSentence("By the end you'll know the truth.", 0);
addSentence("What happened next?", 5000);
addSentence("The 120 feet wall weighed 300 tons.", 10_000);
addSentence("Engineers built Hoover Dam.", 25_000);
addSentence("Here is why we waited.", 40_000);
addSentence("Find out what changed.", 50_000);
addSentence("A long project continued.", 70_000);
addSentence("Then it ended.", 85_000);
const metrics = transcriptMetrics({words, durationMs: 90_000, chapters: [{start_time: 0, end_time: 30}, {start_time: 30, end_time: 90}]});
assert.equal(metrics.hook.wordsFirst30s, 21, "hook word count uses the first thirty seconds");
assert.equal(metrics.hook.firstQuestionMs, 5280, "hook records the first question end time");
assert.equal(metrics.hook.promiseCount60s, 6, "hook counts the supported promise phrases in the first minute");
assert.equal(metrics.hook.specificsFirst60s, 4, "hook counts numeric and measurement specifics");
assert.equal(metrics.hook.firstNamedEntityMs, 25_200, "named entity time skips sentence-initial capitalization");
assert.equal(metrics.wpm.overall, 24.67, "overall words per minute uses transcript duration");
assert.equal(metrics.chapters.count, 2, "chapter count reflects info-json chapter rows");
assert.equal(metrics.chapters.meanMs, 45_000, "mean chapter length is measured in milliseconds");
assert.equal(metrics.openLoopsPerMin, null, "empty body window has no open-loop rate");
const bodyWords = [];
for (const [text, startMs] of [["But then the crane failed.", 130_000], ["We paused, yet nobody knew.", 140_000]]) {
  text.split(/\s+/u).forEach((token, index) => bodyWords.push({text: token, startMs: startMs + index * 100, endMs: startMs + index * 100 + 80}));
}
assert.equal(transcriptMetrics({words: bodyWords, durationMs: 240_000}).openLoopsPerMin, 2, "body open-loop phrases are counted per body minute");

assert.deepEqual(bands([0, 10, 20, 30]), {n: 4, p25: 7.5, p50: 15, p75: 22.5}, "bands interpolation on four values is linear");
assert.deepEqual(bands([2, 4]), {n: 2, p25: null, p50: null, p75: null}, "bands with fewer than three samples keep null quartiles");

const tempDir = makeTestTempDir("w690g-benchmark");
try {
  const engineeringDir = path.join(tempDir, "research", "channels", "engineering-megaprojects");
  const benchmarkDir = path.join(engineeringDir, "benchmark");
  const rawDir = path.join(benchmarkDir, "raw", "fixture-video");
  fs.mkdirSync(rawDir, {recursive: true});
  const competitorSetPath = path.join(benchmarkDir, "competitor_set.json");
  fs.writeFileSync(competitorSetPath, JSON.stringify({videos: [{id: "fixture-video", title: "Fixture title", views: 1000, dur: 90}]}));
  fs.writeFileSync(path.join(engineeringDir, "visual_measurements.json"), JSON.stringify({aggregate: {
    hook_0_30s: {cutsPerMinute: {p25: 1, median: 2, p75: 3, n: 9}},
    build_30_120s: {cutsPerMinute: {p25: 4, median: 5, p75: 6, n: 9}},
    body: {cutsPerMinute: {p25: 7, median: 8, p75: 9, n: 9}},
    final_60s: {cutsPerMinute: {p25: 10, median: 11, p75: 12, n: 9}},
  }}));
  fs.writeFileSync(path.join(rawDir, "fixture-video.info.json"), JSON.stringify({title: "Fixture title", view_count: 1000, duration: 90, chapters: []}));
  fs.writeFileSync(path.join(rawDir, "fixture-video.en.vtt"), rollingVtt);
  let ytDlpCalled = false;
  const originalLog = console.log;
  console.log = () => {};
  let benchmark;
  try {
    benchmark = runCli(["--set", competitorSetPath, "--out", benchmarkDir], {
      ytDlpRunner: () => { ytDlpCalled = true; throw new Error("cache unexpectedly missed"); },
      now: () => new Date("2026-10-20T00:00:00.000Z"),
    });
  } finally {
    console.log = originalLog;
  }
  assert.equal(ytDlpCalled, false, "CLI raw cache is reused without calling yt-dlp");
  assert.equal(benchmark.videos[0].status, "ok", "cached subtitle and info files produce a measured video");
  assert.equal(JSON.parse(fs.readFileSync(path.join(benchmarkDir, "benchmark.json"), "utf8")).schemaVersion, "BenchmarkV1", "CLI writes BenchmarkV1 output");
  assert.equal(benchmark.cutCadence.hook_0_30s.source, "W49-VISCOMP", "cut cadence preserves visual source provenance");
} finally {
  removeTempDirSafe(tempDir);
}

// YouTube auto-caption rolling format: each cue repeats the prior line and carries new words with inline timestamps (2026-10-20:
// counting repeats tripled word counts).
{
  const auto = ["WEBVTT", "Kind: captions", "", "00:00:00.000 --> 00:00:02.000", "the dam<00:00:00.500><c> rose</c><00:00:01.000><c> fast</c>", "",
    "00:00:02.000 --> 00:00:02.010", "the dam rose fast", "", "00:00:02.010 --> 00:00:04.000", "the dam rose fast",
    "and<00:00:02.500><c> workers</c><00:00:03.000><c> died</c>", ""].join("\n");
  assert.deepEqual(parseVttWords(auto).map(word => word.text.toLowerCase()), ["the", "dam", "rose", "fast", "and", "workers", "died"],
    "auto captions keep only each cue's newly timed words");
}
console.log("W690g transcript benchmark tests passed");
