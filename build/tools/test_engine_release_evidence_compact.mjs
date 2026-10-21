#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {buildCanonicalTestPlan, compactReleaseTestPlan} from "./engine_release.mjs";
import {protectedSuiteOutputEvidence, sha256, stableStringify, validateProtectedValidationEvidence} from "./protected_validation_evidence.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "tqp-release-evidence-compact-"));
try {
  const engineTreeHash = "a".repeat(64);
  const sourceCommit = "b".repeat(40);
  const testNames = Array.from({length: 600}, (_, index) => `build/tools/test_release_fixture_${String(index).padStart(3, "0")}.mjs`);
  const inputs = Array.from({length: 860}, (_, index) => {
    const inputPath = `build/shared-dependencies/package-${String(index).padStart(4, "0")}/src/index.mjs`;
    return {path: inputPath, sha256: sha256(inputPath)};
  });
  const inputClosureSha256 = sha256(inputs.map(({path: inputPath, sha256: digest}) => ({path: inputPath, sha256: digest})));
  const environmentSha256 = sha256("release-test-environment");
  const harnessContract = sha256("trace-harness-contract");
  const runtime = {node: "v24.0.0", platform: "win32", arch: "x64", executable: "node.exe"};
  const results = testNames.map(test => {
    const command = ["node", test];
    const inputIdentity = {test, command, inputClosureSha256, environmentSha256, runtime, cacheScope: "traced", harnessContract,
      identitySha256: sha256({test, command, inputClosureSha256, environmentSha256, runtime, cacheScope: "traced", harnessContract}),
      inputPaths: inputs.map(row => row.path)};
    const outputSha256 = sha256(`PASS ${path.posix.basename(test)}`);
    return {test, status: "passed", sourceIsolation: true, inputIdentity, outputSha256,
      sourceEngineTreeHash: engineTreeHash, sourceCommit, execution: "executed", reusedResult: null,
      resultSha256: sha256({test, identitySha256: inputIdentity.identitySha256, inputClosureSha256, outputSha256,
        sourceIsolation: true, sourceEngineTreeHash: engineTreeHash, sourceCommit})};
  });
  const sourcePlan = buildCanonicalTestPlan({candidateEngineTreeHash: engineTreeHash, stressRequired: false,
    suites: {targeted: testNames, critical: [testNames[0]], all: testNames, stress: []}, inputs, externalInputs: [], results});
  const compactPlan = compactReleaseTestPlan(root, sourcePlan);
  const traceSetDigests = new Set(compactPlan.results.map(row => row.inputIdentity.traceSetSha256));
  assert.equal(traceSetDigests.size, 1, "600 tests sharing the same paths reuse one content-addressed trace set");
  const traceSetDigest = [...traceSetDigests][0];
  const traceSetFile = path.join(root, "build/releases/tracesets", `${traceSetDigest}.json`);
  assert.equal(crypto.createHash("sha256").update(fs.readFileSync(traceSetFile)).digest("hex"), traceSetDigest, "release trace set is materialized beside release evidence");

  const criticalOutput = protectedSuiteOutputEvidence(`PASS ${path.posix.basename(testNames[0])}`);
  const allOutput = protectedSuiteOutputEvidence(testNames.map(test => `PASS ${path.posix.basename(test)}`).join("\n"));
  const suites = [
    {mode: "critical", status: "passed", failed: 0, ...criticalOutput},
    {mode: "all", status: "passed", failed: 0, ...allOutput},
    {mode: "stress", status: "not-required", failed: 0, reason: "fixture"},
  ];
  const evidence = {
    schemaVersion: 2, status: "passed", commit: sourceCommit, sourceCommit, generatedAt: new Date().toISOString(),
    engineTreeHash, engineTreeAlgorithm: "sha256(git-tree-content-v1)", protectedFiles: {}, suites,
    stressRequired: false, changedPaths: [], previousRelease: null, testPlan: compactPlan, suiteResultsHash: sha256(suites),
  };
  assert.equal(validateProtectedValidationEvidence(evidence, {root, engineTreeHash}), evidence);
  const compactBytes = Buffer.byteLength(JSON.stringify(evidence, null, 2));
  assert(compactBytes < 5 * 1024 * 1024, "release evidence stores 600 shared test path sets compactly");

  const originalTraceSet = fs.readFileSync(traceSetFile);
  fs.writeFileSync(traceSetFile, Buffer.concat([originalTraceSet, Buffer.from("tampered")]));
  assert.throws(() => validateProtectedValidationEvidence(evidence, {root, engineTreeHash}), /trace set digest is invalid/,
    "tampered trace-set bytes fail validation");
  fs.writeFileSync(traceSetFile, originalTraceSet);
  fs.rmSync(traceSetFile);
  assert.throws(() => validateProtectedValidationEvidence(evidence, {root, engineTreeHash}), /trace set is missing/,
    "missing trace-set bytes fail validation");

  const legacyPlanBody = {...compactPlan, results: compactPlan.results.map(row => {
    const {traceSetSha256, ...identity} = row.inputIdentity;
    return {...row, inputIdentity: {...identity, inputPaths: inputs.map(input => input.path)}};
  })};
  delete legacyPlanBody.planSha256;
  const legacyPlan = {...legacyPlanBody, planSha256: sha256(stableStringify(legacyPlanBody))};
  const legacyEvidence = {...evidence, testPlan: legacyPlan};
  legacyEvidence.suiteResultsHash = sha256(legacyEvidence.suites);
  assert.equal(validateProtectedValidationEvidence(legacyEvidence, {root, engineTreeHash}), legacyEvidence,
    "old inline input-path release evidence still validates without trace-set files");
  console.log(`test_engine_release_evidence_compact: PASS (${compactBytes} bytes for 600 tests sharing 860 paths)`);
} finally {
  fs.rmSync(root, {recursive: true, force: true});
}
