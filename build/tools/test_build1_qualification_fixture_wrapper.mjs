#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const seedPath = path.join(root, "build", "tools", "seed_build1_qualification_episode.mjs");
const fixturePath = path.join(root, "build", "tools", "make_fixture_episode.mjs");
const stageRunnerPath = path.join(root, "build", "tools", "stage_runner.mjs");
const packagePath = path.join(root, "package.json");

const seed = fs.readFileSync(seedPath, "utf8");
const fixture = fs.readFileSync(fixturePath, "utf8");
const stageRunner = fs.readFileSync(stageRunnerPath, "utf8");
const pkg = JSON.parse(fs.readFileSync(packagePath, "utf8"));
const fixtureRoute = String(pkg.scripts?.fixture || "");

assert.match(seed, /spawnSync\(process\.execPath, \[npmCli, "run", "fixture", "--"/,
  "qualification seeding must enter fixture materialization through the shell-free npm CLI and npm run fixture");
assert.doesNotMatch(seed, /spawnSync\(npmCommand/,
  "qualification seeding must not execute npm.cmd directly on Windows");
assert.doesNotMatch(seed, /spawnSync\(process\.execPath, \[generator/,
  "qualification seeding must not directly invoke the protected fixture generator");
assert.match(fixtureRoute, /build\/tools\/stage_runner\.mjs/,
  "the documented fixture npm route must remain stage_runner-bound");
assert.match(fixtureRoute, /build\/tools\/make_fixture_episode\.mjs/,
  "the documented fixture npm route must terminate at make_fixture_episode.mjs");
assert.match(stageRunner, /PIPELINE_INTERNAL_TOKEN/);
assert.match(stageRunner, /PIPELINE_STAGE_OWNER_PID/);
assert.match(stageRunner, /stage_runner is npm-script-only; direct invocation and forged arbitrary stages are refused/);
assert.match(fixture, /verifyGateIntegrity\("make_fixture_episode\.mjs"\)/,
  "fixture generation must retain gate/stage-context verification");

const slice = fs.readFileSync(path.join(root, "build", "tools", "slice_episode.mjs"), "utf8");
assert.match(slice, /mode === "vo-only" \? 1_000_000 : 10_000_000/,
  "qualification audio compatibility must not weaken the production S24 source-size guard");
assert.match(fixture, /"-codec:a", "libmp3lame", "-b:a", "192k"/,
  "reserved qualification audio must use fixed 192 kbps MP3 so truthful short fixtures clear the unchanged S24 source floor");
assert.doesNotMatch(fixture, /libmp3lame", "-q:a"/,
  "qualification audio must not use low-bitrate VBR that can fall below the S24 source floor");

const campaign = JSON.parse(fs.readFileSync(path.join(root, "BUILD1_QUALIFICATION_CAMPAIGN.json"), "utf8"));
for (const row of campaign.episodes || []) {
  const scenario = JSON.parse(fs.readFileSync(path.join(root, row.scenario), "utf8"));
  const wps = Number(scenario.wordsPerSecond) || 2.9;
  const gap = Number(scenario.gapAfterLineSec) || 0.35;
  let cursor = 0.4;
  let lastEnd = 0;
  for (const line of scenario.narration || []) {
    const words = String(line.text || "").trim().split(/\s+/).filter(Boolean);
    lastEnd = cursor + words.length / wps - 0.02;
    cursor += words.length / wps + gap;
  }
  const durationSec = Math.round((lastEnd + 0.6) * 100) / 100;
  assert(durationSec * 24_000 > 1_000_000,
    `${row.id} truthful ${durationSec}s fixture must exceed the unchanged 1 MB S24 floor at 192 kbps`);
}

console.log("build1 qualification fixture wrapper regression: PASS");
