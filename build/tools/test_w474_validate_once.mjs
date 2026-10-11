import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createTestRuntime} from "./lib/contained_temp.mjs";
import path from "node:path";
import test, {after} from "node:test";
import {
  canonicalTestEnvironment,
  canonicalTestEvidence,
  getCanonicalTestCache,
  recordCanonicalTestResult,
} from "./affected_tests.mjs";
import {recordedSuiteResult, runReleaseSuite} from "./engine_release.mjs";
import {planHardeningSuite} from "./lib/hardening_test_catalog.mjs";
import {sha256} from "./protected_validation_evidence.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const runtime = createTestRuntime(repo, "w474-validate-once");
const root = runtime.directory;
after(() => runtime.finish(true));
const testName = "build/tools/test_fixture_reuse.mjs";
fs.mkdirSync(path.dirname(path.join(root, testName)), {recursive: true});
fs.writeFileSync(path.join(root, testName), "export const fixture = true;\n");
const tree = crypto.createHash("sha256").update("fixture-tree").digest("hex");
const output = "x".repeat(100_000) + "\nPASS fixture\n";
const outputSha256 = crypto.createHash("sha256").update(output).digest("hex");

test("preship, release, and adopt share one normalized identity", () => {
  const init = spawnSync("git", ["init"], {cwd: root, encoding: "utf8", shell: false, windowsHide: true});
  assert.equal(init.status, 0, init.error?.message || init.stderr);
  const first = canonicalTestEnvironment({CI: "1", PRODUCTION_AGENT: "agent", WT_SESSION: "one", PATH: "one", NODE_OPTIONS: "--trace-warnings"});
  const second = canonicalTestEnvironment({CI: "1", PRODUCTION_AGENT: "agent", WT_SESSION: "two", PATH: "two", NODE_OPTIONS: "--trace-warnings"});
  assert.deepEqual(first, second, "launcher and tool lookup noise must not split identities");
  assert.notDeepEqual(first, canonicalTestEnvironment({...second, CI: "0"}), "behavior-changing allowlist values must split identities");

  const trace = {complete: true, inputPaths: [testName]};
  const recorded = recordCanonicalTestResult(root, testName, {candidateTreeHash: tree, status: "passed", outputSha256, output, outputBytes: Buffer.byteLength(output), sourceIsolation: true, trace});
  assert.ok(recorded, "a passing large-output test publishes a reusable record");
  assert.equal(recorded.outputSha256, outputSha256);
  assert.equal(recorded.outputBytes, Buffer.byteLength(output));
  assert.ok(recorded.outputTail.length <= 6000);
  const hit = getCanonicalTestCache(root, testName, {candidateTreeHash: tree});
  assert.equal(hit?.reused, "same-candidate");
  assert.equal(hit.outputSha256, outputSha256);
});

test("initial release with matching preship evidence still invokes policy stress rounds", () => {
  const fixture = path.join(root, "preship-stress");
  fs.mkdirSync(path.join(fixture, "build/tools"), {recursive: true});
  const names = [...new Set([...planHardeningSuite(fixture, "critical"), ...planHardeningSuite(fixture, "stress")])]
    .map(name => `build/tools/${name}`);
  for (const name of names) fs.writeFileSync(path.join(fixture, name), "export const fixture = true;\n");
  // Only this disposable fixture gets a commit; the worktree remains uncommitted.
  for (const args of [["init"], ["add", "."], ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-m", "fixture baseline"]]) {
    const result = spawnSync("git", args, {cwd: fixture, encoding: "utf8", shell: false, windowsHide: true});
    assert.equal(result.status, 0, result.error?.message || result.stderr);
  }
  for (const name of names) assert.ok(recordCanonicalTestResult(fixture, name, {candidateTreeHash: tree, status: "passed", outputSha256,
    sourceIsolation: true, trace: {complete: true, inputPaths: [name]}}));
  const suites = {};
  for (const mode of ["critical", "all", "stress"]) {
    const tests = planHardeningSuite(fixture, mode).map(value => value.includes("/") ? value : `build/tools/${value}`);
    const evidence = canonicalTestEvidence(fixture, tests, {candidateTreeHash: tree});
    assert.equal(evidence.results.length, tests.length);
    suites[mode] = {tests, identitySha256: sha256(evidence.results.map(row => ({test: row.test,
      identitySha256: row.inputIdentity.identitySha256, outputSha256: row.outputSha256})))};
  }
  const receipt = {schemaVersion: 1, kind: "VALIDATION_RECORDED", step: "preship", engineTreeHash: tree,
    suites: {critical: suites.critical, all: suites.all}};
  const file = path.join(fixture, "build/runtime/validation_recorded.json");
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const save = value => fs.writeFileSync(file, JSON.stringify(value));
  for (const mode of ["critical", "all"]) {
    assert.equal(recordedSuiteResult(fixture, mode, tree), null, "per-test passes alone do not prove preship ran a suite");
  }
  save(receipt);
  for (const mode of ["critical", "all"]) {
    assert.equal(recordedSuiteResult(fixture, mode, tree)?.execution, "reused");
    save({...receipt, suites: {...receipt.suites, [mode]: {...suites[mode], tests: []}}});
    assert.equal(recordedSuiteResult(fixture, mode, tree), null, "receipt must cover the exact suite membership");
    save({...receipt, suites: {...receipt.suites, [mode]: {...suites[mode], identitySha256: "0".repeat(64)}}});
    assert.equal(recordedSuiteResult(fixture, mode, tree), null, "receipt must match the current test identities");
    save(receipt);
  }
  assert.equal(recordedSuiteResult(fixture, "stress", tree), null);
  const policy = JSON.parse(fs.readFileSync(path.join(repo, "build/config/engine_release_policy.json"), "utf8"));
  const calls = [];
  const result = runReleaseSuite(fixture, "stress", policy.suites.stress, (executable, args) => {
    calls.push(args);
    return {status: 0, stdout: "PASS test_p_supervisor.mjs#1\n", stderr: ""};
  }, {candidateTreeHash: tree});
  assert.equal(result.status, "passed");
  assert.equal(calls.length, 1, "initial release must launch the stress runner despite matching preship passes");
  assert.deepEqual(calls[0].slice(1), policy.suites.stress);
  save({...receipt, suites});
  assert.equal(recordedSuiteResult(fixture, "stress", tree), null, "preship cannot attest multi-round stress even with matching single-pass identities");
  save({...receipt, engineTreeHash: "0".repeat(64)});
  assert.equal(recordedSuiteResult(fixture, "all", tree), null);
  fs.writeFileSync(file, "{");
  assert.equal(recordedSuiteResult(fixture, "all", tree), null);
});

