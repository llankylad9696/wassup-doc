#!/usr/bin/env node
// ITEM STRUCTURE TEST (Phase 3.0 slice D, user decision option (b)).
//
// WHAT THIS PROVES:
//   - an episode's item set comes from explicit script metadata, and beat-id SPELLING is irrelevant
//   - the legacy ITEMS[].n encoding reproduces EP001's historical numbering as a RULE
//   - two ranked lists that each restart at 1 stay distinct and collision-free
//   - a multi-beat item anchors on its first beat and is one item, not several
//   - every way of half-declaring, duplicating or interleaving item structure fails closed
//   - an episode with no readable item structure FAILS instead of silently having zero items
//
// NO EPISODE, NO MODEL, NO SPEND. Every fixture is built in memory. The EP001 oracle is transcribed
// from `git show 5c940f4:build/data.mjs` and lives HERE, in a test, rather than as a production
// per-episode override — historical EP001 is read-only parity evidence, not something the pipeline
// carries a special case for.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { readEpisodeItemStructure, readItemStructure, legacyItemNumbers, LEGACY_GROUP_STRIDE, ItemStructureError } from "./lib/item_structure.mjs";

const beat = (id, extra = {}) => ({ id, narration: `narration for ${id}`, ...extra });
const item = (id, itemGroup, displayRank, extra = {}) => beat(id, { role: "item", itemGroup, displayRank, ...extra });
fs.mkdirSync(path.join(process.cwd(), ".tmp"), { recursive: true });

const cases = [];
const test = (name, fn) => cases.push([name, fn]);
const expectThrow = (beats, needle, what) => {
  let message = null;
  try { readItemStructure({ beats, source: "fixture" }); }
  catch (e) {
    assert.ok(e instanceof ItemStructureError, `${what}: expected ItemStructureError, got ${e.constructor.name}`);
    message = e.message;
  }
  assert.ok(message !== null, `${what}: expected a failure, got a clean read`);
  assert.ok(message.includes(needle), `${what}: message did not mention "${needle}".\n  got: ${message}`);
};

// ---------------------------------------------------------------- the EP001 historical oracle
// git show 5c940f4:build/data.mjs lines 21-33. The countdown ran n = 10..1 and the three "best
// option" picks carried n = 101, 102, 103 IN SCRIPT ORDER — while their own cues read "Best option
// number 3", "...2", "...1". So the historical module numbered the countdown by DISPLAY RANK and the
// bonus list by SEQUENCE POSITION: two different rules, each mirroring how the beat id was spelled
// (item10_ vs safe01_). That is the incoherence this decision removes, so the coherent encoding
// deliberately differs on the bonus list and this oracle records BOTH, with the divergence asserted
// rather than quietly accepted.
const EP001_HISTORICAL_N = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 101, 102, 103];
const EP001_COHERENT_N = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 103, 102, 101];

test("the legacy n encoding is one coherent rule, and diverges from EP001 only where EP001 was not", () => {
  const beats = [
    beat("hook", { role: "hook" }),
    // Deliberately opaque, historically-real ids: one of them is `ownership_structure`, which no
    // rank regex has ever been able to read, and the bonus ids count DOWN while their ranks do too.
    ...["item10_wonder_bread", "item09_natures_own", "item08_sara_lee", "item07_arnold", "item06_thomas",
      "ownership_structure", "item04_pepperidge_farm", "item03_oroweat", "item02_daves_killer_bread", "item01_martins"]
      .map((id, i) => item(id, "countdown", 10 - i)),
    beat("best_intro", { role: "section" }),
    ...["best03_ezekiel", "best02_one_degree", "best01_silver_hills"].map((id, i) => item(id, "best-options", 3 - i)),
    beat("outro", { role: "outro" }),
  ];
  const structure = readItemStructure({ beats, source: "fixture" });
  assert.deepEqual(legacyItemNumbers(structure), EP001_COHERENT_N,
    "the compatibility encoding must be ONE rule applied to the semantics, not a transcription of the old module");
  // The countdown half is byte-identical to history, which is what proves the rule is the same rule.
  assert.deepEqual(legacyItemNumbers(structure).slice(0, 10), EP001_HISTORICAL_N.slice(0, 10),
    "the countdown numbering must be unchanged — nothing about it was incoherent");
  assert.notDeepEqual(legacyItemNumbers(structure), EP001_HISTORICAL_N,
    "and the bonus list must NOT be reproduced: history numbered it by sequence while its cues rank it 3,2,1");
  assert.deepEqual(structure.groups, ["countdown", "best-options"], "group order is order of first appearance");
  // The number ON SCREEN is not the join key, and the historical record proves they differ.
  const bonus = structure.items.find((it) => it.anchorBeatId === "best03_ezekiel");
  assert.equal(bonus.displayRank, 3, 'this item carried the cue "Best option number 3." — its display rank is 3');
  assert.equal(bonus.n, 103, "its legacy join key is bookkeeping and need not equal the number it displays");
  // ownership_structure is item 5 with no override, no regex and no special case anywhere.
  assert.equal(structure.items.find((it) => it.anchorBeatId === "ownership_structure").n, 5);
});

test("beat-id spelling is irrelevant — ids are opaque", () => {
  const ranks = ["countdown", "countdown", "countdown"];
  const a = readItemStructure({ beats: ranks.map((g, i) => item(`item0${3 - i}_thing`, g, 3 - i)), source: "f" });
  const b = readItemStructure({ beats: ranks.map((g, i) => item(`x${i}`, g, 3 - i)), source: "f" });
  const c = readItemStructure({ beats: ranks.map((g, i) => item(`थ-${i}`, g, 3 - i)), source: "f" });
  assert.deepEqual(legacyItemNumbers(a), legacyItemNumbers(b), "renaming a beat must not renumber an item");
  assert.deepEqual(legacyItemNumbers(b), legacyItemNumbers(c), "a non-latin id must read exactly like any other");
});

// ---------------------------------------------------------------- the EP900 fixture shape
test("an EP900-shaped script with detail beats yields one item per rank", () => {
  const beats = [
    beat("hook", { role: "hook" }), beat("promise", { role: "promise" }),
    item("item_3", "countdown", 3), item("item_3_detail", "countdown", 3, { role: "item-detail" }),
    item("item_2", "countdown", 2), item("item_2_detail", "countdown", 2, { role: "item-detail" }),
    item("item_1", "countdown", 1), item("item_1_detail", "countdown", 1, { role: "item-detail" }),
    beat("recap", { role: "recap" }), beat("outro", { role: "outro" }),
  ];
  const s = readItemStructure({ beats, source: "fixture" });
  assert.equal(s.items.length, 3, "a detail beat continues its item; it is not a fourth item");
  assert.deepEqual(legacyItemNumbers(s), [3, 2, 1], "items are in structural script order, not sorted");
  assert.equal(s.items[0].anchorBeatId, "item_3", "the FIRST beat of the run is the announce anchor");
  assert.deepEqual(s.items[0].beatIds, ["item_3", "item_3_detail"]);
  assert.equal(s.byBeatId.get("item_3_detail").n, 3, "every beat of an item resolves to that item");
});

test("two lists may each restart at 1 without colliding", () => {
  const s = readItemStructure({
    beats: [item("a", "avoid", 1), item("b", "best", 1), item("c", "best", 2)], source: "f",
  });
  assert.deepEqual(legacyItemNumbers(s), [1, LEGACY_GROUP_STRIDE + 1, LEGACY_GROUP_STRIDE + 2]);
  assert.equal(new Set(legacyItemNumbers(s)).size, 3, "the legacy encoding is a join key and must stay a bijection");
});

// ---------------------------------------------------------------- fail-closed behaviour
test("an episode with no readable item structure FAILS instead of having zero items", () => {
  // The exact EP900 regression: itemNumberForBeat() returned undefined for every beat and the item
  // set silently became []. That must now be impossible.
  expectThrow([beat("item_3", { role: "item-ish" }), beat("outro")], "declares no items", "no structural metadata anywhere");
});

test("a beat that claims to be an item must carry its structure", () => {
  expectThrow([beat("item_3", { role: "item" }), item("x", "g", 1)],
    "carries neither itemGroup nor displayRank", "role:item with no structure");
});

test("the registered documentary profile permits narrative beats with no ranked items", () => {
  const root = fs.mkdtempSync(path.join(process.cwd(), ".tmp", "item-structure-documentary-"));
  try {
    const profileDir = path.join(root, "build", "intelligence");
    fs.mkdirSync(profileDir, { recursive: true });
    fs.writeFileSync(path.join(profileDir, "channel_profile.json"), JSON.stringify({ format_id: "documentary", channel_name: "Documentary Fixture" }));
    const structure = readEpisodeItemStructure({ root, beats: [beat("intro"), beat("chapter")], source: "fixture" });
    assert.equal(structure.itemStructureMode, "optional");
    assert.deepEqual(legacyItemNumbers(structure), []);
    assert.deepEqual([...structure.beatIds], ["intro", "chapter"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("ranked-list profiles stay strict, and explicit profile mode overrides the documentary default", () => {
  const root = fs.mkdtempSync(path.join(process.cwd(), ".tmp", "item-structure-ranked-"));
  try {
    const profileFile = path.join(root, "build", "intelligence", "channel_profile.json");
    fs.mkdirSync(path.dirname(profileFile), { recursive: true });
    fs.writeFileSync(profileFile, JSON.stringify({ format_id: "ranked-list", item_structure_mode: "required" }));
    assert.throws(() => readEpisodeItemStructure({ root, beats: [beat("intro")], source: "ranked fixture" }), /declares no items/);
    fs.writeFileSync(profileFile, JSON.stringify({ format_id: "documentary", item_structure_mode: "required" }));
    assert.throws(() => readEpisodeItemStructure({ root, beats: [beat("intro")], source: "overridden fixture" }), /declares no items/);
    fs.writeFileSync(profileFile, JSON.stringify({ format_id: "ranked-list", item_structure_mode: "optional" }));
    const explicit = readEpisodeItemStructure({ root, beats: [beat("intro")], source: "explicit itemless fixture" });
    assert.equal(explicit.itemStructureMode, "optional", "explicit profile policy works without a channel-name special case");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("optional item structure still refuses a beat declared as an item without rank metadata", () => {
  const root = fs.mkdtempSync(path.join(process.cwd(), ".tmp", "item-structure-invalid-"));
  try {
    const profileFile = path.join(root, "build", "intelligence", "channel_profile.json");
    fs.mkdirSync(path.dirname(profileFile), { recursive: true });
    fs.writeFileSync(profileFile, JSON.stringify({ item_structure_mode: "optional" }));
    assert.throws(() => readEpisodeItemStructure({ root, beats: [beat("item-a", { role: "item" })], source: "optional fixture" }), /carries neither itemGroup nor displayRank/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("half-declared structure is refused in both directions", () => {
  expectThrow([beat("x", { displayRank: 2 })], "but no itemGroup", "rank without a list");
  // null included deliberately: with a group present it is a DECLARED item whose rank is unusable,
  // which must be an error rather than a beat that quietly stops being an item.
  for (const bad of [0, -1, 2.5, "3", null, true])
    expectThrow([beat("x", { itemGroup: "g", displayRank: bad })], "not a positive integer", `displayRank ${JSON.stringify(bad)}`);
});

test("an item's beats must be consecutive", () => {
  expectThrow([item("a", "g", 2), item("b", "g", 1), item("a2", "g", 2)],
    "must be consecutive in script order", "interleaved items");
});

test("a list longer than the compatibility stride fails loudly rather than renumbering", () => {
  expectThrow([item("a", "g", LEGACY_GROUP_STRIDE)], "legacy compatibility stride", "rank at the stride");
});

test("a beat with no id is refused", () => {
  expectThrow([beat("ok", { itemGroup: "g", displayRank: 1 }), { narration: "x" }], "has no id", "missing id");
  expectThrow([], "has no beats", "empty script");
});

test("nothing in this module knows any channel's vocabulary", () => {
  // The group name is DATA. A completely different channel's lists must read identically.
  const s = readItemStructure({
    beats: [item("p", "tracks", 5), item("q", "tracks", 4), item("r", "encores", 1)], source: "f",
  });
  assert.deepEqual(legacyItemNumbers(s), [5, 4, LEGACY_GROUP_STRIDE + 1]);
  assert.deepEqual(s.groups, ["tracks", "encores"]);
});

// ---------------------------------------------------------------- runner
let failed = 0;
for (const [name, fn] of cases) {
  try { fn(); console.log(`  ✓ ${name}`); }
  catch (e) { failed++; console.error(`  ✘ ${name}\n      ${e.message}`); }
}
if (failed) { console.error(`\n✘ item structure: ${failed}/${cases.length} cases failed`); process.exit(1); }
console.log(`\n✓ item structure: ${cases.length}/${cases.length} cases passed`);
