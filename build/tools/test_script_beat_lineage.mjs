#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import { scriptBeatForStoryboardBeat, itemForBeat } from "./lib/scene_bindings.mjs";
import { readItemStructure } from "./lib/item_structure.mjs";

const alpha = { id: "alpha" }, alphaLong = { id: "alpha-long" };
const context = {
  beatsById: new Map([[alpha.id, alpha], [alphaLong.id, alphaLong], ["source-alpha", { id: "source-alpha" }]]),
  structure: { byBeatId: new Map([[alpha.id, { n: 1 }], [alphaLong.id, { n: 2 }], ["source-alpha", { n: 3 }]]) },
};
const items = [{ n: 1 }, { n: 2 }, { n: 3 }];

// A. Opaque storyboard ids have no spelling relationship to their script parent.
const opaque = { id: "visual-completely-unrelated-77", scriptBeatId: "source-alpha" };
assert.equal(scriptBeatForStoryboardBeat(opaque, context).id, "source-alpha");
assert.equal(itemForBeat(opaque, items, context.structure).n, 3);

// B. Exact equality wins even when script ids collide by prefix.
const collision = { id: "alpha_unrelated_visual", scriptBeatId: "alpha-long" };
assert.equal(scriptBeatForStoryboardBeat(collision, context).id, "alpha-long");
assert.equal(itemForBeat(collision, items, context.structure).n, 2);

// C/D. Missing and unknown lineage fail closed.
assert.throws(() => scriptBeatForStoryboardBeat({ id: "visual-missing" }, context), /missing or unknown scriptBeatId/);
assert.throws(() => scriptBeatForStoryboardBeat({ id: "visual-unknown", scriptBeatId: "no-script-parent" }, context), /missing or unknown scriptBeatId/);

// E. Revision immutability is explicitly checked by the cycle before revision persistence.
const cycleSource = fs.readFileSync(new URL("./storyboard_cycle.mjs", import.meta.url), "utf8");
assert.match(cycleSource, /priorBeat\.scriptBeatId!==beat\.scriptBeatId/);

// F. Transcript sync validates lineage against the FULL script beat set, then groups only item beats.
// readItemStructure().byBeatId intentionally excludes canonical non-item beats; absence there must not
// be misreported as foreign lineage for hook/recap/outro storyboard beats.
const fullScript = [
  { id: "hook", role: "hook" },
  { id: "item-one", role: "item", itemGroup: "ranked", displayRank: 1 },
  { id: "item-one-detail", role: "item-detail", itemGroup: "ranked", displayRank: 1 },
  { id: "recap", role: "recap" },
  { id: "outro", role: "outro" },
];
const itemStructure = readItemStructure({ beats: fullScript, source: "fixture/beats.json" });
assert.equal(itemStructure.byBeatId.has("item-one"), true);
assert.equal(itemStructure.byBeatId.has("hook"), false);
assert.equal(itemStructure.byBeatId.has("recap"), false);
assert.equal(itemStructure.byBeatId.has("outro"), false);

const transcriptSyncSource = fs.readFileSync(new URL("./verify_transcript_sync.mjs", import.meta.url), "utf8");
assert.match(transcriptSyncSource, /scriptBeatIds\s*=\s*new Set\([\s\S]*?scriptBeats[\s\S]*?beat\?\.id[\s\S]*?filter\(Boolean\)[\s\S]*?\)/,
  "verify_transcript_sync must validate storyboard lineage against the full canonical script ID set");
assert.match(transcriptSyncSource, /!scriptBeatId\s*\|\|\s*!scriptBeatIds\.has\(scriptBeatId\)/,
  "verify_transcript_sync must still fail closed on missing or foreign scriptBeatId values");
assert.match(transcriptSyncSource, /return structure\.byBeatId\.get\(scriptBeatId\)\s*\|\|\s*null/,
  "verify_transcript_sync must use item structure only for item-group membership after lineage passes");
assert.doesNotMatch(transcriptSyncSource,
  /const exact\s*=\s*structure\.byBeatId\.get\(beat\.scriptBeatId\);[\s\S]{0,180}?if\s*\(!exact\)\s*errors\.push\([^\n]*missing or unknown scriptBeatId/,
  "non-item absence from structure.byBeatId must not be treated as foreign lineage");
assert.match(transcriptSyncSource, /if\s*\(!group\s*\|\|\s*!group\.length\)[\s\S]{0,180}?no storyboard beat resolved through exact scriptBeatId/,
  "item coverage must remain fail-closed");
assert.match(transcriptSyncSource, /const drift = Math\.abs\(Number\(first\.timelineStartSec\) - Number\(it\.announce\)\)/,
  "storyboard-to-transcript timing authority must remain unchanged");
console.log("script-beat lineage tests passed");
