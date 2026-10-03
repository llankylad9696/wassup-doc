#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { applyEngineGateDecision, engineStageForRunner, evaluateEngineGate, readEngineGateMode } from "./lib/engine_gate.mjs";
import { GATE_FILES, GATE_FILES_AUTO, GATE_FILES_HARDCODED, hashGateFiles, inspectGateIntegrity } from "./lib/gate_integrity.mjs";
import { assertFixtureEpisode, FIXTURE_RANGE_LABEL } from "./lib/fixture_episode.mjs";

const ROOT = process.cwd();
const testEpisode = assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);
const priorMode = process.env.ENGINE_GATE_MODE;
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "engine-gate-"));
const integrityRoot = fs.mkdtempSync(path.join(os.tmpdir(), "engine-gate-integrity-"));
const configFile = path.join(tempRoot, "build", "config", "engine_gate.json");
fs.mkdirSync(path.join(tempRoot, "production"), { recursive: true });
fs.mkdirSync(path.dirname(configFile), { recursive: true });
fs.copyFileSync(path.join(ROOT, "production", "EXECUTION_MAP.json"), path.join(tempRoot, "production", "EXECUTION_MAP.json"));

try {
  assert.equal(engineStageForRunner(ROOT, "production-preflight"), "S03");
  assert.equal(engineStageForRunner(ROOT, "not-a-stage-runner"), null);

  const writeConfig = mode => fs.writeFileSync(configFile, `${JSON.stringify({ schemaVersion: 1, mode })}\n`);
  writeConfig("enforce");
  delete process.env.ENGINE_GATE_MODE;
  assert.equal(readEngineGateMode(tempRoot), "enforce", "the sole valid configured mode is enforce");
  process.env.ENGINE_GATE_MODE = "off";
  assert.equal(readEngineGateMode(tempRoot), "enforce", "the retired environment override cannot downgrade the gate");
  delete process.env.ENGINE_GATE_MODE;

  for (const mode of ["observe", "off"]) {
    writeConfig(mode);
    assert.throws(() => readEngineGateMode(tempRoot), error => error.code === "ENGINE_GATE_POLICY_INVALID", `${mode} is rejected as invalid policy`);
  }
  writeConfig("enforce");
  fs.writeFileSync(configFile, "{ malformed\n");
  assert.throws(() => readEngineGateMode(tempRoot), error => error.code === "ENGINE_GATE_CONFIG_MALFORMED", "malformed config is a typed hard stop");
  fs.rmSync(configFile);
  assert.throws(() => readEngineGateMode(tempRoot), error => error.code === "ENGINE_GATE_CONFIG_MISSING", "missing config is a typed hard stop");

  const missingConfigVerdict = await evaluateEngineGate({
    root: tempRoot,
    episode: testEpisode,
    stageId: "S03",
    head: "a".repeat(40),
    runPipelineImpl: async () => { throw new Error("missing policy must stop before the pipeline"); }
  });
  assert.equal(missingConfigVerdict.status, "error");
  assert.equal(missingConfigVerdict.code, "ENGINE_GATE_CONFIG_MISSING");
  assert.equal(missingConfigVerdict.reportPath, null);

  writeConfig("enforce");
  const report = { schemaVersion: 1, status: "stopped", stoppedAt: "S03", stages: [{ stageId: "S03", status: "blocked", reason: "evidence_missing", errors: ["missing"] }] };
  const verdict = await evaluateEngineGate({
    root: tempRoot,
    episode: testEpisode,
    stageId: "S03",
    head: "a".repeat(40),
    runPipelineImpl: async input => {
      assert.equal(input.mode, "validate");
      assert.equal(input.to, "S03");
      return report;
    }
  });
  assert.deepEqual(verdict, {
    mode: "enforce",
    stageId: "S03",
    status: "blocked",
    reason: "evidence_missing",
    errors: ["missing"],
    stoppedAt: "S03",
    reportPath: `.tmp/engine_runs/${testEpisode}/gate-S03-` + verdict.reportPath.split("gate-S03-")[1]
  });
  assert(fs.existsSync(path.join(tempRoot, verdict.reportPath)), "gate report should be written");

  const successfulVerdict = await evaluateEngineGate({
    root: tempRoot,
    episode: testEpisode,
    stageId: "S03",
    head: "a".repeat(40),
    runPipelineImpl: async () => ({ status: "succeeded", stages: [{ stageId: "S03", status: "succeeded" }] })
  });
  assert.equal(successfulVerdict.mode, "enforce");
  assert.equal(successfulVerdict.status, "succeeded");
  assert.equal(applyEngineGateDecision({ verdict: successfulVerdict, code: 0 }).shouldFail, false, "a current evaluated pass succeeds under enforce mode");

  const unevaluatedVerdict = await evaluateEngineGate({
    root: tempRoot,
    episode: testEpisode,
    stageId: "S03",
    head: "a".repeat(40),
    runPipelineImpl: async () => ({ status: "succeeded", stages: [] })
  });
  assert.equal(unevaluatedVerdict.status, "error", "an unevaluated stage never inherits global pipeline success");
  assert.equal(unevaluatedVerdict.code, "ENGINE_GATE_STAGE_NOT_EVALUATED");

  const thrown = await evaluateEngineGate({
    root: tempRoot,
    episode: testEpisode,
    stageId: "S03",
    head: "a".repeat(40),
    runPipelineImpl: async () => { throw new Error("injected failure"); }
  });
  assert.equal(thrown.status, "error");
  assert.equal(thrown.code, "ENGINE_GATE_EVALUATION_FAILED");
  assert.equal(thrown.reason, "injected failure");
  fs.rmSync(configFile);
  const malformedInput = await evaluateEngineGate({ root: tempRoot });
  assert.equal(malformedInput.status, "error", "missing gate policy is a typed hard stop");
  assert.equal(malformedInput.code, "ENGINE_GATE_CONFIG_MISSING");
  writeConfig("enforce");

  assert.equal(applyEngineGateDecision({ mode: "observe", verdict, code: 0 }).shouldFail, true, "legacy observe cannot accept a failed verdict");
  assert.equal(applyEngineGateDecision({ mode: "off", verdict, code: 0 }).exitCode, 1, "legacy off cannot accept a failed verdict");
  const enforced = applyEngineGateDecision({ mode: "enforce", verdict, code: 0 });
  assert.equal(enforced.shouldFail, true);
  assert.equal(enforced.exitCode, 1);
  assert.equal(enforced.message, "engine gate: S03 blocked evidence_missing");
  assert.equal(applyEngineGateDecision({ verdict: { stageId: "S03", status: "succeeded" }, code: 0 }).shouldFail, false);

  for (const [index, relative] of GATE_FILES.entries()) {
    const file = path.join(integrityRoot, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `fixture gate file ${index}\n`);
  }
  fs.mkdirSync(path.join(integrityRoot, "build"), { recursive: true });
  fs.writeFileSync(path.join(integrityRoot, "build", "production_mode.json"), "{}\n");
  const manifestPath = path.join(integrityRoot, "build", "gate_manifest.json");
  const manifest = { schemaVersion: 1, files: hashGateFiles(integrityRoot), delegatedApprovals: [] };
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  const manifestBytes = fs.readFileSync(manifestPath, "utf8");
  assert.equal(inspectGateIntegrity(integrityRoot).ok, true, "the baseline fixture is clean");

  const hardcodedFile = GATE_FILES_HARDCODED[0];
  fs.writeFileSync(path.join(integrityRoot, hardcodedFile), "changed hardcoded fixture\n");
  const hardcodedDrift = inspectGateIntegrity(integrityRoot);
  assert.equal(hardcodedDrift.ok, false);
  assert(hardcodedDrift.driftedHardcoded.includes(hardcodedFile), "hardcoded drift is classified as protected drift");
  fs.writeFileSync(path.join(integrityRoot, hardcodedFile), `fixture gate file ${GATE_FILES.indexOf(hardcodedFile)}\n`);

  const autoFile = GATE_FILES_AUTO[0];
  fs.writeFileSync(path.join(integrityRoot, autoFile), "changed auto fixture\n");
  const autoDrift = inspectGateIntegrity(integrityRoot);
  assert.equal(autoDrift.ok, false, "AUTO-tier drift also blocks integrity readiness");
  assert(autoDrift.driftedAuto.includes(autoFile), "AUTO drift remains separately diagnosable");
  assert.equal(fs.readFileSync(manifestPath, "utf8"), manifestBytes, "inspection never changes gate identity for either drift class");
  console.log("ENGINE GATE TEST PASS");
} finally {
  if (priorMode === undefined) delete process.env.ENGINE_GATE_MODE;
  else process.env.ENGINE_GATE_MODE = priorMode;
  fs.rmSync(tempRoot, { recursive: true, force: true });
  fs.rmSync(integrityRoot, { recursive: true, force: true });
}
