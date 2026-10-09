#!/usr/bin/env node
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {canonicalTestEnvironment, canonicalTestEvidence, getCanonicalTestCache, readTraceSet, runAffectedTests, tracedTestEnvironment} from "./affected_tests.mjs";
import {createProtectedValidationEvidence, sha256, validateProtectedValidationEvidence} from "./protected_validation_evidence.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("canonical-reuse-");
const write = (relative, body) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, body); };
const git = (...args) => {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr || result.error?.message}`);
  return String(result.stdout || "").trim();
};
const commit = message => { git("add", "-A"); git("commit", "-m", message); };
const count = relative => fs.existsSync(path.join(root, relative)) ? fs.readFileSync(path.join(root, relative), "utf8").trim().split(/\r?\n/).filter(Boolean).length : 0;
const hash = n => String(n).repeat(64);
const testName = "build/tools/test_fixture_reuse.mjs";
const previousCandidate = process.env.TEST_PLAN_CANDIDATE_TREE_HASH;
const restoreCandidate = () => { if (previousCandidate === undefined) delete process.env.TEST_PLAN_CANDIDATE_TREE_HASH; else process.env.TEST_PLAN_CANDIDATE_TREE_HASH = previousCandidate; };

try {
  write(".gitattributes", "* -text\n");
  write("build/config/affected_tests.json", JSON.stringify({schemaVersion: 1, mappings: [{path: "build/tools/mapped_target.mjs", tests: [testName]}]}));
  write("build/tools/dependency.mjs", "export const value = 1;\n");
  write("build/tools/mapped_target.mjs", "export const mapped = 1;\n");
  write("build/config/child_input.json", '{"value":1}\n');
  write("build/tools/child_script.mjs", [
    'import fs from "node:fs";',
    'const input = JSON.parse(fs.readFileSync("build/config/child_input.json", "utf8"));',
    'process.exit(input.value === 1 ? 0 : 1);',
  ].join("\n") + "\n");
  write(testName, [
    'import {spawnSync} from "node:child_process";',
    'import fs from "node:fs";',
    'import path from "node:path";',
    'import {value} from "./dependency.mjs";',
    'fs.mkdirSync("build/runtime", {recursive: true});',
    'fs.appendFileSync("build/runtime/executions.log", "run\\n");',
    'const child = spawnSync(process.execPath, [path.join("build", "tools", "child_script.mjs")], {shell: false});',
    'process.exit(value === 1 && child.status === 0 ? 0 : 1);',
  ].join("\n") + "\n");
  write("build/tools/test_fixture_missing_tool.mjs", [
    'import {spawnSync} from "node:child_process";',
    'import fs from "node:fs";',
    'fs.mkdirSync("build/runtime", {recursive: true});',
    'fs.appendFileSync("build/runtime/missing.log", "run\\n");',
    'spawnSync("w454-missing-tool-fixture", [], {shell: false});',
  ].join("\n") + "\n");
  git("init", "-b", "main"); git("config", "user.name", "Fixture"); git("config", "user.email", "fixture@example.invalid"); git("config", "commit.gpgsign", "false"); commit("fixture");
} catch (error) {
  restoreCandidate(); removeTempDirSafe(root); throw error;
}

test("unchanged-closure test reused after an unrelated commit", () => {
  try {
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash(1);
    const first = runAffectedTests(root, [testName], {status: () => "", stdio: "pipe"});
    assert.equal(first[0].status, "passed");
    const record = getCanonicalTestCache(root, testName, {candidateTreeHash: hash(1)});
    assert.equal(record.cacheScope, "traced");
    const inputs = readTraceSet(root, record.traceSetSha256);
    for (const input of ["build/tools/dependency.mjs", "build/tools/child_script.mjs", "build/config/child_input.json", "build/tools/mapped_target.mjs"])
      assert.ok(inputs.includes(input), `trace binds ${input}`);
    assert.equal(count("build/runtime/executions.log"), 1);
    write("build/tools/unrelated.mjs", "export const unrelated = true;\n"); commit("unrelated change");
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash(2);
    const second = runAffectedTests(root, [testName], {status: () => "", stdio: "pipe"});
    assert.equal(second[0].reused, "traced-inputs");
    assert.equal(count("build/runtime/executions.log"), 1);
    const evidence = canonicalTestEvidence(root, [testName], {candidateTreeHash: hash(2)});
    assert.equal(evidence.results[0].execution, "reused");
    assert.equal(evidence.results[0].reusedResult.kind, "isolated-record");
    const planBody = {schemaVersion: 1, candidateEngineTreeHash: hash(2), stressRequired: false,
      suites: {targeted: [testName], critical: [testName], all: [testName], stress: []}, inputs: evidence.inputs, results: evidence.results};
    const testPlan = {...planBody, planSha256: sha256(planBody)};
    const suites = ["critical", "all"].map(mode => ({mode, status: "passed", failed: 0, outputSha256: hash(3), outputLineCount: 1}));
    suites.push({mode: "stress", status: "not-required", failed: 0});
    const protectedEvidence = createProtectedValidationEvidence({sourceCommit: git("rev-parse", "HEAD"), engineTreeHash: hash(2), protectedFiles: {}, suites,
      stressRequired: false, testPlan, generatedAt: "2026-09-27T00:00:00.000Z"});
    assert.equal(validateProtectedValidationEvidence(protectedEvidence, {engineTreeHash: hash(2)}), protectedEvidence);
    const tampered = structuredClone(protectedEvidence);
    tampered.testPlan.results[0].reusedResult.kind = undefined;
    const {planSha256: _old, ...body} = tampered.testPlan; tampered.testPlan.planSha256 = sha256(body);
    assert.throws(() => validateProtectedValidationEvidence(tampered, {engineTreeHash: hash(2)}), /not bound to a prior annotated release/);
  } finally { restoreCandidate(); }
});

test("changed dependency or mapped path forces rerun", () => {
  try {
    fs.writeFileSync(path.join(root, "build/config/child_input.json"), '{"value":1,"note":"x"}\n'); commit("change child input");
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash(3); runAffectedTests(root, [testName], {status: () => "", stdio: "pipe"});
    assert.equal(count("build/runtime/executions.log"), 2);
    fs.writeFileSync(path.join(root, "build/tools/mapped_target.mjs"), "export const mapped = 2;\n"); commit("change mapped path");
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash(4); runAffectedTests(root, [testName], {status: () => "", stdio: "pipe"});
    assert.equal(count("build/runtime/executions.log"), 3);
    fs.appendFileSync(path.join(root, "build/tools/dependency.mjs"), "// changed dependency\n"); commit("change import dependency");
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash(5); runAffectedTests(root, [testName], {status: () => "", stdio: "pipe"});
    assert.equal(count("build/runtime/executions.log"), 4);
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash(6);
    assert.equal(runAffectedTests(root, [testName], {status: () => "", stdio: "pipe"})[0].reused, "traced-inputs");
    assert.equal(count("build/runtime/executions.log"), 4);
  } finally { restoreCandidate(); }
});

test("child-process test with unresolvable spawn target stays candidate-scoped", () => {
  try {
    const name = "build/tools/test_fixture_missing_tool.mjs";
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash(7);
    runAffectedTests(root, [name], {status: () => "", stdio: "pipe"});
    const record = getCanonicalTestCache(root, name, {candidateTreeHash: hash(7)});
    assert.equal(record.cacheScope, "candidate");
    assert.ok(record.traceFallback.includes("unresolved-tool:w454-missing-tool-fixture"));
    write("build/tools/after_missing_tool.mjs", "export const after = true;\n"); commit("unrelated after missing tool");
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash(8);
    runAffectedTests(root, [name], {status: () => "", stdio: "pipe"});
    assert.equal(count("build/runtime/missing.log"), 2);
    assert.equal(getCanonicalTestCache(root, name, {candidateTreeHash: hash(9)}), null);
  } finally { restoreCandidate(); }
});

test("session noise does not split the test environment", () => {
  const keys = ["WT_SESSION", "TERM_SESSION_ID", "CODEX_THREAD_ID", "CLAUDECODE", "npm_config_cache", "npm_lifecycle_event", "npm_execpath", "PRODUCTION_AGENT", "CI", "TQP_QUIET"];
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  try {
    Object.assign(process.env, {WT_SESSION: "fixture", TERM_SESSION_ID: "fixture", CODEX_THREAD_ID: "fixture", CLAUDECODE: "fixture",
      npm_config_cache: "fixture", npm_lifecycle_event: "fixture", npm_execpath: "fixture", PRODUCTION_AGENT: "fixture-agent", CI: "fixture-ci"});
    delete process.env.TQP_QUIET;
    const clean = canonicalTestEnvironment();
    for (const key of ["WT_SESSION", "TERM_SESSION_ID", "CODEX_THREAD_ID", "CLAUDECODE", "npm_config_cache", "npm_lifecycle_event"]) assert.equal(clean[key], undefined);
    assert.equal(clean.npm_execpath, "fixture"); assert.equal(clean.PRODUCTION_AGENT, "fixture-agent"); assert.equal(clean.CI, "fixture-ci"); assert.equal(clean.TQP_QUIET, "1");
    process.env.TQP_QUIET = "0"; assert.equal(canonicalTestEnvironment().TQP_QUIET, "1");
    assert.equal(Object.keys(tracedTestEnvironment()).some(key => /^(?:PATH|Path)$/i.test(key)), false);
  } finally { for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
});

test("per-run launcher values do not split traced identities (runs 24-27: 0 cross-run reuse)", () => {
  const volatile = ["BOOTSTRAP_ROOT", "BOOTSTRAP_SNAPSHOT", "SHIP_SNAPSHOT", "BAGGAGE", "SENTRY-TRACE", "CLAUDE_PID", "CLAUDE_EFFORT", "CHROME_CRASHPAD_PIPE_NAME", "FPS_BROWSER_APP_PROFILE_STRING"];
  const saved = Object.fromEntries(volatile.map(key => [key, process.env[key]]));
  try {
    for (const key of volatile) process.env[key] = "run-a";
    const first = JSON.stringify(tracedTestEnvironment());
    for (const key of volatile) process.env[key] = "run-b";
    assert.equal(JSON.stringify(tracedTestEnvironment()), first);
    for (const key of volatile) assert.equal(canonicalTestEnvironment()[key], undefined);
  } finally { for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
  const source = fs.readFileSync(new URL("./affected_tests.mjs", import.meta.url), "utf8");
  assert.ok(source.includes("environmentKeyDigests: environmentKeyDigests()"), "traced records carry per-key environment digests");
  assert.ok(source.includes("CACHE_ENV_DRIFT keys="), "affected-test summary names environment keys that split identities");
});

test("a tampered trace set is never reused", () => {
  try {
    const record = getCanonicalTestCache(root, testName, {candidateTreeHash: hash(6)});
    const traceDir = path.join(root, ".git", "canonical_test_traces");
    fs.writeFileSync(path.join(traceDir, `${record.traceSetSha256}.json`), '{"schemaVersion":1,"inputPaths":[]}\n');
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash(10);
    assert.equal(getCanonicalTestCache(root, testName, {candidateTreeHash: hash(10)}), null);
    runAffectedTests(root, [testName], {status: () => "", stdio: "pipe"});
    assert.equal(count("build/runtime/executions.log"), 5);
  } finally { restoreCandidate(); removeTempDirSafe(root); }
});
