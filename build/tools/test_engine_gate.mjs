#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {applyEngineGateDecision, engineStageForRunner, evaluateEngineGate, readEngineGateMode} from "./lib/engine_gate.mjs";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = process.cwd();
const episode = assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);
const head = "a".repeat(40);
const fixture = makeTestTempDir("engine-gate-pipeline-");
const configFile = path.join(fixture, "build", "config", "engine_gate.json");
fs.mkdirSync(path.dirname(configFile), {recursive: true});
fs.mkdirSync(path.join(fixture, "production"), {recursive: true});
fs.copyFileSync(path.join(root, "production", "EXECUTION_MAP.json"), path.join(fixture, "production", "EXECUTION_MAP.json"));
const writePolicy = value => fs.writeFileSync(configFile, `${JSON.stringify(value, null, 2)}\n`);

try {
  const executionMap = JSON.parse(fs.readFileSync(path.join(root, "production", "EXECUTION_MAP.json"), "utf8"));
  const stages = executionMap.stages.map(stage => stage.id);
  assert.deepEqual(stages, Array.from({length: 14}, (_, index) => `P${String(index).padStart(2, "0")}`));
  for (const stageId of stages) assert.equal(engineStageForRunner(root, stageId), stageId);
  assert.equal(engineStageForRunner(root, "not-a-stage-runner"), null);

  writePolicy({schemaVersion: 1, mode: "enforce"});
  assert.equal(readEngineGateMode(fixture), "enforce");

  for (const stageId of stages) {
    const verdict = await evaluateEngineGate({
      root: fixture, episode, stageId, head,
      runPipelineImpl: async input => {
        assert.deepEqual(input, {root: fixture, episode, head, mode: "validate", to: stageId});
        return {status: "succeeded", stages: [{stageId, status: "succeeded"}]};
      },
    });
    assert.equal(verdict.status, "succeeded", `${stageId} accepts a current evaluated fixture pass`);
    assert.equal(applyEngineGateDecision({verdict, code: 0}).shouldFail, false);
    assert(fs.existsSync(path.join(fixture, verdict.reportPath)), `${stageId} writes its validation report`);
  }

  const violation = await evaluateEngineGate({
    root: fixture, episode, stageId: "P06", head,
    runPipelineImpl: async () => ({status: "blocked", stoppedAt: "P06", stages: [{stageId: "P06", status: "blocked", reason: "fixture_violation", errors: ["contract violation"]}]}),
  });
  assert.equal(violation.status, "blocked", "a fixture violation remains a failed gate verdict");
  assert.equal(applyEngineGateDecision({verdict: violation, code: 0}).exitCode, 1);

  for (const malformed of ["{ malformed\n", JSON.stringify({schemaVersion: 1, mode: "observe"}), JSON.stringify({schemaVersion: 1, mode: "enforce", extra: true})]) {
    fs.writeFileSync(configFile, malformed);
    assert.equal((await evaluateEngineGate({root: fixture, episode, stageId: "P00", head, runPipelineImpl: async () => { throw new Error("must not run"); }})).status, "error");
  }
  assert.throws(() => readEngineGateMode(fixture), error => error.code === "ENGINE_GATE_POLICY_INVALID");
  fs.writeFileSync(configFile, "{ malformed\n");
  assert.throws(() => readEngineGateMode(fixture), error => error.code === "ENGINE_GATE_CONFIG_MALFORMED");
  fs.rmSync(configFile);
  assert.throws(() => readEngineGateMode(fixture), error => error.code === "ENGINE_GATE_CONFIG_MISSING");
  const missing = await evaluateEngineGate({root: fixture, episode, stageId: "P00", head, runPipelineImpl: async () => { throw new Error("must not run"); }});
  assert.equal(missing.code, "ENGINE_GATE_CONFIG_MISSING");
  assert.equal(missing.reportPath, null);

  writePolicy({schemaVersion: 1, mode: "enforce"});
  const malformedMap = path.join(fixture, "production", "EXECUTION_MAP.json");
  fs.writeFileSync(malformedMap, "{ malformed\n");
  assert.throws(() => engineStageForRunner(fixture, "P00"), error => error.code === "EXECUTION_MAP_MALFORMED");
  console.log("ENGINE GATE P00-P13 TEST PASS");
} finally {
  removeTempDirSafe(fixture);
}
