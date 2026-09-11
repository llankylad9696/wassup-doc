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

// G. Semantic-frame extraction must validate lineage against the FULL script beat set, then
// use item structure only for item timing. Canonical non-item beats (hook/recap/outro) are absent
// from readItemStructure().byBeatId by design and must fall through to cue/locked-timeline anchoring.
const semanticCoreSource = fs.readFileSync(new URL("./audit_semantic_frames_core.mjs", import.meta.url), "utf8");
assert.match(semanticCoreSource, /scriptBeatIds\s*=\s*new Set\([\s\S]*?scriptBeats[\s\S]*?beat\?\.id[\s\S]*?filter\(Boolean\)[\s\S]*?\)/,
  "semantic-frame extraction must validate storyboard lineage against the full canonical script ID set");
assert.match(semanticCoreSource, /typeof scriptBeatId\s*!==\s*["\']string["\']\s*\|\|\s*!scriptBeatIds\.has\(scriptBeatId\)/,
  "semantic-frame extraction must still fail closed on non-string, missing, or foreign scriptBeatId values");
assert.match(semanticCoreSource, /return structure\.byBeatId\.get\(scriptBeatId\)\s*\|\|\s*null/,
  "semantic-frame extraction must use item structure only for item timing after lineage passes");
assert.doesNotMatch(semanticCoreSource,
  /const exact\s*=\s*structure\.byBeatId\.get\(beat\.scriptBeatId\);[\s\S]{0,180}?if\s*\(!exact\)\s*throw new Error\([^\n]*missing or unknown scriptBeatId/,
  "valid non-item script beats must not be rejected merely because item structure omits them");

// H. gen.mjs must consume the same first-class scriptBeatId/item structure as the rest of S21-S23.
// Opaque allocation ids such as source_pass_shot001_historical are valid current storyboard ids;
// renderer membership must never be recovered from old itemNN_/safeNN_ spelling. This repair is
// deliberately identity-only: the existing stock/non-stock renderer split remains unchanged.
const genSource = fs.readFileSync(new URL("../gen.mjs", import.meta.url), "utf8");
assert.match(genSource, /readItemStructure/,
  "gen must use the canonical first-class item-structure resolver");
assert.match(genSource, /SCRIPT_BEAT_IDS\s*=\s*new Set\([\s\S]*?SCRIPT_BEATS[\s\S]*?beat\?\.id[\s\S]*?filter\(Boolean\)/,
  "gen must retain the full canonical script id set for storyboard lineage validation");
assert.match(genSource, /ITEM_STRUCTURE\.byBeatId\.get\(scriptBeatId\)/,
  "gen must join item storyboard beats through exact scriptBeatId structure");
assert.doesNotMatch(genSource, /\^item\(\\d\+\)_|\^safe\(\\d\+\)_/,
  "gen must not infer item identity from storyboard beat-id spelling");
assert.match(genSource, /filter\(b\s*=>\s*b\.media\?\.source\s*!==\s*["']stock["']\)/,
  "the existing stock/non-stock renderer split must remain unchanged in this identity repair");
assert.match(genSource, /no non-stock item beats/,
  "the existing no-non-stock-beat fail-closed invariant must remain unchanged in this identity repair");
console.log("script-beat lineage tests passed");
