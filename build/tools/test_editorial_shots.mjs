#!/usr/bin/env node
// W710 part D / W711 editorial fixture corpus: whole-timeline expectations for hold-or-cut, not only per-candidate acceptance.
import test from "node:test";
import assert from "node:assert/strict";
import {buildEditorialShots, buildHoldContext, continueHeldShots, heldUnits, holdBreak, HOLD_PROMPT_TEXT, loadEditorialHoldPolicy} from "./lib/editorial_shots.mjs";
import {evaluateStoryboardVariety, VARIETY_LIMITS} from "./lib/storyboard_variety.mjs";

const policy = loadEditorialHoldPolicy();
const requirement = (id, startMs, endMs, extra = {}) => ({opportunityId: id, chapterId: "ch-1", timing: {startMs, endMs}, visualPlan: {visualRole: "archival", era: {fromYear: 1931}}, context: {entities: [{name: "Hoover Dam"}]}, ...extra});
const row = (beatId, wordStartMs, wordEndMs, candidateId, extra = {}) => ({beatId, wordStartMs, wordEndMs, candidateId, treatmentId: "video", opportunityIds: [`op-${beatId}`], rationale: "Hold the construction film over the workforce line.", fallbackChain: [], parameterOptions: [], ...extra});
const candidates = [
  {candidateId: "film", mediaType: "video", technical: {durationMs: 60000}, rights: {license: "public-domain"}},
  {candidateId: "short", mediaType: "video", technical: {durationMs: 5000}, rights: {license: "public-domain"}},
  {candidateId: "photo", mediaType: "image", technical: {}, rights: {license: "public-domain"}},
  {candidateId: "newsreel", mediaType: "video", technical: {durationMs: 60000}, rights: {license: "fair-use-transformative-excerpt"}},
];
const requirements = [requirement("op-a", 0, 3000), requirement("op-b", 3000, 6000), requirement("op-c", 6000, 9000), requirement("op-d", 9000, 12000),
  // A new subject (a named person) breaks the section: footage of the dam never covers the beat introducing him.
  requirement("op-e", 12000, 15000, {context: {entities: [{name: "Frank Crowe"}]}, visualPlan: {visualRole: "person", era: {fromYear: 1931}}})];
const holds = buildHoldContext({candidates, requirements});

test("one continuous film held across three beats is one shot (the Hoover Dam example)", () => {
  const rows = [row("a", 0, 3000, "film"), row("b", 3000, 6000, "film"), row("c", 6000, 8000, "film")];
  const shots = buildEditorialShots(rows, holds);
  assert.equal(shots.length, 1);
  assert.deepEqual(shots[0].coveredBeatIds, ["a", "b", "c"]);
  assert.deepEqual(shots[0].holdOffsets, {"a@0": 0, "b@3000": 3000, "c@6000": 6000});
  assert.equal(shots[0].cutReason, "first-shot");
  assert.deepEqual([...heldUnits(shots).keys()], ["b@3000", "c@6000"]);
});

test("cut reasons: hold limit, section change, stills, fair use, clip end, settings, gaps", () => {
  assert.equal(holdBreak(row("a", 0, 3000, "film"), row("b", 3000, 6000, "film"), holds, 6000), "hold-limit", "a 9 s shot exceeds the 8 s hold");
  assert.equal(holdBreak(row("d", 9000, 12000, "film"), row("e", 12000, 15000, "film"), holds), "section-change");
  assert.equal(holdBreak(row("a", 0, 3000, "photo"), row("b", 3000, 6000, "photo"), holds), "not-holdable", "a still's move would restart");
  assert.equal(holdBreak(row("a", 0, 3000, "newsreel"), row("b", 3000, 6000, "newsreel"), holds), "not-holdable", "fair-use excerpts never hold");
  assert.equal(holdBreak(row("a", 0, 3000, "short"), row("b", 3000, 6000, "short"), holds), "clip-end");
  assert.equal(holdBreak(row("a", 0, 3000, "film"), row("b", 3000, 6000, "film", {parameterOptions: [{name: "variant", value: "pan"}]}), holds), "new-media");
  assert.equal(holdBreak(row("a", 0, 2000, "film"), row("b", 3500, 6000, "film"), holds), "gap");
  assert.equal(holdBreak(row("a", 0, 3000, "film"), row("b", 3000, 6000, "photo"), holds), "new-media");
  assert.equal(holdBreak(row("a", 0, 3000, "film"), row("b", 3000, 6000, "film"), null), "new-media", "without hold context nothing holds");
});

test("variety: a hold is not an adjacent repeat; a replay after a cut still is", () => {
  const profile = {schemaVersion: "StoryboardVarietyProfileV1", treatments: {video: {family: "footage", variationCaps: {maxConsecutive: 1, minSpacingSec: 0, maxPerSection: 5, maxEpisodeShare: 1, maxPerEpisode: 5}}, "still-motion": {family: "still-camera", variationCaps: null}}, limits: VARIETY_LIMITS, profileHash: "0".repeat(64)};
  const chapters = [{chapterId: "ch-1", startMs: 0, endMs: 60000}];
  const codes = (rows, withHolds = holds) => evaluateStoryboardVariety({rows, chapters, profile, holds: withHolds}).violations.map(v => v.code).sort();
  assert.deepEqual(codes([row("a", 0, 3000, "film"), row("b", 3000, 6000, "film")]).filter(code => code !== "VARIETY_CAMERA_MOVES"), [], "held film: no repeat, no maxConsecutive");
  assert.ok(codes([row("a", 0, 3000, "film"), row("b", 3000, 6000, "film")], null).includes("VARIETY_ADJACENT_REPEAT"), "without holds it is a repeat");
  assert.ok(codes([row("a", 0, 3000, "photo", {treatmentId: "still-motion"}), row("b", 3000, 6000, "photo", {treatmentId: "still-motion"})]).includes("VARIETY_ADJACENT_REPEAT"), "a still cannot hold");
  assert.ok(codes([row("a", 0, 3000, "film"), row("b", 3000, 6000, "film"), row("c", 6000, 9000, "film")]).includes("VARIETY_ADJACENT_REPEAT"), "past the hold limit the film restarts: a repeat");
});

test("P10 continues held footage only inside source the judge approved for each beat (W711)", () => {
  const rows = [row("a", 0, 3000, "film"), row("b", 3000, 6000, "film")];
  const heldUnitMap = heldUnits(buildEditorialShots(rows, holds));
  const renderGraph = {nodes: [{nodeId: "n-a", kind: "visual", beatId: "a", wordStartMs: 0, wordEndMs: 3000, assetId: "asset-film"}, {nodeId: "n-b", kind: "visual", beatId: "b", wordStartMs: 3000, wordEndMs: 6000, assetId: "asset-film"}]};
  const assetManifest = {assets: [{assetId: "asset-film", candidateId: "film", assetKind: "video", sourceOffsetMs: 0}]};
  const windows = () => new Map([["n-a", {sourceOffsetMs: 20000, score: 0.9}], ["n-b", {sourceOffsetMs: 41000}]]);
  // Beat b's own check approved 18-30 s: 23-26 s is inside, so the film plays on from 20 s + 3 s.
  let result = continueHeldShots({renderGraph, assetManifest, heldUnitMap, media: holds.media, windows: windows(), approvedSpans: () => [[18000, 30000]]});
  assert.equal(result.windows.get("n-b").sourceOffsetMs, 23000);
  assert.equal(result.windows.get("n-b").source, "hold-continuation");
  assert.deepEqual(result.extended, ["b@3000"]);
  // Approved only 40-48 s for beat b: 23-26 s was never checked for it, so b keeps its own judged moment (41 s), no extension.
  result = continueHeldShots({renderGraph, assetManifest, heldUnitMap, media: holds.media, windows: windows(), approvedSpans: () => [[40000, 48000]]});
  assert.equal(result.windows.get("n-b").sourceOffsetMs, 41000);
  assert.deepEqual(result.notExtended.map(row => row.reason), ["outside-approved-moment"]);
  // Near the clip end the shot is never moved earlier onto unchecked footage: b keeps its own window.
  result = continueHeldShots({renderGraph, assetManifest, heldUnitMap, media: holds.media, windows: new Map([["n-a", {sourceOffsetMs: 57000}], ["n-b", {sourceOffsetMs: 10000}]])});
  assert.equal(result.windows.get("n-a").sourceOffsetMs, 57000, "the first unit's judged start is never moved");
  assert.equal(result.windows.get("n-b").sourceOffsetMs, 10000);
  assert.deepEqual(result.notExtended.map(row => row.reason), ["past-clip-end"]);
  // No scene index for the pair (judged whole): the clip itself bounds the continuation.
  result = continueHeldShots({renderGraph, assetManifest, heldUnitMap, media: holds.media, windows: windows(), approvedSpans: () => null});
  assert.equal(result.windows.get("n-b").sourceOffsetMs, 23000);
  const stillManifest = {assets: [{assetId: "asset-film", candidateId: "film", assetKind: "image"}]};
  assert.throws(() => continueHeldShots({renderGraph, assetManifest: stillManifest, heldUnitMap, media: holds.media, windows: new Map()}), /not moving footage/);
});

test("approved spans come from the beat's own eligible checks, merged where moments touch", async () => {
  const {approvedSourceSpans} = await import("./lib/p05_moment_index.mjs");
  const check = (requirementId, moments, status = "INDEXED") => ({candidateId: "film", requirementId, decision: "ELIGIBLE_FOR_EDITORIAL_REVIEW", momentIndex: {status}, moments});
  const checks = [check("op-b", [{startMs: 18000, endMs: 24000}, {startMs: 24000, endMs: 30000}, {startMs: 50000, endMs: 52000}]), check("op-a", [{startMs: 0, endMs: 8000}])];
  assert.deepEqual(approvedSourceSpans({checks, candidateId: "film", requirementIds: ["op-b"]}), [[18000, 30000], [50000, 52000]]);
  assert.deepEqual(approvedSourceSpans({checks, candidateId: "film", requirementIds: ["op-z"]}), [], "no eligible check approves nothing");
  assert.equal(approvedSourceSpans({checks: [check("op-b", [], "UNAVAILABLE")], candidateId: "film", requirementIds: ["op-b"]}), null);
});

test("the editor prompt states the frozen hold limit", () => {
  assert.match(HOLD_PROMPT_TEXT(policy), /at most 8 s in total, never a fair-use excerpt/);
  assert.equal(policy.maxHoldMs, 8000);
});
