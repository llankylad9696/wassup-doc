#!/usr/bin/env node
// Offline still-focus/treatment contract tests. Synthetic fixtures only; no
// production state, provider, network, or renderer is touched.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import sharp from "sharp";
import { analyzeStill, StillFocusError } from "./lib/still_focus.mjs";
import * as treatment from "../treatments/still-motion.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("still-motion-test-");
const image = path.join(root, "off-centre-subject.png");
const portrait = path.join(root, "portrait.png");
const panorama = path.join(root, "panorama.png");
const cache = path.join(root, "cache");
const mask = path.join(root, "foreground.png");

async function synthetic(file, width, height, subject) {
  const pixels = Buffer.alloc(width * height * 3, 18);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const inside = ((x - subject.x) ** 2) / subject.rx ** 2 + ((y - subject.y) ** 2) / subject.ry ** 2 < 1;
    const index = (y * width + x) * 3;
    if (inside) { pixels[index] = 230; pixels[index + 1] = 190; pixels[index + 2] = 35; }
  }
  await sharp(pixels, { raw: { width, height, channels: 3 } }).png().toFile(file);
}

await synthetic(image, 640, 360, { x: 510, y: 140, rx: 75, ry: 105 });
await synthetic(portrait, 320, 900, { x: 80, y: 460, rx: 48, ry: 160 });
await synthetic(panorama, 1600, 300, { x: 1250, y: 115, rx: 190, ry: 90 });

const first = analyzeStill({ image, cacheDir: cache, options: { parallax: true, maskOutput: mask } });
assert.equal(first.cacheHit, false);
assert.ok(first.focus.x > 0.35, `focus should follow off-centre subject: ${JSON.stringify(first.focus)}`);
assert.ok(["haar-face", "spectral-residual-colour-contrast"].includes(first.method));
assert.ok(first.confidence >= 0.4 && first.confidence <= 1);
const second = analyzeStill({ image, cacheDir: cache, options: { parallax: true, maskOutput: mask } });
assert.equal(second.cacheHit, true);
assert.equal(first.cacheKey, second.cacheKey);
assert.deepEqual(first.focus, second.focus);
assert.ok(!first.mask || fs.existsSync(first.mask.file));

const portraitFocus = analyzeStill({ image: portrait, cacheDir: cache });
const panoramaFocus = analyzeStill({ image: panorama, cacheDir: cache });
assert.ok(portraitFocus.focus.w > 0 && portraitFocus.focus.h > 0);
assert.ok(panoramaFocus.focus.w > 0 && panoramaFocus.focus.h > 0);

const tall = treatment.calculateCoverScale(320, 900, 1920, 1080, { x: 90, y: 0 });
const wide = treatment.calculateCoverScale(1600, 300, 1920, 1080, { x: 90, y: 0 });
assert.ok(tall >= 1920 / 320 && wide >= 1080 / 300, "cover scale must cover extreme aspect ratios");
assert.deepEqual(treatment.choosePanDirection({ x: 0.05, y: 0.5, w: 0.2, h: 0.2 }), { x: 1, y: 0 });
assert.deepEqual(treatment.choosePanDirection({ x: 0.75, y: 0.5, w: 0.2, h: 0.2 }), { x: -1, y: 0 });
assert.deepEqual(treatment.choosePanDirection({ x: 0.05, y: 0.5, w: 0.2, h: 0.2 }), treatment.choosePanDirection({ x: 0.05, y: 0.5, w: 0.2, h: 0.2 }));

const look = { palette: { ink: "#101827", paper: "#fff", signal: "#FFC53D", muted: "#65738A" }, typography: { body: "Arial", display: "Arial" }, grade: "none", canvas: { width: 1920, height: 1080, fps: 30 } };
const beat = { id: "still-beat", durationSec: 2.8 };
const canvas = { width: 1920, height: 1080, fps: 30 };
const baseParams = { variant: "push-in", focus: first.focus, imageWidth: 640, imageHeight: 360, intensity: 0.7 };
assert.equal(treatment.TREATMENT_ID, "still-motion");
assert.equal(treatment.validateParams(baseParams).valid, true);
const fragment = treatment.render({ params: baseParams, look, media: { file: image }, beat, canvas });
assert.match(fragment.html, /^<div class="tr-still-motion"/);
assert.match(fragment.html, /data-role="still-motion-plate"/);
assert.deepEqual(fragment.qa.expectElements, ["still-motion-plate"]);
assert.doesNotThrow(() => new Function("tl", "t0", "document", fragment.timeline));
assert.ok(!/Math\.random|Date\.now/.test(fragment.timeline));
const archiveFrame = treatment.render({params:{...baseParams,frameStyle:"dark-archive"},look,media:{file:image},beat,canvas});
assert.match(archiveFrame.html,/tr-still-motion--dark-archive/);
assert.match(archiveFrame.html,/data-frame-style="dark-archive"/);
assert.match(archiveFrame.css,/repeating-linear-gradient/);
assert.match(archiveFrame.css,/object-fit:contain/);
const rerendered = treatment.render({ params: baseParams, look, media: { file: image }, beat, canvas });
assert.deepEqual(fragment, rerendered, "identical input must render byte-identical fragment");

const fallback = treatment.render({ params: { ...baseParams, variant: "parallax" }, look, media: { file: image }, beat, canvas });
assert.match(fallback.html, /data-variant="push-in"/);
const parallax = treatment.render({ params: { ...baseParams, variant: "parallax", maskConfidence: 0.9, maskFile: mask }, look, media: { file: image }, beat, canvas });
assert.match(parallax.html, /data-role="foreground"/);
assert.ok(parallax.assets.some(asset => asset.role === "foreground-mask"));

const bad = path.join(root, "missing.png");
assert.throws(() => analyzeStill({ image: bad, cacheDir: cache }), error => error instanceof StillFocusError && error.code === "IMAGE_UNREADABLE");

// A featureless background (common for generated solid-colour thumbnail backgrounds) must finish quickly: GrabCut never
// returned on one (2026-10-20, >200 s), so still_focus.py writes no mask for a flat image.
const flat = path.join(root, "flat.png");
await sharp({create: {width: 1280, height: 720, channels: 3, background: {r: 16, g: 32, b: 48}}}).png().toFile(flat);
const flatStarted = Date.now();
const flatResult = analyzeStill({image: flat, cacheDir: path.join(root, "flat-cache"), options: {parallax: true}});
assert.ok(Date.now() - flatStarted < 20_000, "flat image focus analysis finishes in under 20 s");
assert.equal(flatResult.ok, true);
assert.ok(!flatResult.mask, "no cut-out mask for a flat image");

removeTempDirSafe(root);
console.log("test_still_motion: PASS (focus proxy, cache identity, mask path, cover-scale extremes, deterministic pan, treatment contract and parallax fallback)");
