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
assert.match(chapter, /renderSession\.render\(/, "batched chapters render through the reusable producer session");
assert.match(chapter, /if \(all\)[\s\S]*?startHyperFramesRenderSession[\s\S]*?for \(const d of dirs\)[\s\S]*?renderOne\(d, renderSession\)/, "--all uses one producer session for its sequential chapter loop");
assert.match(chapter, /runHyperFrames\(d,\s*\["check"[\s\S]*?withHyperframesSpawnOptions\(/, "chapter check carries the shared spawn options");
assert.match(chapter, /function runHyperFrames[\s\S]*?createNetworkIsolatedHyperFramesCli\(ROOT\)[\s\S]*?spawnSync\(process\.execPath, \[isolated\.cli, \.\.\.commandArgs\]/, "every chapter uses the pinned network-isolated HyperFrames CLI");
const fixture = fs.readFileSync(path.join(ROOT, "build", "tools", "render_treatment_fixture.mjs"), "utf8");
assert.match(fixture, /renderHyperFramesGpu\(\{[\s\S]*?root: ROOT, projectDir: COMPOSITION_DIR, outputFile, fixtureTempRoot: FIXTURE_ROOT/);
assert.match(fixture, /"doctor",\s*"--json"[\s\S]*?withHyperframesSpawnOptions\(/);
const ec2 = fs.readFileSync(path.join(ROOT, "build", "tools", "ec2_render.mjs"), "utf8");
assert.match(ec2, /npx hyperframes render chapter[^\n]*--gpu/, "EC2 chapter render command keeps --gpu");
const lambda = fs.readFileSync(path.join(ROOT, "build", "tools", "lambda_render.mjs"), "utf8");
assert.match(lambda, /verifyGateIntegrity\("lambda_render\.mjs"\)[\s\S]*HARD FAIL: HyperFrames Lambda has no --gpu option/);
assert.doesNotMatch(lambda, /hyperframes",\s*"lambda",\s*"render"/, "Lambda must not start a non-GPU HyperFrames render");
const wrapper = fs.readFileSync(path.join(ROOT, "build", "tools", "lib", "hyperframes_render_wrapper.mjs"), "utf8");
assert.match(wrapper, /createNetworkIsolatedHyperFramesCli\(root,\s*\{ producerServer: true \}\)/, "the producer session inherits the network-isolated pinned CLI bundle");
assert.match(wrapper, /PRODUCER_MAX_CONCURRENT_RENDERS: "1"[\s\S]*?PRODUCER_ENABLE_BROWSER_POOL: "true"/, "one producer session pools one browser and serializes render requests");
assert.match(wrapper, /format: "mp4", workers: 1, gpu: true/, "producer requests retain MP4, serial workers, and GPU encoding");
// User-approved 2026-10-27: the documented player-ready budget is 180 s on every render path (check, producer session, CLI render).
assert.match(wrapper, /export const HYPERFRAMES_PLAYER_READY_TIMEOUT_MS = 180_000;/, "the approved player-ready budget is 180 s");
assert.equal((wrapper.match(/PRODUCER_PLAYER_READY_TIMEOUT_MS: String\(HYPERFRAMES_PLAYER_READY_TIMEOUT_MS\)/g) || []).length, 3, "check, the producer session and the CLI render all pass the player-ready budget");

console.log("test_treatment_hyperframes_binaries: PASS (absolute bundled media/browser binaries, overrides, child env, render/check wiring, --gpu)");
