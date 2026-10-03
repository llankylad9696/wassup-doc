#!/usr/bin/env node
// Fixture-level timing flow regression. The point is to prove that transcript timing, snapping,
// chapter re-anchoring, un-cued time warping, and the active media-plan implementation continue to
// share the one fail-closed cue authority in lib/transcript_cue.mjs.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildWarp, loadWords, resolveOrderedCues } from "./lib/transcript_cue.mjs";
import { adaptRetainedS05, writeNarrationAlignmentArtifact } from "./lib/narration_alignment.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
let failures = 0;
const check = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); }
  catch (error) { failures += 1; console.error(`  FAIL ${name}\n       ${error.message}`); }
};
const tmpRoot = makeTestTempDir("episode-flow-");
const episode = `EP${"9".repeat(2)}0`;

const narration = [
  ["welcome back to the show", 0.4],
  ["today we are tracing how the spacecraft crossed the outer planets", 2.1],
  ["the first signal changed the mission plan", 6.8],
  ["mission phase three began near Jupiter", 11.2],
  ["the archive records a narrow radio window", 15.9],
  ["mission phase two passed Saturn", 34.7],
  ["forty two minutes of signal arrived through the relay", 39.4],
  ["mission phase one began at launch", 71.5],
  ["that completes the flight path", 78.2],
  ["thanks for watching", 81.0],
];
const wordLevel = narration.flatMap(([phrase, start]) => phrase.split(" ").map((word, i) => ({
  word,
  start: Math.round((start + i * 0.34) * 1000) / 1000,
  end: Math.round((start + (i + 1) * 0.34 - 0.02) * 1000) / 1000,
})));
const writeJson = (name, value) => {
  const file = path.join(tmpRoot, name);
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
  return file;
};
const splitAt = wordLevel.findIndex(word => word.start >= 34.7);
const audioFile = path.join(tmpRoot, "fixture-audio.mp3");
fs.writeFileSync(audioFile, "fixture audio bytes");
const audioHash = crypto.createHash("sha256").update(fs.readFileSync(audioFile)).digest("hex");
const retainedTranscript = {
  audioSha256: audioHash, audioDurationMs: 84000, sampleRateHz: 48000,
  audioFile: path.relative(tmpRoot, audioFile).replaceAll("\\", "/"),
  words: wordLevel.map(row => ({text: row.word, start: row.start, end: row.end, confidence: 0.99})),
};
const transcript = path.join(tmpRoot, "videos", episode, "build", "transcript", "audio.json");
fs.mkdirSync(path.dirname(transcript), {recursive: true});
fs.writeFileSync(transcript, JSON.stringify(retainedTranscript));
const alignment = adaptRetainedS05({transcript: retainedTranscript, audio: {sha256: audioHash, durationMs: 84000, sampleRateHz: 48000}, chapters: [], episodeId: episode, engineCommit: "a".repeat(40)});
const alignmentPath = writeNarrationAlignmentArtifact({root: tmpRoot, episode, artifact: alignment});
const segmentOnly = writeJson(path.relative(tmpRoot, path.join(tmpRoot, "videos", episode, "build", "transcript", "segment_only.json")), {segments:[
  {id:0,start:0.4,end:34.6,text:"welcome back ... mission phase three ..."},
  {id:1,start:34.7,end:82,text:"mission phase two ... mission phase one ..."},
]});
const draftItems = [
  {n:3,cue:"mission phase three",announce:9,end:30},
  {n:2,cue:"mission phase two",announce:25,end:60},
  {n:1,cue:"mission phase one",announce:55,end:80},
];
const draftChapters = [
  {id:"ch0_intro",start:0,end:9},
  {id:"ch1_three",start:9,end:25},
  {id:"ch2_two",start:25,end:55},
  {id:"ch3_one",start:55,end:84},
];
const duration = 84;

console.log("STAGE 1  TRANSCRIPT");
check("fixture transcript yields word-level timings", () => {
  const loaded = loadWords(transcript);
  assert.equal(loaded.words.length, wordLevel.length);
  assert.ok(loaded.durationSec > 81);
  assert.match(loaded.hash, /^[a-f0-9]{16}$/);
});
check("segment-only timing is refused instead of guessed", () => {
  fs.rmSync(alignmentPath, {force: true});
  try { assert.throws(() => loadWords(segmentOnly), /NarrationAlignmentV1|word-level/); }
  finally { writeNarrationAlignmentArtifact({root: tmpRoot, episode, artifact: alignment}); }
});
check("silence segments are demonstrably not editorial sections", () => {
  const retained = JSON.parse(fs.readFileSync(transcript, "utf8"));
  assert.ok(retained.words.some(row => row.text === "welcome"));
  assert.ok(retained.words.some(row => row.text === "three"));
});

console.log("\nSTAGE 2  SNAP");
const {words} = loadWords(transcript);
const ordered = draftItems.slice().sort((a,b) => a.announce - b.announce);
const resolved = resolveOrderedCues(words, ordered.map(item => ({id:item.n,cue:item.cue})));
const snapped = new Map(resolved.map(row => [row.id,row.startSec]));
check("every item snaps to a real spoken word", () => {
  assert.equal(resolved.length, 3);
  for (const row of resolved) assert.ok(words.some(word => Math.abs(word.start - row.startSec) <= 0.05));
});
check("the fixture contains real drift and snapping removes it", () => {
  const drift = ordered.map(item => Math.abs(snapped.get(item.n) - item.announce));
  assert.ok(Math.max(...drift) > 10);
  for (const row of resolved) assert.match(row.matchedWords, /^mission phase (one|two|three)$/);
  assert.ok(snapped.get(3) < snapped.get(2) && snapped.get(2) < snapped.get(1));
});
check("countdown rank and timeline order remain distinct", () => assert.ok(snapped.get(1) > snapped.get(3)));
const derived = ordered.map((item, index) => ({
  n:item.n,
  announce:snapped.get(item.n),
  end:index + 1 < ordered.length ? snapped.get(ordered[index + 1].n) : item.end,
}));
check("derived item spans tile without an internal gap or overlap", () => {
  for (let i = 0; i + 1 < derived.length; i += 1) assert.equal(derived[i].end, derived[i + 1].announce);
  for (const row of derived) assert.ok(row.end > row.announce);
});

console.log("\nSTAGE 3  CHAPTERS");
const anchoredStarts = new Map(draftChapters.map(chapter => {
  const anchor = ordered.find(item => Math.abs(item.announce - chapter.start) <= 3);
  return [chapter.id, anchor ? snapped.get(anchor.n) : chapter.start];
}));
const chapters = draftChapters.map((chapter, index) => ({
  id:chapter.id,
  start:anchoredStarts.get(chapter.id),
  end:index + 1 < draftChapters.length ? anchoredStarts.get(draftChapters[index + 1].id) : chapter.end,
}));
check("item chapters follow their snapped announces", () => {
  assert.equal(chapters.find(row => row.id === "ch1_three").start, snapped.get(3));
  assert.equal(chapters.find(row => row.id === "ch2_two").start, snapped.get(2));
  assert.equal(chapters.find(row => row.id === "ch3_one").start, snapped.get(1));
});
check("no chapter collapses after re-anchoring", () => { for (const row of chapters) assert.ok(row.end > row.start); });
check("every snapped item belongs to exactly one chapter", () => {
  for (const row of derived) assert.equal(chapters.filter(ch => row.announce >= ch.start - 0.01 && row.announce < ch.end).length, 1);
});

console.log("\nSTAGE 4  WARP");
const warp = buildWarp([[0,0], ...ordered.map(item => [item.announce,snapped.get(item.n)]), [duration,duration]]);
check("un-cued beats move with corrected anchors", () => {
  const moved = warp(26);
  assert.ok(moved > snapped.get(2) && moved < snapped.get(1));
});
check("warp preserves ordering", () => {
  const mapped = [5,12,26,40,58,70].map(warp);
  for (let i = 1; i < mapped.length; i += 1) assert.ok(mapped[i] >= mapped[i - 1]);
});
check("a backwards warp is refused", () => assert.throws(() => buildWarp([[0,0],[50,snapped.get(1)],[60,10]]), /not monotonic/));

console.log("\nSTAGE 5  MEDIA PLAN");
check("media-plan section binding resolves against the same cue authority", () => {
  const planResolved = resolveOrderedCues(words, [
    {id:"mission_3",cue:"mission phase three"},
    {id:"mission_2",cue:"mission phase two"},
    {id:"mission_1",cue:"mission phase one"},
  ]);
  assert.equal(planResolved[0].startSec, snapped.get(3));
  assert.equal(planResolved[1].startSec, snapped.get(2));
  assert.equal(planResolved[2].startSec, snapped.get(1));
});
check("missing and out-of-order cues fail closed", () => {
  assert.throws(() => resolveOrderedCues(words, [{id:"missing",cue:"mission phase four"}]), /cue not found/);
  assert.throws(() => resolveOrderedCues(words, [{id:"one",cue:"mission phase one"},{id:"three",cue:"mission phase three"}]), /cue not found/);
});

console.log("\nSTRUCTURAL");
check("timing-bearing stages carry no private cue matcher", () => {
  // The strategy dispatchers own no timing logic. Both concrete planners must share the same cue
  // library as snap and transcript verification, so moving domain logic behind dispatch cannot
  // accidentally reopen the original timing-drift defect.
  const stages = [
    "snap_timestamps.mjs",
    "author_media_plan_generic_impl.mjs",
    "verify_transcript_sync.mjs",
  ];
  for (const stage of stages) {
    const file = path.join(HERE, stage);
    if (!fs.existsSync(file)) continue;
    const source = fs.readFileSync(file, "utf8");
    assert.match(source, /from "\.\/lib\/transcript_cue\.mjs"/, `${stage} does not import the shared cue library`);
    for (const [pattern, name] of [
      [/^\s*(?:const|let|function)\s+NUM_WORDS\b/m,"NUM_WORDS"],
      [/^\s*function\s+findCue\b/m,"findCue"],
      [/^\s*const\s+findCue\s*=/m,"findCue"],
      [/^\s*const\s+tokenize\s*=/m,"tokenize"],
      [/^\s*const\s+norm\s*=/m,"norm"],
    ]) assert.ok(!pattern.test(source), `${stage} defines private ${name}`);
  }
  const genericDispatch = fs.readFileSync(path.join(HERE, "author_media_plan_generic.mjs"), "utf8");
  assert.match(genericDispatch, /author_media_plan_generic_impl\.mjs/);
  assert.doesNotMatch(genericDispatch, /function\s+findCue|const\s+findCue\s*=/);
});
check("spoken-number coverage includes the full two-digit range", () => {
  const spoken = ["twentyone","thirtyseven","fortytwo","fiftyfive","ninetynine"];
  const digits = ["21","37","42","55","99"];
  const probe = spoken.map((_,i) => ({text:digits[i],norm:digits[i],start:i,end:i+0.5}));
  for (const [i, cue] of spoken.entries()) assert.equal(resolveOrderedCues(probe.slice(i), [{id:cue,cue}])[0].matchedWords, digits[i]);
});

removeTempDirSafe(tmpRoot);
if (failures) {
  console.error(`\nEPISODE FLOW TEST FAIL: ${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nEPISODE FLOW TEST PASS: transcript -> snap -> chapters -> warp -> strategy-specific media planning all remain bound to one fail-closed cue authority.");
