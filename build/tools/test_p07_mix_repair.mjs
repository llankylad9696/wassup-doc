import assert from "node:assert/strict";
import {mixViolationScore, planVisualMixRepair} from "./lib/p07_mix_repair.mjs";

// Six shots of one real still; the editor put a designed scene on four of them against a 50% designed ceiling.
const registry = {treatments: [
  {id: "still-motion", category: "other", varietyExempt: true},
  {id: "designed-scene", category: "designed", varietyExempt: true},
  {id: "parallax-zoom", category: "other"},
]};
const candidates = [{candidateId: "c-still", mediaType: "image"}];
const beats = Array.from({length: 6}, (_, index) => ({beatId: `b${index}`, wordStartMs: index * 1000, wordEndMs: index * 1000 + 900, candidateId: "c-still", treatmentId: index < 4 ? "designed-scene" : "still-motion", opportunityIds: [`o${index}`]}));
const unitOptions = new Map(beats.map(row => [`${row.beatId}@${row.wordStartMs}`, [{candidateId: "c-still", treatmentId: "designed-scene"}, {candidateId: "c-still", treatmentId: "still-motion"}]]));
const targets = {minimumRealVisualShare: 0, minimumMovingFootageShare: 0, maximumDesignedShare: 0.5, maximumGeneratedShare: 1};
const repair = planVisualMixRepair({allocation: {beats}, unitOptions, candidates, registry, targets});
assert.equal(repair.ok, true, "the planner reaches the designed ceiling from offered options");
assert.equal(repair.swaps.length, 1, "with the fewest swaps (4 designed of 6 -> 3)");
assert.deepEqual([repair.swaps[0].from.treatmentId, repair.swaps[0].to.treatmentId], ["designed-scene", "still-motion"]);
assert.ok(repair.swaps[0].to.parameterOptions.length, "a still-motion swap names its camera move");

const blocked = planVisualMixRepair({allocation: {beats}, unitOptions, candidates, registry, targets, varietyViolations: rows => rows.filter(row => row.treatmentId === "still-motion").length});
assert.equal(blocked.ok, false, "a swap that adds a storyboard variety violation is never proposed");
assert.equal(blocked.swaps.length, 0);
const offeredOnly = planVisualMixRepair({allocation: {beats}, unitOptions: new Map(), candidates, registry, targets});
assert.equal(offeredOnly.swaps.length, 0, "only options P07 offered for that shot are used");
assert.ok(mixViolationScore([{key: "maximumDesignedShare", actual: 0.6, target: 0.5}]) > mixViolationScore([{key: "maximumDesignedShare", actual: 0.55, target: 0.5}]));
console.log("test_p07_mix_repair: PASS (fewest swaps, offered options only, never adds variety violations)");
