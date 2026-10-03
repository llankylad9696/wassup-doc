#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {readAndValidateMusicPlan, validateMusicPlan} from "./validate_music_plan.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("music-plan-");
fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
fs.copyFileSync(path.join(process.cwd(), "build", "config", "music_scoring_policy.json"), path.join(root, "build", "config", "music_scoring_policy.json"));
const generatorSource=fs.readFileSync(path.join(process.cwd(),"build","tools","generate_music_ai33.mjs"),"utf8");
assert.match(generatorSource,/const pendingRequests =[\s\S]*const client = pendingRequests \? createAi33MusicClient\(ROOT\) : null/,
  "music generation initializes the paid AI33 client only when resumable candidate requests remain");
const plan = {
  episode: "EP742",
  skillsInvoked: ["media-use", "premium-video-production"],
  motifBible: {primaryMotif: "Warm restrained percussion signals measured consumer scrutiny.", palette: ["felt piano", "soft marimba"]},
  cues: [{
    id: "cue-01", mode: "suno-generated", beatIds: ["beat-01"], startSec: 0, endSec: 12, chapterId: "opening", chapterTurn: true, heroMoment: false,
    narrativeFunction: "Establish a measured investigative documentary opening.", emotionalArc: "calm curiosity to focused concern",
    intensity: {start: 2, peak: 4, end: 3}, motifId: "investigation", continuityGroup: "opening",
    transitionIn: "gentle fade", transitionOut: "soft resolve", narrationDensity: "medium",
    reason: "The opening needs restrained momentum while narration frames the investigation.",
    tempoBpm: {min: 76, target: 84, max: 92}, instrumentation: ["felt piano", "soft marimba"], avoid: ["vocals", "lyrics"], makeInstrumental: true,
  }],
};
assert.deepEqual(validateMusicPlan(plan, root).cues, 1, "valid authored music plan must pass without a provider call");
assert.throws(() => readAndValidateMusicPlan("build/missing_music_plan.json", root), /music plan missing/, "missing authored music plan must fail closed");
const invalid = structuredClone(plan);
invalid.cues[0].narrativeFunction = "thin";
assert.throws(() => validateMusicPlan(invalid, root), /narrativeFunction\/reason is too thin/, "invalid creative fields must fail validation");
removeTempDirSafe(root);
console.log("test_music_plan: PASS (pure validation only; no provider call)");
