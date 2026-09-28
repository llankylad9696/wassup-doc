#!/usr/bin/env node
// The release's affected-tests phase runs as a parallel pool (it ran one test at a time: 64 tests, 6 minutes,
// 2026-09-26). Results keep order, failures are reported (or thrown), serial-only tests run after the pool.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {canonicalTestEvidence, canonicalTestInputIdentity, getCanonicalTestCache, recordCanonicalTestResult, runAffectedTests, seedCanonicalTestCache} from "./affected_tests.mjs";
import {discoverHardeningTests, hardeningTestCommand, hardeningTestResource} from "./lib/hardening_test_catalog.mjs";
import {isSerialOnlyTest, testTimeoutMs} from "./lib/test_timeouts.mjs";
import {createProtectedValidationEvidence, stableStringify, validateProtectedValidationEvidence} from "./protected_validation_evidence.mjs";

assert.equal(isSerialOnlyTest("engine/tests/test_pipeline_e2e_fixture.mjs"), true, "the two-render fixture runs alone");
assert.equal(testTimeoutMs("test_pipeline_e2e_fixture.mjs"), 360_000, "the fixture has a bounded six-minute timeout");
assert.equal(hardeningTestResource("build/tools/test_engine_release_train.mjs"), "git-heavy");
assert.equal(hardeningTestResource("engine/tests/test_pipeline_e2e_fixture.mjs"), "gpu");
{
  // Class guard: every test that builds git worktrees/channels must be kept out of the shared pool.
  const {GIT_HEAVY_SOURCE_PATTERN} = await import("./lib/hardening_test_catalog.mjs");
  const unclassified = [];
  for (const dir of ["build/tools", "engine/tests"]) {
    for (const entry of fs.readdirSync(path.join(process.cwd(), dir))) {
      if (!/^test_.*\.mjs$|\.test\.mjs$/u.test(entry) || entry === "test_architecture_regressions.mjs" || entry === "test_affected_tests_pool.mjs") continue;
      const source = fs.readFileSync(path.join(process.cwd(), dir, entry), "utf8");
      if (GIT_HEAVY_SOURCE_PATTERN.test(source) && hardeningTestResource(entry) === "general") unclassified.push(`${dir}/${entry}`);
    }
  }
  assert.deepEqual(unclassified, [], "worktree/channel-building tests must be classified non-general in hardening_test_catalog.mjs");
}
assert.deepEqual(hardeningTestCommand("build/tools/tests/control_plane_writer.test.mjs", "fixture").slice(1, 3), ["--test", "fixture"], "node:test entries use their canonical runner invocation");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "affected-pool-"));
const write = (relative, body) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, body); };
try {
  const identityTest = "build/tools/test_identity.mjs", baselineTree = "1".repeat(64), candidateTree = "2".repeat(64), sourceCommit = "a".repeat(40);
  write("build/config/affected_tests.json", JSON.stringify({schemaVersion: 1, mappings: []}));
  write("build/tools/dependency.mjs", "export const value = 1;\n");
  write(identityTest, "import {value} from './dependency.mjs'; console.log(value);\n");
  const identity = canonicalTestInputIdentity(root, identityTest, {candidateTreeHash: baselineTree});
  assert.equal(identity.cacheScope, "input-closure", "a closed, unmapped deterministic test is baseline-reusable");
  recordCanonicalTestResult(root, identityTest, {candidateTreeHash: baselineTree, sourceCommit, status: "passed", outputSha256: "b".repeat(64), sourceIsolation: true});
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, "build/runtime/canonical_test_results.json"), "utf8")).records.some(row => "fileHashes" in row), false, "cache records stay compact: inputClosureSha256 binds the per-file hashes");
  assert.ok(getCanonicalTestCache(root, identityTest, {candidateTreeHash: baselineTree}), "a compact record is still reusable");
  const cacheEvidence = canonicalTestEvidence(root, [identityTest], {candidateTreeHash: baselineTree});
  const testPlanBody = {schemaVersion: 1, candidateEngineTreeHash: baselineTree, stressRequired: false,
    suites: {targeted: [identityTest], critical: [identityTest], all: [identityTest], stress: []},
    inputs: cacheEvidence.inputs, results: cacheEvidence.results};
  const testPlan = {...testPlanBody, planSha256: crypto.createHash("sha256").update(stableStringify(testPlanBody)).digest("hex")};
  const suiteRows = ["critical", "all"].map(mode => ({mode, status: "passed", failed: 0, outputSha256: "c".repeat(64), outputLineCount: 1}));
  suiteRows.push({mode: "stress", status: "not-required", failed: 0});
  const baselineEvidence = createProtectedValidationEvidence({sourceCommit, engineTreeHash: baselineTree, protectedFiles: {}, suites: suiteRows,
    stressRequired: false, testPlan, generatedAt: "2026-09-27T00:00:00.000Z"});
  baselineEvidence.tagName = "engine-release-" + baselineTree;
  assert.equal(validateProtectedValidationEvidence(baselineEvidence, {engineTreeHash: baselineTree}), baselineEvidence, "canonical test plan validates against the candidate hash");
  assert.equal(seedCanonicalTestCache(root, baselineEvidence), 1, "a validated result can seed the next candidate cache");
  assert.equal(getCanonicalTestCache(root, identityTest, {candidateTreeHash: candidateTree, allowBaseline: true})?.reused, "input-closure",
    "cross-release reuse requires matching test, dependency closure, runtime and environment identities");
  const corruptEvidence = structuredClone(baselineEvidence);
  corruptEvidence.testPlan.results[0].inputIdentity.inputClosureSha256 = "d".repeat(64);
  const {planSha256: _discardedPlanHash, ...corruptPlanBody} = corruptEvidence.testPlan;
  corruptEvidence.testPlan.planSha256 = crypto.createHash("sha256").update(stableStringify(corruptPlanBody)).digest("hex");
  assert.throws(() => validateProtectedValidationEvidence(corruptEvidence, {engineTreeHash: baselineTree}), /input closure hash is invalid/,
    "re-hashing a tampered plan cannot hide an incomplete or altered input proof");
  write("build/config/affected_tests.json", JSON.stringify({schemaVersion: 1, mappings: [{path: "build/tools/producer.mjs", tests: [identityTest]}]}));
  const mappedTree = "5".repeat(64);
  const mappedIdentity = canonicalTestInputIdentity(root, identityTest, {candidateTreeHash: mappedTree});
  assert.equal(mappedIdentity.cacheScope, "candidate", "override-mapped tests bind their cache to the exact candidate tree");
  recordCanonicalTestResult(root, identityTest, {candidateTreeHash: mappedTree, sourceCommit, status: "passed", outputSha256: "e".repeat(64), sourceIsolation: true});
  assert.equal(getCanonicalTestCache(root, identityTest, {candidateTreeHash: "6".repeat(64), allowBaseline: true}), null,
    "candidate-bound tests cannot inherit baseline passes");

  const log = path.join(root, "order.log").replaceAll("\\", "/");
  const stamp = (name, delay = 0) => `import fs from "node:fs"; const log=${JSON.stringify(log)}; fs.appendFileSync(log,${JSON.stringify(`start-${name}\n`)}); setTimeout(()=>fs.appendFileSync(log,${JSON.stringify(`end-${name}\n`)}),${delay});`;
  write("build/tools/test_ok_a.mjs", `${stamp("a")} setTimeout(() => {}, 300);`);
  write("build/tools/test_ok_b.mjs", `${stamp("b")} setTimeout(() => {}, 300);`);
  write("build/tools/test_fails.mjs", `${stamp("f")} console.error("boom"); process.exit(3);`);
  write("build/tools/test_engine_release_train.mjs", `${stamp("git-heavy", 500)}`);
  write("build/tools/test_treatment_fixture_render.mjs", `${stamp("gpu-a", 250)}`);
  write("build/tools/test_pipeline_e2e_fixture.mjs", `${stamp("gpu-b", 250)}`);
  const tests = ["build/tools/test_engine_release_train.mjs", "build/tools/test_ok_a.mjs", "build/tools/test_fails.mjs", "build/tools/test_ok_b.mjs", "build/tools/test_treatment_fixture_render.mjs", "build/tools/test_pipeline_e2e_fixture.mjs"];
  const rows = runAffectedTests(root, tests, {status: () => "", continueOnFailure: true, stdio: "pipe", concurrency: 3});
  assert.deepEqual(rows.map(row => row.test), tests, "results keep the requested order");
  assert.deepEqual(rows.map(row => row.status), ["passed", "passed", "failed", "passed", "passed", "passed"], "each test's own outcome is reported");
  assert.equal(rows[2].exitCode, 3); assert.match(rows[2].output, /boom/);
  const events = fs.readFileSync(log, "utf8").trim().split(/\r?\n/);
  assert(events.indexOf("start-git-heavy") < events.indexOf("end-gpu-a"), "Git-heavy fixture overlaps GPU lane");
  assert(events.indexOf("start-gpu-a") < events.indexOf("end-git-heavy"), "GPU fixture overlaps Git-heavy lane");
  assert(events.indexOf("end-gpu-a") < events.indexOf("start-gpu-b"), "GPU fixtures remain on one exclusive lane");
  const nested = path.join(root, "build/tools/tests/control_plane_writer.test.mjs"); fs.mkdirSync(path.dirname(nested), {recursive: true}); fs.writeFileSync(nested, "import test from 'node:test'; test('fixture',()=>{});\n");
  assert(discoverHardeningTests(root).includes("build/tools/tests/control_plane_writer.test.mjs"), "nested node:test files join the canonical all-suite inventory");
  assert.throws(() => runAffectedTests(root, tests, {status: () => "", continueOnFailure: false, stdio: "pipe", concurrency: 3}), /affected test failed: build\/tools\/test_fails\.mjs/);
  console.log("test_affected_tests_pool: PASS (shared inventory, ordered results, resource lanes, failure reporting)");
} finally { fs.rmSync(root, {recursive: true, force: true}); }
{
  // Release coordination state must not change a test's input identity: the owning release exports its marker
  // id to children, and identities recorded with it must match evidence computed without it (2026-09-28).
  const {spawnSync} = await import("node:child_process");
  const probe = `import {canonicalTestInputIdentity} from ${JSON.stringify(new URL("./affected_tests.mjs", import.meta.url).href)};process.stdout.write(canonicalTestInputIdentity(process.cwd(), "build/tools/test_rule_registry.mjs", {candidateTreeHash: "c".repeat(64)}).identitySha256);`;
  const run = extra => spawnSync(process.execPath, ["--input-type=module", "-e", probe], {cwd: process.cwd(), encoding: "utf8", env: {...process.env, ...extra}, shell: false});
  const without = run({}), withMarker = run({TQP_RELEASE_MARKER_ID: "release-marker-under-test"});
  assert.equal(without.status, 0, without.stderr); assert.equal(withMarker.status, 0, withMarker.stderr);
  assert.equal(withMarker.stdout, without.stdout, "the release marker env var is excluded from test input identity");
  console.log("test_affected_tests_pool: PASS (release marker env excluded from identity)");
}
{
  // Runtime state must never be a test input: it changes during every release (canonical cache, ledger, journal).
  const {VOLATILE_RUNTIME_INPUT} = await import("./affected_tests.mjs");
  const identity = canonicalTestInputIdentity(process.cwd(), "build/tools/test_adaptive_contract.mjs", {candidateTreeHash: "d".repeat(64)});
  const volatile = identity.fileHashes.map(file => file.path).filter(file => VOLATILE_RUNTIME_INPUT.test(file));
  assert.deepEqual(volatile, [], "runtime state files are excluded from test input identity");
  assert.ok(VOLATILE_RUNTIME_INPUT.test("build/runtime/canonical_test_results.json") && VOLATILE_RUNTIME_INPUT.test("build/stage_journal.json"));
  console.log("test_affected_tests_pool: PASS (runtime state excluded from identity)");
}
