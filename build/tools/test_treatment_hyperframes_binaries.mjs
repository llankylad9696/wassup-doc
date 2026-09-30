#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  resolveHyperframesBinaries,
  withHyperframesSpawnOptions,
} from "./lib/hyperframes_binaries.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const resolved = resolveHyperframesBinaries();
for (const [name, executable] of Object.entries(resolved)) {
  assert.equal(path.isAbsolute(executable), true, `${name} must be absolute`);
  assert.equal(fs.statSync(executable).isFile(), true, `${name} must resolve to a file`);
}

const carried = withHyperframesSpawnOptions({
  env: { ...process.env, W24_BINARY_ENV_SENTINEL: "carried" },
});
assert.equal(carried.env.HYPERFRAMES_FFMPEG_PATH, resolved.ffmpegPath);
assert.equal(carried.env.HYPERFRAMES_FFPROBE_PATH, resolved.ffprobePath);
assert.equal(carried.env.HYPERFRAMES_BROWSER_PATH, resolved.browserPath);
const child = spawnSync(process.execPath, [
  "-e",
  "process.stdout.write(JSON.stringify({ffmpeg:process.env.HYPERFRAMES_FFMPEG_PATH,ffprobe:process.env.HYPERFRAMES_FFPROBE_PATH,browser:process.env.HYPERFRAMES_BROWSER_PATH,sentinel:process.env.W24_BINARY_ENV_SENTINEL}))",
], { ...carried, encoding: "utf8" });
assert.equal(child.status, 0, child.stderr);
assert.deepEqual(JSON.parse(child.stdout), {
  ffmpeg: resolved.ffmpegPath,
  ffprobe: resolved.ffprobePath,
  browser: resolved.browserPath,
  sentinel: "carried",
});

const override = resolveHyperframesBinaries({
  HYPERFRAMES_FFMPEG_PATH: resolved.ffmpegPath,
  HYPERFRAMES_FFPROBE_PATH: resolved.ffprobePath,
  HYPERFRAMES_BROWSER_PATH: resolved.browserPath,
});
assert.deepEqual(override, resolved, "preconfigured absolute binary paths must be respected");

const chapter = fs.readFileSync(path.join(ROOT, "build", "tools", "render_chapter.mjs"), "utf8");
// W77 routes every chapter HyperFrames call through runHyperFrames (catalog chapters use a
// network-isolated CLI); render must still pass --gpu and both calls carry the spawn options.
assert.match(chapter, /runHyperFrames\(chDir,\s*\["render"[\s\S]*?"--gpu"[\s\S]*?withHyperframesSpawnOptions\(/, "chapter render keeps --gpu through the shared spawn options");
assert.match(chapter, /runHyperFrames\(d,\s*\["check"[\s\S]*?withHyperframesSpawnOptions\(/, "chapter check carries the shared spawn options");
assert.match(chapter, /function runHyperFrames[\s\S]*?sh\("npx", \["hyperframes", \.\.\.commandArgs\]/, "non-catalog chapters still use the audited npx hyperframes shim");
const fixture = fs.readFileSync(path.join(ROOT, "build", "tools", "render_treatment_fixture.mjs"), "utf8");
assert.match(fixture, /"render",\s*COMPOSITION_DIR[\s\S]*?"--gpu"[\s\S]*?withHyperframesSpawnOptions\(/);
assert.match(fixture, /"doctor",\s*"--json"[\s\S]*?withHyperframesSpawnOptions\(/);
const ec2 = fs.readFileSync(path.join(ROOT, "build", "tools", "ec2_render.mjs"), "utf8");
assert.match(ec2, /npx hyperframes render chapter[^\n]*--gpu/, "EC2 chapter render command keeps --gpu");
const lambda = fs.readFileSync(path.join(ROOT, "build", "tools", "lambda_render.mjs"), "utf8");
assert.match(lambda, /verifyGateIntegrity\("lambda_render\.mjs"\)[\s\S]*HARD FAIL: HyperFrames Lambda has no --gpu option/);
assert.doesNotMatch(lambda, /hyperframes",\s*"lambda",\s*"render"/, "Lambda must not start a non-GPU HyperFrames render");

console.log("test_treatment_hyperframes_binaries: PASS (absolute bundled media/browser binaries, overrides, child env, render/check wiring, --gpu)");
