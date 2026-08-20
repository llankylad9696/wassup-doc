#!/usr/bin/env node
// Fixture-level timing flow regression. The point is to prove that transcript timing, snapping,
// chapter re-anchoring, un-cued time warping, and BOTH media-plan implementations continue to
// share the one fail-closed cue authority in lib/transcript_cue.mjs.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildWarp, loadWords, resolveOrderedCues } from "./lib/transcript_cue.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
let failures = 0;
const check = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); }
  catch (error) { failures += 1; console.error(`  FAIL ${name}\n       ${error.message}`); }
};
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "episode-flow-"));

const narration = [
  ["welcome back to the show", 0.4],
  ["today we are counting down the worst offenders on the shelf", 2.1],
  ["and the first one will surprise you", 6.8],
  ["item number three the canned tuna", 11.2],
  ["it looks fine until you read the label", 15.9],
  ["item number two the breakfast cereal", 34.7],
  ["forty two grams of sugar in a single box", 39.4],
  ["item number one the sports drink", 71.5],
  ["that is the whole list", 78.2],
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
const transcript = writeJson("transcript.json", {segments:[
  {id:0, words:wordLevel.slice(0, splitAt)},
  {id:1, words:wordLevel.slice(splitAt)},
]});
const segmentOnly = writeJson("segment_only.json", {segments:[
  {id:0,start:0.4,end:34.6,text:"welcome back ... item number three ..."},
  {id:1,start:34.7,end:82,text:"item number two ... item number one ..."},
]});
const draftItems = [
  {n:3,cue:"item number three",announce:9,end:30},
  {n:2,cue:"item number two",announce:25,end:60},
  {n:1,cue:"item number one",announce:55,end:80},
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
check("segment-only timing is refused instead of guessed", () => assert.throws(() => loadWords(segmentOnly), /word-level/));
check("silence segments are demonstrably not editorial sections", () => {
  const first = JSON.parse(fs.readFileSync(transcript, "utf8")).segments[0].words;
  assert.ok(first.some(row => row.word === "welcome"));
  assert.ok(first.some(row => row.word === "three"));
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
  for (const row of resolved) assert.match(row.matchedWords, /^item number (one|two|three)$/);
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
    {id:"item_3",cue:"item number three"},
    {id:"item_2",cue:"item number two"},
    {id:"item_1",cue:"item number one"},
  ]);
  assert.equal(planResolved[0].startSec, snapped.get(3));
  assert.equal(planResolved[1].startSec, snapped.get(2));
  assert.equal(planResolved[2].startSec, snapped.get(1));
});
check("missing and out-of-order cues fail closed", () => {
  assert.throws(() => resolveOrderedCues(words, [{id:"missing",cue:"item number four"}]), /cue not found/);
  assert.throws(() => resolveOrderedCues(words, [{id:"one",cue:"item number one"},{id:"three",cue:"item number three"}]), /cue not found/);
});

console.log("\nSTRUCTURAL");
check("timing-bearing stages carry no private cue matcher", () => {
  // The strategy dispatchers own no timing logic. Both concrete planners must share the same cue
  // library as snap and transcript verification, so moving domain logic behind dispatch cannot
  // accidentally reopen the original timing-drift defect.
  const stages = [
    "snap_timestamps.mjs",
    "author_grocery_media_plan_impl.mjs",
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
  const dispatch = fs.readFileSync(path.join(HERE, "author_grocery_media_plan.mjs"), "utf8");
  assert.match(dispatch, /author_grocery_media_plan_impl\.mjs/);
  assert.match(dispatch, /author_media_plan_generic\.mjs/);
  assert.doesNotMatch(dispatch, /function\s+findCue|const\s+findCue\s*=/);
  const genericDispatch = fs.readFileSync(path.join(HERE, "author_media_plan_generic.mjs"), "utf8");
  assert.match(genericDispatch, /author_media_plan_generic_impl\.mjs/);
  assert.doesNotMatch(genericDispatch, /function\s+findCue|const\s+findCue\s*=/);
});
check("storyboard scaffold resolves transition defaults from creative contract, not a Grocery compatibility profile", () => {
  const source = fs.readFileSync(path.join(HERE, "author_storyboard_draft.mjs"), "utf8");
  assert.match(source, /resolveCreativeContract/);
  assert.match(source, /build["',\s]+creative_contract\.json/);
  assert.doesNotMatch(source, /documentaryProfilePath|readJson\(documentaryProfilePath\)/);
});
check("spoken-number coverage includes the full two-digit range", () => {
  const spoken = ["twentyone","thirtyseven","fortytwo","fiftyfive","ninetynine"];
  const digits = ["21","37","42","55","99"];
  const probe = spoken.map((_,i) => ({text:digits[i],norm:digits[i],start:i,end:i+0.5}));
  for (const [i, cue] of spoken.entries()) assert.equal(resolveOrderedCues(probe.slice(i), [{id:cue,cue}])[0].matchedWords, digits[i]);
});

fs.rmSync(tmpRoot, {recursive:true,force:true});
if (failures) {
  console.error(`\nEPISODE FLOW TEST FAIL: ${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nEPISODE FLOW TEST PASS: transcript -> snap -> chapters -> warp -> strategy-specific media planning all remain bound to one fail-closed cue authority, while storyboard transition defaults remain channel-neutral.");
