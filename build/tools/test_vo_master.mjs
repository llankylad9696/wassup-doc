#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import ffmpegStatic from "ffmpeg-static";
import { buildAudioMixPlan, buildAudioStemPlan } from "./lib/audio_timeline.mjs";
import { buildVoMasterFilter, loadVoMasterPolicy, measureVoMasterPair, normalizePauseTimings } from "./lib/vo_master.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = process.cwd(), temp = makeTestTempDir("vo-master-"), ffmpeg = process.env.FFMPEG_PATH || ffmpegStatic || "ffmpeg";
const before = path.join(temp, "before.wav"), after = path.join(temp, "after.wav");
const make = spawnSync(ffmpeg, ["-y", "-f", "lavfi", "-i", "sine=frequency=190:sample_rate=48000:duration=4", "-f", "lavfi", "-i", "anoisesrc=color=white:sample_rate=48000:duration=4", "-filter_complex", "[0:a]volume=0.5[a];[1:a]volume=0.015[b];[a][b]amix=inputs=2:normalize=0[mix]", "-map", "[mix]", "-c:a", "pcm_s16le", before], { encoding: "utf8", shell: false });
assert.equal(make.status, 0, make.stderr);
const filter = buildVoMasterFilter({ policy: loadVoMasterPolicy(root) });
assert.match(filter, /highpass=f=75/); assert.match(filter, /deesser/); assert.match(filter, /agate=threshold=.*mode=downward/); assert.match(filter, /acompressor/); assert.match(filter, /alimiter/);
const render = spawnSync(ffmpeg, ["-y", "-i", before, "-af", filter, "-c:a", "pcm_s16le", after], { encoding: "utf8", shell: false });
assert.equal(render.status, 0, render.stderr);
const metrics = measureVoMasterPair(before, after, { ffmpegPath: ffmpeg });
assert(metrics.after.truePeakDbtp < 0, "mastered synthetic voice must not clip");
assert(metrics.after.sibilanceBandEnergyDb <= metrics.before.sibilanceBandEnergyDb + 1, "de-esser/noise chain should not materially increase sibilance");
assert(metrics.after.noiseFloorDb <= metrics.before.noiseFloorDb + 2, "noise floor should remain bounded");
const plan = buildAudioMixPlan({ files: [{ path: "voice.wav" }], cues: [{ mode: "owned-library", startSec: 0, endSec: 4, inputIndex: 1, integratedLufs: -18, duckDb: -8 }] }, { files: [], cues: [] }, { files: [], cues: [] });
assert.match(plan.filterComplex, /\[0:a\].*highpass.*\[vo_master\]/); assert.match(buildAudioStemPlan({ files: [{ path: "voice.wav" }], cues: [{ mode: "owned-library", startSec: 0, endSec: 4, inputIndex: 1, integratedLufs: -18, duckDb: -8 }] }, { files: [], cues: [] }, { files: [], cues: [] }, { durationSec: 4 }).filterComplex, /\[0:a\].*deesser.*\[vo_stem\]/);
const normalized = normalizePauseTimings([{ text: "one", start: 0, end: .4 }, { text: "two", start: 2, end: 2.4 }, { text: "three", start: 2.5, end: 2.9 }], { maxMidSentencePauseSec: .9, sectionBoundaryBreathPauseSec: .35 });
const breath = normalizePauseTimings([{ text: "one", start: 0, end: .4 }, { text: "two", start: .5, end: .9 }], { sectionBoundaries: [.5], maxMidSentencePauseSec: .9, sectionBoundaryBreathPauseSec: .35 });
assert.equal(normalized.changed, true); assert(normalized.changes.some(change => change.kind === "pause-clamp")); assert(breath.changes.some(change => change.kind === "section-breath"));
removeTempDirSafe(temp); console.log(`test_vo_master: PASS before=${metrics.before.integratedLufs} LUFS after=${metrics.after.integratedLufs} LUFS, crest ${metrics.before.crestFactorDb}->${metrics.after.crestFactorDb} dB, sibilance ${metrics.before.sibilanceBandEnergyDb}->${metrics.after.sibilanceBandEnergyDb} dB, noise ${metrics.before.noiseFloorDb}->${metrics.after.noiseFloorDb} dB`);
