#!/usr/bin/env node
// FIXTURE-EPISODE FLOW TEST (2026-08-07, Phase 2.5, final item).
//
// WHAT THIS COVERS THAT THE PER-MODULE TESTS DO NOT. test_transcript_cue.mjs proves the cue
// matcher is correct in isolation. This test proves the STAGES COMPOSE: that a transcript flows
// through cue resolution into snapped item timings, into re-anchored chapter boundaries, into a
// warped SPECIAL/RECAP block, and into the media plan's section binding -- all against ONE shared
// implementation, with the drift the fixture deliberately carries actually removed by the end.
//
// WHY A FIXTURE AND NOT A SUBPROCESS RUN. snap_timestamps.mjs and author_media_plan's entrypoints
// are gated: each calls verifyGateIntegrity, which requires a declared production mode, a pinned
// 195-file manifest and a live stage capability bound to the wrapper's pid. Spawning them for a
// test would mean either copying that whole surface into a temp root or running them against the
// live build/ directory -- and the second would let a failed test leave build/data.mjs and
// build/snap_report.json rewritten. Neither is worth it. What is worth testing is the timing
// logic, and that now lives in lib/transcript_cue.mjs, which both stages import. This test drives
// that library through the exact sequence the two stages drive it through, and separately asserts
// (statically, below) that neither stage has grown a private copy to diverge with again.
//
// THE ONE THING THIS DOES NOT COVER, stated plainly: the stages' own file I/O and source-patching
// (snap's line-based data.mjs rewriter, the media plan's JSON emit). Those are exercised by the
// Phase 2 exit gate -- a real `npm run gen` on a real episode -- not here.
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

// ── The fixture episode ───────────────────────────────────────────────────────
// Shaped like the incident: the narration runs continuously with no pause between the hook and the
// first item, so a silence-based transcriber emits ONE long segment covering both. The drafted
// times in DRAFT_ITEMS below are what a writer estimates from reading the script -- and they are
// wrong, increasingly so as the episode runs, exactly as they were on the episode that produced
// the 74-second drift.
const NARRATION = [
  // [spoken text, start seconds]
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
// Expand into word-level timings, spacing words evenly inside each phrase.
const buildWords = () => {
  const out = [];
  for (const [phrase, start] of NARRATION) {
    const parts = phrase.split(" ");
    const per = 0.34;
    parts.forEach((word, i) => {
      out.push({ word, start: Math.round((start + i * per) * 1000) / 1000, end: Math.round((start + (i + 1) * per - 0.02) * 1000) / 1000 });
    });
  }
  return out;
};
const wordLevel = buildWords();

const writeJson = (name, doc) => {
  const file = path.join(tmpRoot, name);
  fs.writeFileSync(file, JSON.stringify(doc, null, 2));
  return file;
};
// One segment for the hook+item-3 run (the incident's shape), then the rest.
const splitAt = wordLevel.findIndex(w => w.start >= 34.7);
const TRANSCRIPT = writeJson("transcript.json", {
  segments: [
    { id: 0, words: wordLevel.slice(0, splitAt) },
    { id: 1, words: wordLevel.slice(splitAt) },
  ],
});
// The same recording as a transcriber that emitted no word timings would give it.
const SEGMENT_ONLY = writeJson("segment_only.json", {
  segments: [
    { id: 0, start: 0.4, end: 34.6, text: "welcome back ... item number three the canned tuna ..." },
    { id: 1, start: 34.7, end: 82.0, text: "item number two ... item number one ..." },
  ],
});

// data.mjs-shaped inputs. `announce` values are the writer's estimates and are deliberately wrong.
const DRAFT_ITEMS = [
  { n: 3, cue: "item number three", announce: 9.0, src: 12.0, end: 30.0 },
  { n: 2, cue: "item number two", announce: 25.0, src: 30.0, end: 60.0 },
  { n: 1, cue: "item number one", announce: 55.0, src: 60.0, end: 80.0 },
];
const DRAFT_CHAPTERS = [
  { id: "ch0_intro", start: 0, end: 9.0 },
  { id: "ch1_three", start: 9.0, end: 25.0 },
  { id: "ch2_two", start: 25.0, end: 55.0 },
  { id: "ch3_one", start: 55.0, end: 84.0 },
];
const DURATION = 84.0;

// ── Stage 1: transcript -> words ──────────────────────────────────────────────
console.log("STAGE 1  TRANSCRIPT");

check("the fixture transcript yields word-level timings", () => {
  const { words, durationSec, hash } = loadWords(TRANSCRIPT);
  assert.equal(words.length, wordLevel.length);
  assert.ok(durationSec > 81, `expected the episode to run past 81s, got ${durationSec}`);
  assert.match(hash, /^[a-f0-9]{16}$/);
});

check("THE INCIDENT'S INPUT IS REFUSED AT THE DOOR", () => {
  // A segment-only transcript is what the original code consumed happily. The flow must not start.
  assert.throws(() => loadWords(SEGMENT_ONLY), /word-level/);
});

check("segment boundaries are NOT section boundaries -- the fixture proves it", () => {
  // Segment 0 spans the hook AND item 3, so segment[i].start could never have located item 3.
  const { segments } = JSON.parse(fs.readFileSync(TRANSCRIPT, "utf8"));
  assert.equal(segments.length, 2, "two segments for three items -- there is no index that maps");
  const seg0 = segments[0].words;
  assert.ok(seg0.some(w => w.word === "welcome"), "segment 0 holds the hook");
  assert.ok(seg0.some(w => w.word === "three"), "and item three, in the same segment");
});

// ── Stage 2: words -> snapped item timings (what snap_timestamps.mjs computes) ─
console.log("\nSTAGE 2  SNAP");

const { words } = loadWords(TRANSCRIPT);
const itemsSorted = DRAFT_ITEMS.slice().sort((a, b) => a.announce - b.announce);
const resolved = resolveOrderedCues(words, itemsSorted.map(it => ({ id: it.n, cue: it.cue })));
const snapped = new Map(resolved.map(r => [r.id, { announce: r.startSec }]));

check("every drafted item resolves to a real spoken word start", () => {
  assert.equal(resolved.length, 3);
  for (const r of resolved) {
    assert.ok(words.some(w => Math.abs(w.start - r.startSec) <= 0.05),
      `item ${r.id} announce ${r.startSec}s is not within 0.05s of any word start`);
  }
});

check("THE DRIFT THE FIXTURE CARRIES IS ACTUALLY REMOVED", () => {
  // This is the assertion the whole test exists for. The drafted announces are wrong by a growing
  // margin; after the flow, each item sits on the syllable the host actually says.
  const drift = itemsSorted.map(it => Math.abs(snapped.get(it.n).announce - it.announce));
  assert.ok(Math.max(...drift) > 10, `the fixture must carry real drift to be worth correcting (max ${Math.max(...drift)}s)`);
  for (const r of resolved) assert.match(r.matchedWords, /^item number (one|two|three)$/);
  assert.ok(snapped.get(3).announce < snapped.get(2).announce, "items stay in order");
  assert.ok(snapped.get(2).announce < snapped.get(1).announce);
});

check("the countdown reads DOWN while time runs UP, and the flow does not confuse the two", () => {
  // Item 1 is announced LAST. A flow that sorted by item number instead of by time would bind
  // item 1's visual to item 3's narration -- silently, and on every episode of a ranked list.
  assert.ok(snapped.get(1).announce > snapped.get(3).announce);
});

// end = next announce; last item runs to its chapter end (snap's derivation)
const derived = itemsSorted.map((it, i) => {
  const s = snapped.get(it.n);
  const next = i + 1 < itemsSorted.length ? snapped.get(itemsSorted[i + 1].n).announce : null;
  const ch = DRAFT_CHAPTERS.find(c => s.announce >= c.start && s.announce < c.end);
  return { n: it.n, announce: s.announce, end: next ?? Math.round((ch?.end ?? it.end) * 100) / 100 };
});

check("derived item spans tile the timeline without gap or overlap", () => {
  for (let i = 0; i + 1 < derived.length; i++) {
    assert.equal(derived[i].end, derived[i + 1].announce,
      `item ${derived[i].n} ends at ${derived[i].end}s but item ${derived[i + 1].n} starts at ${derived[i + 1].announce}s`);
  }
  for (const d of derived) assert.ok(d.end > d.announce, `item ${d.n} has a non-positive span`);
});

// ── Stage 3: chapter re-anchoring ─────────────────────────────────────────────
console.log("\nSTAGE 3  CHAPTERS");

const newStart = new Map();
for (const ch of DRAFT_CHAPTERS) {
  const anchor = itemsSorted.find(it => Math.abs(it.announce - ch.start) <= 3);
  newStart.set(ch.id, anchor ? snapped.get(anchor.n).announce : ch.start);
}
const chFinal = DRAFT_CHAPTERS.map((ch, i) => ({
  id: ch.id,
  start: newStart.get(ch.id),
  end: i + 1 < DRAFT_CHAPTERS.length ? newStart.get(DRAFT_CHAPTERS[i + 1].id) : ch.end,
}));

check("chapters drafted to open on an item follow that item's snapped announce", () => {
  assert.equal(chFinal.find(c => c.id === "ch1_three").start, snapped.get(3).announce);
  assert.equal(chFinal.find(c => c.id === "ch2_two").start, snapped.get(2).announce);
  assert.equal(chFinal.find(c => c.id === "ch3_one").start, snapped.get(1).announce);
});

check("no chapter collapses or inverts after re-anchoring", () => {
  for (const ch of chFinal) assert.ok(ch.end > ch.start, `chapter ${ch.id} collapsed (${ch.start} >= ${ch.end})`);
});

check("every snapped item lands inside exactly one chapter", () => {
  for (const d of derived) {
    const holding = chFinal.filter(c => d.announce >= c.start - 0.01 && d.announce < c.end);
    assert.equal(holding.length, 1, `item ${d.n} at ${d.announce}s is held by ${holding.length} chapters`);
  }
});

// ── Stage 4: the SPECIAL/RECAP time warp ──────────────────────────────────────
console.log("\nSTAGE 4  WARP");

const warp = buildWarp([[0, 0], ...itemsSorted.map(it => [it.announce, snapped.get(it.n).announce]), [DURATION, DURATION]]);

check("the warp carries un-cued beats along with the corrected anchors", () => {
  // A recap card drafted just after item 2 must move with item 2, not stay at its stale time.
  const draftedJustAfterItem2 = 26.0;
  const moved = warp(draftedJustAfterItem2);
  assert.ok(moved > snapped.get(2).announce, `a beat after item 2's announce must land after it (got ${moved})`);
  assert.ok(moved < snapped.get(1).announce, "and before item 1's");
});

check("the warp preserves ordering of already-reviewed beats", () => {
  const drafted = [5, 12, 26, 40, 58, 70];
  const mapped = drafted.map(warp);
  for (let i = 1; i < mapped.length; i++) {
    assert.ok(mapped[i] >= mapped[i - 1], `warp reordered ${drafted[i - 1]}s and ${drafted[i]}s`);
  }
});

check("A WARP THAT CANNOT BE ANCHORED THROWS instead of interpolating nonsense", () => {
  // A DURATION below the last item's snapped announce makes the final anchor go backwards. The
  // private copy this replaced in snap_timestamps.mjs interpolated through it silently.
  assert.throws(
    () => buildWarp([[0, 0], [50, snapped.get(1).announce], [60, 10]]),
    /not monotonic/,
  );
});

// ── Stage 5: media-plan section binding ───────────────────────────────────────
console.log("\nSTAGE 5  MEDIA PLAN");

check("the media plan binds its sections with the SAME resolver the snap stage used", () => {
  // author_grocery_media_plan.mjs calls loadWords + resolveOrderedCues on the same transcript.
  // Binding must be byte-identical to the snap stage's, or the plan and data.mjs disagree about
  // when a beat happens -- which is the incident, arriving by a different route.
  const planSections = [
    { section: "item_3", cue: "item number three" },
    { section: "item_2", cue: "item number two" },
    { section: "item_1", cue: "item number one" },
  ];
  const planResolved = resolveOrderedCues(words, planSections.map(s => ({ id: s.section, cue: s.cue })));
  assert.equal(planResolved[0].startSec, snapped.get(3).announce);
  assert.equal(planResolved[1].startSec, snapped.get(2).announce);
  assert.equal(planResolved[2].startSec, snapped.get(1).announce);
});

check("a plan section whose cue is not spoken FAILS the whole plan", () => {
  assert.throws(
    () => resolveOrderedCues(words, [{ id: "item_4", cue: "item number four" }]),
    /cue not found/,
  );
});

check("a plan section cued out of order FAILS rather than searching backwards", () => {
  assert.throws(
    () => resolveOrderedCues(words, [
      { id: "item_1", cue: "item number one" },
      { id: "item_3", cue: "item number three" },
    ]),
    /cue not found/,
  );
});

// ── Structural: the shared implementation must stay shared ────────────────────
console.log("\nSTRUCTURAL");

check("the flow's stages carry NO private copy of the cue matcher", () => {
  // The whole flow above is only meaningful if the stages actually run this library. Until
  // 2026-08-07 snap_timestamps.mjs did not -- it had its own norm, tokenize, findCue, number table
  // and warp, and they had diverged. This check is what stops that from returning.
  const stages = ["snap_timestamps.mjs", "author_grocery_media_plan.mjs", "verify_transcript_sync.mjs"];
  for (const stage of stages) {
    const file = path.join(HERE, stage);
    if (!fs.existsSync(file)) continue; // renamed in a later phase; absence is not a private copy
    const source = fs.readFileSync(file, "utf8");
    assert.match(source, /from "\.\/lib\/transcript_cue\.mjs"/,
      `${stage} does not import the shared cue library`);
    // Comments legitimately discuss these names, so match definitions only.
    const redefinitions = [
      [/^\s*(?:const|let|function)\s+NUM_WORDS\b/m, "NUM_WORDS"],
      [/^\s*function\s+findCue\b/m, "findCue"],
      [/^\s*const\s+findCue\s*=/m, "findCue"],
      [/^\s*const\s+tokenize\s*=/m, "tokenize"],
      [/^\s*const\s+norm\s*=/m, "norm"],
    ];
    for (const [pattern, name] of redefinitions) {
      assert.ok(!pattern.test(source), `${stage} defines its own ${name} instead of importing it`);
    }
  }
});

check("the cue library's spoken-number table covers the full hyphenated range", () => {
  // snap's private table had twentyone..twentyfive and stopped; this one is generated, so a
  // channel counting to any two-digit rank resolves.
  const spoken = ["twentyone", "thirtyseven", "fortytwo", "fiftyfive", "ninetynine"];
  const digits = ["21", "37", "42", "55", "99"];
  const probe = spoken.map((text, i) => ({ text: digits[i], norm: digits[i], start: i, end: i + 0.5 }));
  for (const [i, word] of spoken.entries()) {
    const hit = resolveOrderedCues(probe.slice(i), [{ id: word, cue: word }]);
    assert.equal(hit[0].matchedWords, digits[i], `"${word}" must resolve against "${digits[i]}"`);
  }
});

fs.rmSync(tmpRoot, { recursive: true, force: true });

if (failures) {
  console.error(`\nEPISODE FLOW TEST FAIL: ${failures} check(s) failed.`);
  process.exit(1);
}
console.log(`\nEPISODE FLOW TEST PASS: a fixture episode carrying real drift flows transcript -> snap -> chapters -> warp -> media plan against one shared resolver, and the drift is gone by the end.`);
