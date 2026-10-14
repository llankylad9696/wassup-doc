#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chooseAmbienceRole, planAmbienceBed, planAmbienceBeds, resolveAmbienceSource } from "./lib/ambience_planner.mjs";
import { searchOpenverseAudio } from "./lib/openverse_audio.mjs";
import { alignPeakCue, transitionCueRule } from "./lib/sfx_cues.mjs";
import { buildAudioMixPlan } from "./lib/audio_timeline.mjs";
import { validateAudioMetrics, AudioQaError } from "./lib/audio_qa.mjs";
import { consumeThenEvict, loadDiskBudgetConfig } from "./lib/disk_budget.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

assert.equal(chooseAmbienceRole({ location: "deep sea trench" }), "ocean-deep-sea");
assert.equal(chooseAmbienceRole({ location: "steam factory" }), "machinery-industrial");
const bed = planAmbienceBed({ id: "scene-a", startSec: 0, durationSec: 4, location: "river valley" });
assert.equal(bed.role, "river");
assert.deepEqual(bed.sourceChain, ["ai33-reviewed-generated", "approved-channel-kit", "installed-dependency-pixabay", "openverse-audio-cc0-pdm", "freesound-cc0"]);
assert(bed.levelDb >= -32 && bed.levelDb <= -28);
const plannedAmbience=planAmbienceBeds([{ id: "a", startSec: 0, durationSec: 2 }, { id: "b", startSec: 2, durationSec: 2 }]);assert.equal(plannedAmbience.beds.length, 2);assert.equal(plannedAmbience.roomToneBedPlan.roomTone,true);assert.equal(plannedAmbience.roomToneBedPlan.startSec,0);assert.equal(plannedAmbience.roomToneBedPlan.endSec,4);

let requested;
const openverse = await searchOpenverseAudio("deep sea", {
  fetchImpl: async url => { requested = new URL(url); return { ok: true, async json() { return { result_count: 2, next: null, results: [{ id: "cc0-1", title: "Sea", url: "https://cdn.example/sea.mp3", license: "cc0", license_version: "1.0" }, { id: "by-1", url: "https://cdn.example/by.mp3", license: "by" }] }; } }; },
});
assert.equal(requested.pathname, "/v1/audio/");
assert.equal(requested.searchParams.get("license"), "cc0,pdm");
assert.deepEqual(openverse.results.map(row => row.license), ["cc0"]);
const source = await resolveAmbienceSource(bed, { generated: async () => null, channelKit: async () => null, openverse: async () => ({ providerId: "x", license: "cc0", sha256: "a".repeat(64), approved: true }) });
assert.equal(source.source, "openverse-audio-cc0-pdm");

assert.equal(transitionCueRule({ type: "slice-glitch" }).assetRole, "glitch-whoosh");
assert.equal(transitionCueRule({ type: "map-camera-move" }).assetRole, "low-pass-whoosh");
assert.equal(transitionCueRule({ type: "ui-reveal" }).assetRole, "ui-click-pop");
assert.equal(transitionCueRule({ type: "hard-cut" }).kind, "impact");
assert.deepEqual(alignPeakCue({ revealAtSec: 5, durationSec: 2.5 }), { cueId: null, kind: "riser", startSec: 2.5, peakAtSec: 5, durationSec: 2.5, alignment: "measured-peak-to-reveal" });

const mix = buildAudioMixPlan({ files: [{ path: "music.wav" }], cues: [{ mode: "owned-library", startSec: 0, endSec: 4, inputIndex: 1, integratedLufs: -18, duckDb: -8 }] }, { files: [{ path: "hit.wav" }], cues: [{ startSec: 2, durationSeconds: .2, volume: .3, duckDb: -6 }] }, { files: [{ path: "amb.wav" }], cues: [{ startSec: 0, endSec: 4, levelDb: -30 }] });
assert.match(mix.filterComplex, /sidechaincompress/);
assert.match(mix.filterComplex, /loudnorm=I=-14:TP=-1:LRA=9/);
assert.equal(mix.mastering.targetI, -14);

assert.doesNotThrow(() => validateAudioMetrics({ integratedLufs: -14.2, truePeakDbtp: -1.1, clipping: false, windows: [{ voDominanceDb: 12, bedUnderVoDb: 20, sfxUnderVoPeakDb: 6 }], maxSilenceGapSec: .5 }));
assert.throws(() => validateAudioMetrics({ integratedLufs: -11, truePeakDbtp: -1.1 }), error => error instanceof AudioQaError && error.code === "audio-qa-loudness");
assert.throws(() => validateAudioMetrics({ integratedLufs: -14, truePeakDbtp: -.2 }), error => error instanceof AudioQaError && error.code === "audio-qa-true-peak");
assert.throws(() => validateAudioMetrics({ integratedLufs: -14, truePeakDbtp: -1, windows: [{ voDominanceDb: 2 }] }), error => error instanceof AudioQaError && error.code === "audio-qa-vo-masked");

const root = makeTestTempDir("audio-qa-evict-");
fs.mkdirSync(path.join(root, "build", "runtime", "media-cache"), { recursive: true });
const transient = path.join(root, "build", "runtime", "media-cache", "tone.wav");
fs.writeFileSync(transient, "fixture");
const config = loadDiskBudgetConfig(root);
const eviction = consumeThenEvict({ root, config, lifetime: "transient-candidate", stage: "S25", dryRun: false, recipeByPath: () => ({ provider: "fixture", url: "fixture://tone", sha256: "a".repeat(64) }) });
assert.equal(eviction.ok, true);
// W571: episode media is kept until the user confirms safe to clear; S25 consumption no longer evicts it.
assert.equal(fs.existsSync(transient), true);
removeTempDirSafe(root);
console.log("test_audio_sound_design: PASS");
