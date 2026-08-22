#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_PREPROCESSING_CONTRACT,
  buildFramePlan,
  detectSceneBoundaryResult,
  hashFileSync,
  normalizeSceneBoundaries,
  preprocessingCacheKey,
  preprocessVideo,
  timestampString,
} from "./local_vision_preprocess.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "local-vision-preprocess-"));
const videoPath = path.join(root, "fixture.bin");
const cacheDir = path.join(root, "cache");
fs.writeFileSync(videoPath, Buffer.from("synthetic-video-fixture-v1\n", "utf8"));

let failures = 0;
const check = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); }
  catch (error) { failures += 1; console.error(`  FAIL ${name}\n       ${error.message}`); }
};

console.log("LOCAL VISION PREPROCESSOR");

check("hashes video content and changes when content changes", () => {
  const first = hashFileSync(videoPath);
  assert.match(first, /^[a-f0-9]{64}$/);
  fs.appendFileSync(videoPath, "changed");
  const second = hashFileSync(videoPath);
  assert.notEqual(first, second);
  fs.writeFileSync(videoPath, Buffer.from("synthetic-video-fixture-v1\n", "utf8"));
});

check("cache identity is content hash plus stable preprocessing contract hash", () => {
  const videoHash = hashFileSync(videoPath);
  const a = preprocessingCacheKey(videoHash, { fixedIntervalSec: 2, sceneThreshold: 27 });
  const b = preprocessingCacheKey(videoHash, { sceneThreshold: 27, fixedIntervalSec: 2 });
  const c = preprocessingCacheKey(videoHash, { fixedIntervalSec: 1, sceneThreshold: 27 });
  assert.equal(a.contractHash, b.contractHash, "contract object key order must not change cache identity");
  assert.notEqual(a.contractHash, c.contractHash, "a changed preprocessing contract must miss cache");
  assert.match(a.key, new RegExp(`^${videoHash}-[a-f0-9]{64}$`));
});

check("normalizes detector output into contiguous duration-bounded scenes", () => {
  const scenes = normalizeSceneBoundaries([
    { startSec: 1, endSec: 2 },
    { startSec: 2.5, endSec: 99 },
  ], 4);
  assert.deepEqual(scenes.map(({ startSec, endSec }) => [startSec, endSec]), [
    [0, 1], [1, 2], [2, 2.5], [2.5, 4],
  ]);
  assert.equal(scenes[0].source, "gap-fallback");
  assert.equal(scenes.at(-1).endSec, 4);
});

check("frame plan preserves exact timestamps and removes duplicate representative/supplemental frames", () => {
  const scenes = [{ id: "scene-001", startSec: 0, endSec: 2 }];
  const plan = buildFramePlan(scenes, 4, { fixedIntervalSec: 2, timestampPrecision: 6 });
  assert.deepEqual(plan.map((frame) => frame.timestampSec), [0, 1, 2, 4]);
  assert.deepEqual(plan.find((frame) => frame.timestampSec === 1).roles, ["scene-representative"]);
  assert.deepEqual(plan.find((frame) => frame.timestampSec === 0).roles, ["supplemental"]);
  assert.equal(timestampString(0.3, 6), "0.300000");
});

check("optional detector subprocess is typed and scene adapter can be used without Python", () => {
  const py = detectSceneBoundaryResult(videoPath, {
    durationSec: 5,
    sceneDetector: "auto",
    runCommand: () => ({ status: 0, stdout: JSON.stringify({ ok: true, scenes: [{ startSec: 0, endSec: 2 }, { startSec: 2, endSec: 5 }] }) }),
  });
  assert.equal(py.detector, "pyscenedetect");
  assert.equal(py.usedFallback, false);
  const fallback = detectSceneBoundaryResult(videoPath, { durationSec: 5, sceneDetector: "fallback" });
  assert.equal(fallback.detector, "single-scene-fallback");
  assert.deepEqual(fallback.scenes.map(({ startSec, endSec }) => [startSec, endSec]), [[0, 5]]);
});

check("ffmpeg fallback translates PySceneDetect threshold units and parses exact pts_time", () => {
  let ffmpegArgs = null;
  const result = detectSceneBoundaryResult(videoPath, {
    durationSec: 5,
    sceneDetector: "ffmpeg",
    threshold: 27,
    runCommand: (command, args) => {
      if (command === "ffmpeg") {
        ffmpegArgs = args;
        return { status: 0, stderr: "[Parsed_showinfo_0] pts_time:2.500000\n" };
      }
      return { status: 1, stderr: "not requested" };
    },
  });
  assert.equal(result.detector, "ffmpeg-scene-filter");
  assert.deepEqual(result.scenes.map(({ startSec, endSec }) => [startSec, endSec]), [[0, 2.5], [2.5, 5]]);
  assert.ok(ffmpegArgs.includes("select='gt(scene,0.27)',showinfo"));
});

check("preprocessing writes only cache artifacts, then reuses them by hash and contract", () => {
  let extracted = 0;
  let probed = 0;
  const options = {
    cacheDir,
    durationSec: 5,
    contract: { ...DEFAULT_PREPROCESSING_CONTRACT, sceneDetector: "fallback", fixedIntervalSec: 2 },
    probeAdapter: () => { probed += 1; return { durationSec: 5, source: "fixture" }; },
    sceneDetectorAdapter: () => ({ detector: "fixture-scenes", boundaries: [{ startSec: 0, endSec: 2.5 }, { startSec: 2.5, endSec: 5 }] }),
    frameExtractor: ({ outputPath }) => { extracted += 1; fs.writeFileSync(outputPath, Buffer.from("frame")); },
  };
  const first = preprocessVideo(videoPath, options);
  assert.equal(first.cache.hit, false);
  assert.equal(first.evidenceStatus, "preprocessing-only");
  assert.equal(first.detector, "single-scene-fallback", "explicit fallback remains deterministic even when an adapter is supplied");
  assert.ok(first.frames.length > 0);
  assert.equal(first.frames.every((frame) => fs.existsSync(path.join(first.cache.directory, frame.file))), true);
  const extractedAfterFirst = extracted;
  const second = preprocessVideo(videoPath, options);
  assert.equal(second.cache.hit, true);
  assert.equal(extracted, extractedAfterFirst, "cache hit must not decode frames again");
  assert.equal(probed, 1, "cache hit must not probe again");
  assert.equal(fs.existsSync(path.join(cacheDir, "preprocess.json")), false, "no flat production/evidence file is written");
});

fs.rmSync(root, { recursive: true, force: true });
if (failures) {
  console.error(`\nLOCAL VISION PREPROCESSOR TEST FAIL: ${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nLOCAL VISION PREPROCESSOR TEST PASS: deterministic scenes, exact frame schedule, optional detector fallback, and content/contract cache verified.");
