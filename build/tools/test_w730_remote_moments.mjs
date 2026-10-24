#!/usr/bin/env node
// W730 (user 2026-10-24: "how does it know which section to grab what if what we want is in that first 10% or in the middle or end"):
// the clip of an oversized film is cut around the scenes the judge scored on a remote scan of the whole film, wherever they are.
import assert from "node:assert/strict";
import {remoteClipWindow, bestRemoteScene} from "./lib/p05_pair_checks.mjs";
import {loadMomentPolicy} from "./lib/p05_moment_index.mjs";
import {loadP05DemandConfig} from "./lib/p05_demand.mjs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const remote = loadP05DemandConfig(root).remoteMedia, policy = loadMomentPolicy();
assert.equal(remote.videoClipSec, 30); assert.equal(remote.clipPadMs, 2000); assert.equal(remote.scanIntervalMs, 10000);
const film = (segments, segmentMs) => ({durationMs: segments * segmentMs, scenes: Array.from({length: segments}, (_, i) => ({startMs: i * segmentMs, endMs: (i + 1) * segmentMs, imageSha256: "0".repeat(64)}))});
const judged = (...rows) => ({caption: "high scalers on the canyon wall", bestScenes: rows.map(([sceneIndex, score]) => ({sceneIndex, score}))});

// Middle: the best scene anchors the window; a neighbour within the continuation drop joins; 2 s handles either side.
let out = remoteClipWindow({index: film(12, 10000), assessment: judged([7, 90], [8, 78], [2, 85]), remote, policy});
assert.deepEqual(out.clipWindow, {startSec: 68, durationSec: 24}, "scenes 7-8 (70-90 s) plus handles; scene 2 is elsewhere and not joined");
assert.deepEqual(out.clipMoments.map(row => [row.startMs, row.endMs, row.score]), [[2000, 12000, 90], [12000, 22000, 78]], "moments in clip time");

// Start: the shot in the first 10% is found, not skipped.
out = remoteClipWindow({index: film(12, 10000), assessment: judged([0, 88]), remote, policy});
assert.deepEqual(out.clipWindow, {startSec: 0, durationSec: 12}); assert.deepEqual(out.clipMoments[0], {startMs: 0, endMs: 10000, score: 88, caption: "high scalers on the canyon wall"});

// End: clamped to the film's end.
out = remoteClipWindow({index: film(12, 10000), assessment: judged([11, 95]), remote, policy});
assert.deepEqual(out.clipWindow, {startSec: 108, durationSec: 12});

// A weak neighbour (beyond the continuation drop) does not dilute the clip.
out = remoteClipWindow({index: film(12, 10000), assessment: judged([5, 90], [6, 90 - policy.continuationScoreDrop - 1]), remote, policy});
assert.deepEqual(out.clipWindow, {startSec: 48, durationSec: 14});

// Three good neighbours exceed 30 s with handles: the best-scoring side joins first and the cap holds.
out = remoteClipWindow({index: film(12, 10000), assessment: judged([5, 90], [4, 80], [6, 85]), remote, policy});
assert.deepEqual(out.clipWindow, {startSec: 48, durationSec: 24}, "5 + 6 (85 beats 80); adding 4 would make 34 s");

// A segment longer than the clip is centred (the caller rescans it finer first; this is the bound).
out = remoteClipWindow({index: film(24, 300000), assessment: judged([10, 90]), remote, policy});
assert.deepEqual(out.clipWindow, {startSec: 3135, durationSec: 30});
assert.equal(bestRemoteScene({index: film(24, 300000), assessment: judged([3, 60], [10, 90])}).startMs, 3000000);

// No named scene: no window (the transfer's fixed fallback applies) and no invented moments.
assert.deepEqual(remoteClipWindow({index: film(12, 10000), assessment: {bestScenes: []}, remote, policy}), {clipWindow: null, clipMoments: null});
console.log("test_w730_remote_moments: PASS");
