import assert from "node:assert/strict";
import { inspectTransitionAccentMarkup } from "./lib/transition_accent_audit.mjs";

const allowed = ["radialblur", "lightleak"];
const clean = inspectTransitionAccentMarkup(`<div id="accent-radialblur"></div><div id="accent-lightleak"></div><script>tl.fromTo('#accent-radialblur',{},{}) ; tl.fromTo("#accent-lightleak",{},{}) ; tl.fromTo('#accent-radialblur',{},{})</script>`, { allowedKinds: allowed });
assert.deepEqual(clean.counts, { radialblur: 2, lightleak: 1 });
assert.deepEqual(clean.unknownKinds, []);
assert.equal(clean.forbiddenWhipPattern, false);
assert.equal(Object.values(clean.counts).reduce((sum, count) => sum + count, 0), 3);

const unknown = inspectTransitionAccentMarkup("<div id='accent-glitch'></div><script>tl.fromTo('#accent-glitch',{},{})</script>", { allowedKinds: allowed });
assert.deepEqual(unknown.unknownKinds, ["glitch"]);

const whip = inspectTransitionAccentMarkup("tl.fromTo('#panel',{x:-140},{x:0,duration:0.22,ease:'power4.out'})", { allowedKinds: allowed });
assert.equal(whip.forbiddenWhipPattern, true);
console.log("transition accent audit tests PASS");
