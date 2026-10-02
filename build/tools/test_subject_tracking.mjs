import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import ffmpegPath from "ffmpeg-static";
import { fileURLToPath, pathToFileURL } from "node:url";
import { interpolateKeyframes, SubjectTrackingError, trackSubject } from "./lib/subject_tracking.mjs";
import * as treatment from "../treatments/tracked-annotation.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "tracked-annotation-test-"));
const video = path.join(root, "moving-square.mp4");
const cache = path.join(root, "cache");
const ffmpeg = ffmpegPath || (process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");

const makeVideo = spawnSync(ffmpeg, [
  "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=black:s=320x180:r=30:d=3",
  "-f", "lavfi", "-i", "color=c=green:s=40x40:r=30:d=3",
  "-filter_complex", "[0:v][1:v]overlay=x='20+80*t':y=60:enable='between(t,0,2.2)'",
  "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", video,
], { encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 4 * 1024 * 1024 });
assert.equal(makeVideo.status, 0, `ffmpeg synthetic video failed: ${makeVideo.stderr}`);

const bbox = { x: 20 / 320, y: 60 / 180, w: 40 / 320, h: 40 / 180 };
const first = trackSubject({ video, startTime: 0, endTime: 2, bbox, fps: 15, cacheDir: cache });
assert.equal(first.cacheHit, false);
assert.ok(first.keyframes.length >= 29 && first.keyframes.length <= 31);
assert.ok(first.keyframes.every(row => row.x >= 0 && row.x <= 1 && row.y >= 0 && row.y <= 1));
assert.equal(first.keyframes[0].frameIndex, 0);
assert.ok(first.keyframes.every((row, index) => row.frameIndex === Math.round(index * 2)), "composition samples must bind to source frame indices");
assert.equal(first.smoothing, "centred-savitzky-golay; offline zero-phase");
assert.ok(first.keyframes.every(row => Array.isArray(row.rawBoxPx) && Array.isArray(row.smoothedBoxPx)));
const expectedAtEnd = (20 + 80 * 1.9) / 320;
assert.ok(Math.abs(first.keyframes.at(-1).x - expectedAtEnd) < 0.12, `tracker x=${first.keyframes.at(-1).x}, expected=${expectedAtEnd}`);

const second = trackSubject({ video, startTime: 0, endTime: 2, bbox, fps: 15, cacheDir: cache });
assert.equal(second.cacheHit, true, "second identical request must hit cache");
assert.equal(first.cacheKey, second.cacheKey);

const rawMotion = first.keyframes.map(row => row.rawBoxPx[0]);
const smoothedMotion = first.keyframes.map(row => row.smoothedBoxPx[0]);
assert.deepEqual(smoothedMotion, first.keyframes.map(row => row.smoothedBoxPx[0]), "zero-phase smoothing must be deterministic");
assert.ok(Math.abs(smoothedMotion[1] - rawMotion[1]) < 20, "centred smoothing must not introduce causal one-frame lag");

assert.throws(() => trackSubject({ video, startTime: 0, endTime: 3, bbox, fps: 15, cacheDir: cache }), error => {
  assert.ok(error instanceof SubjectTrackingError);
  return error.code === "TRACK_LOST";
}, "disappearing square must fail closed as a lost track");

const middle = interpolateKeyframes(first.keyframes, 0.733333);
const middleAgain = interpolateKeyframes(first.keyframes, 0.733333);
assert.deepEqual(middle, middleAgain, "interpolation must be deterministic");
assert.ok(middle.x > first.keyframes[0].x && middle.x < first.keyframes.at(-1).x);

const params = { trackingResult: {
  schemaVersion: "1.0.0", algorithm: first.algorithm, trackerVersion: `${first.algorithm}/${first.provenance.opencv}`, cacheKey: first.cacheKey,
  keyframes: first.keyframes.map(({ t, x, y, w, h, confidence, lost }) => ({ t, x, y, w, h, confidence, ...(lost ? { lost: true } : {}) })),
  sourceMediaHash: first.videoSha256,
  transformMapping: { sourceToRender: { cropX: 0, cropY: 0, cropW: 1, cropH: 1 }, timeScale: 1, timeOffsetSec: 0 },
  confidence: first.keyframes.reduce((sum, row) => sum + row.confidence, 0) / first.keyframes.length,
  coverage: 1 - first.lostFraction, lostFraction: first.lostFraction,
}, transformMapping: { sourceToRender: { cropX: 0, cropY: 0, cropW: 1, cropH: 1 }, timeScale: 1, timeOffsetSec: 0 }, label: "Moving square", style: "ring" };
assert.equal(treatment.TREATMENT_ID, "tracked-annotation");
assert.equal(treatment.validateParams(params).valid, true);
const look = { palette: { accent: "#31D6C4", ink: "#0E1626", paper: "#FFF" }, typography: { body: "Arial", display: "Arial" } };
const media = { file: video, sha256: crypto.createHash("sha256").update(fs.readFileSync(video)).digest("hex") };
const beat = { id: "synthetic-beat", durationSec: 2 };
const canvas = { width: 1920, height: 1080, fps: 30 };
const fragment = treatment.render({ params, look, media, beat, canvas });
// Root may carry extra classes: W24-B adds `scene` so the HyperFrames timeline seeks the overlay.
assert.match(fragment.html, /^<div class="tr-tracked-annotation(?: [^"]+)?"/);
assert.match(fragment.html, /data-treatment="tracked-annotation"/);
assert.match(fragment.html, /data-role="tracked-target"/);
assert.deepEqual(fragment.qa.expectText, ["Moving square"]);
assert.deepEqual(fragment.qa.expectElements, ["tracked-target"]);
assert.equal(fragment.assets.length, 1);
assert.match(fragment.html, /class="tracked-video"/);
assert.doesNotMatch(fragment.html, /<video[^>]+data-start=/, "nested video timing is driven by hf-seek, not a conflicting timed child");
assert.match(fragment.timeline, /hf-seek/);
assert.match(fragment.timeline, /waitUntil/);
assert.doesNotThrow(() => new Function("tl", "t0", "document", fragment.timeline));
assert.ok(!/Math\.random|Date\.now/.test(fragment.timeline));
for (const style of ["ring", "bracket", "label-follow", "spotlight"]) {
  const variant = treatment.render({ params: { ...params, style }, look, media, beat, canvas });
  assert.match(variant.html, /data-role="tracked-target"/);
  assert.match(variant.html, new RegExp(`data-style="${style}"`));
  assert.doesNotThrow(() => new Function("tl", "t0", "document", variant.timeline));
}
const rerendered = treatment.render({ params, look, media: { file: video }, beat, canvas });
assert.deepEqual(fragment.html, rerendered.html);
assert.deepEqual(fragment.css, rerendered.css);
assert.deepEqual(fragment.timeline, rerendered.timeline);

fs.rmSync(root, { recursive: true, force: true });
console.log("test_subject_tracking: PASS (synthetic FFmpeg tracking, lost-track guard, cache hit, deterministic interpolation, treatment contract)");
