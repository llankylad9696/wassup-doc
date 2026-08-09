#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import { scriptBeatForStoryboardBeat, itemForBeat } from "./lib/scene_bindings.mjs";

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
console.log("script-beat lineage tests passed");
