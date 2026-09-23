#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { applyEngineGateDecision, engineStageForRunner, evaluateEngineGate, readEngineGateMode } from "./lib/engine_gate.mjs";

const ROOT = process.cwd();
const testEpisode = ["EP", "999"].join("");
const priorMode = process.env.ENGINE_GATE_MODE;
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "engine-gate-"));
fs.mkdirSync(path.join(tempRoot, "production"), { recursive: true });
fs.mkdirSync(path.join(tempRoot, "build", "config"), { recursive: true });
fs.copyFileSync(path.join(ROOT, "production", "EXECUTION_MAP.json"), path.join(tempRoot, "production", "EXECUTION_MAP.json"));

try {
  assert.equal(engineStageForRunner(ROOT, "production-preflight"), "S03");
  assert.equal(engineStageForRunner(ROOT, "not-a-stage-runner"), null);

  fs.writeFileSync(path.join(tempRoot, "build", "config", "engine_gate.json"), JSON.stringify({ schemaVersion: 1, mode: "enforce" }));
  delete process.env.ENGINE_GATE_MODE;
  assert.equal(readEngineGateMode(tempRoot), "enforce", "config mode should be used when env is absent");
  process.env.ENGINE_GATE_MODE = "off";
  assert.equal(readEngineGateMode(tempRoot), "off", "env mode should override config");
  process.env.ENGINE_GATE_MODE = "invalid";
  assert.equal(readEngineGateMode(tempRoot), "observe", "invalid env mode should fail open to observe");
  delete process.env.ENGINE_GATE_MODE;
  fs.rmSync(path.join(tempRoot, "build", "config", "engine_gate.json"));
  assert.equal(readEngineGateMode(tempRoot), "observe", "missing config should default to observe");

  const report = { schemaVersion: 1, status: "stopped", stoppedAt: "S03", stages: [{ stageId: "S03", status: "blocked", reason: "evidence_missing", errors: ["missing"] }] };
  const verdict = await evaluateEngineGate({
    root: tempRoot,
    episode: testEpisode,
    stageId: "S03",
    head: "a".repeat(40),
    runPipelineImpl: async (input) => {
      assert.equal(input.mode, "validate");
      assert.equal(input.to, "S03");
      return report;
    }
  });
  assert.deepEqual(verdict, {
    mode: "observe",
    stageId: "S03",
    status: "blocked",
    reason: "evidence_missing",
    errors: ["missing"],
    stoppedAt: "S03",
    reportPath: `.tmp/engine_runs/${testEpisode}/gate-S03-` + verdict.reportPath.split("gate-S03-")[1]
  });
  assert(fs.existsSync(path.join(tempRoot, verdict.reportPath)), "gate report should be written");

  const thrown = await evaluateEngineGate({
    root: tempRoot,
    episode: testEpisode,
    stageId: "S03",
    head: "a".repeat(40),
    runPipelineImpl: async () => { throw new Error("injected failure"); }
  });
  assert.equal(thrown.status, "error");
  assert.equal(thrown.reason, "injected failure");
  const malformed = await evaluateEngineGate();
  assert.equal(malformed.status, "error", "malformed gate input must return a typed error");

  assert.equal(applyEngineGateDecision({ mode: "observe", verdict, code: 0 }).shouldFail, false);
  assert.equal(applyEngineGateDecision({ mode: "observe", verdict, code: 0 }).exitCode, 0);
  const enforced = applyEngineGateDecision({ mode: "enforce", verdict, code: 0 });
  assert.equal(enforced.shouldFail, true);
  assert.equal(enforced.exitCode, 1);
  assert.equal(enforced.message, "engine gate: S03 blocked evidence_missing");
  assert.equal(applyEngineGateDecision({ mode: "enforce", verdict: { stageId: "S03", status: "succeeded" }, code: 0 }).shouldFail, false);
  console.log("ENGINE GATE TEST PASS");
} finally {
  if (priorMode === undefined) delete process.env.ENGINE_GATE_MODE;
  else process.env.ENGINE_GATE_MODE = priorMode;
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
