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

console.log("build1 qualification fixture wrapper regression: PASS");
