#!/usr/bin/env node
// The release's affected-tests phase runs as a parallel pool (it ran one test at a time: 64 tests, 6 minutes,
// 2026-09-26). Results keep order, failures are reported (or thrown), serial-only tests run after the pool.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {canonicalTestEnvironment, canonicalTestEvidence, canonicalTestInputIdentity, getCanonicalTestCache, recordCanonicalTestResult, runAffectedTests, seedCanonicalTestCache, selectPreshipTests} from "../affected_tests.mjs";
import {discoverHardeningTests, hardeningTestCommand, hardeningTestResource, planHardeningSuite} from "../lib/hardening_test_catalog.mjs";
import {isSerialOnlyTest, testTimeoutMs} from "../lib/test_timeouts.mjs";
import {releaseMarkerPath} from "../lib/release_marker.mjs";
import {createProtectedValidationEvidence, stableStringify, validateProtectedValidationEvidence} from "../protected_validation_evidence.mjs";
import {makeTestTempDir, removeTempDirSafe} from "../lib/test_temp.mjs";

const poolGroup=process.env.W533_POOL_GROUP;
if(poolGroup==="reuse") {
assert.equal(testTimeoutMs("build/tools/test_channel_init_portability.mjs"), 480_000, "git-heavy tests share the bounded release-train timeout");
assert.equal(hardeningTestResource("build/tools/test_channel_init_portability.mjs"), "git-heavy");
{
  // Class guard: every test that builds git worktrees/channels must be kept out of the shared pool.
  const {GIT_HEAVY_SOURCE_PATTERN} = await import("../lib/hardening_test_catalog.mjs");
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
assert.ok(selectPreshipTests(process.cwd(), {base: "HEAD", head: "HEAD"}).includes("engine/tests/pool_first_w103_offline.test.mjs"), "the W103 offline publication fixture is part of every preship suite");
const allHardeningTests = new Set(planHardeningSuite(process.cwd(), "all"));
assert.ok(planHardeningSuite(process.cwd(), "critical").every(test => allHardeningTests.has(test)),
  "preship all-suite coverage includes every protected critical test before release reuse");

}
const root = makeTestTempDir("affected-pool-");
const write = (relative, body) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, body); };
try {
  if(poolGroup==="reuse") {
  // Preship and engine:release are separate processes. Ship-parent identity is lifecycle metadata,
  // so a same-tree cache hit must survive that environment difference; a changed candidate must not.
  {
    const releaseReuseRoot = path.join(root, "preship-release-reuse");
    const reuseTest = "build/tools/test_preship_release_reuse.mjs";
    const treeA = "a".repeat(64), treeB = "b".repeat(64), treeC = "c".repeat(64);
    write(path.relative(root, path.join(releaseReuseRoot, "build/config/affected_tests.json")), JSON.stringify({schemaVersion: 1,
      mappings: [{path: "build/tools/producer.mjs", tests: [reuseTest]}]}));
    write(path.relative(root, path.join(releaseReuseRoot, "build/tools/producer.mjs")), "export const value = 1;\n");
    write(path.relative(root, path.join(releaseReuseRoot, reuseTest)), [
      'import fs from "node:fs";',
      'fs.mkdirSync("build/runtime", {recursive: true});',
      'fs.appendFileSync("build/runtime/executions.log", "run\\n");',
    ].join("\n") + "\n");
    const git = (...args) => {
      const result = spawnSync("git", args, {cwd: releaseReuseRoot, encoding: "utf8", windowsHide: true, shell: false});
      assert.equal(result.status, 0, result.stderr);
      return String(result.stdout || "").trim();
    };
    git("init", "-b", "main");
    git("config", "user.name", "Fixture");
    git("config", "user.email", "fixture@example.invalid");
    git("config", "commit.gpgsign", "false");
    git("add", "-A");
    git("commit", "-m", "preship release reuse fixture");
    git("reset", "--hard", "HEAD");
    const previousCandidate = process.env.TEST_PLAN_CANDIDATE_TREE_HASH;
    const previousShipParent = process.env.TQP_SHIP_PARENT_PID;
    try {
      delete process.env.TQP_SHIP_PARENT_PID;
      process.env.TEST_PLAN_CANDIDATE_TREE_HASH = treeA;
      const preship = runAffectedTests(releaseReuseRoot, [reuseTest], {status: () => "", stdio: "pipe"});
      assert.equal(preship[0].status, "passed", "preship computes and stores the candidate-bound result");
      assert.equal(fs.readFileSync(path.join(releaseReuseRoot, "build/runtime/executions.log"), "utf8").trim().split(/\r?\n/).length, 1);
      process.env.TQP_SHIP_PARENT_PID = "9123";
      assert.equal(canonicalTestEnvironment().TQP_SHIP_PARENT_PID, undefined, "ship parent PID does not alter test identity");
      const release = runAffectedTests(releaseReuseRoot, [reuseTest], {status: () => "", stdio: "pipe"});
      assert.equal(release[0].reused, "same-candidate", "engine:release reuses the preship pass on the same tree");
      assert.equal(fs.readFileSync(path.join(releaseReuseRoot, "build/runtime/executions.log"), "utf8").trim().split(/\r?\n/).length, 1,
        "the same-tree release does not execute the test again");
      process.env.TEST_PLAN_CANDIDATE_TREE_HASH = treeB;
      const changed = runAffectedTests(releaseReuseRoot, [reuseTest], {status: () => "", stdio: "pipe"});
      assert.equal(changed[0].reused, "traced-inputs", "an unchanged traced input set is reused on a new tree (W454A)");
      assert.equal(fs.readFileSync(path.join(releaseReuseRoot, "build/runtime/executions.log"), "utf8").trim().split(/\r?\n/).length, 1,
        "an unchanged traced input set does not execute again");
      fs.appendFileSync(path.join(releaseReuseRoot, "build/tools/producer.mjs"), "export const more = 2;\n");
      git("add", "-A"); git("commit", "-m", "change mapped producer");
      process.env.TEST_PLAN_CANDIDATE_TREE_HASH = treeC;
      const remapped = runAffectedTests(releaseReuseRoot, [reuseTest], {status: () => "", stdio: "pipe"});
      assert.equal(remapped[0].reused, undefined, "a changed mapped path re-runs the test");
      assert.equal(fs.readFileSync(path.join(releaseReuseRoot, "build/runtime/executions.log"), "utf8").trim().split(/\r?\n/).length, 2);
    } finally {
      if (previousCandidate === undefined) delete process.env.TEST_PLAN_CANDIDATE_TREE_HASH;
      else process.env.TEST_PLAN_CANDIDATE_TREE_HASH = previousCandidate;
      if (previousShipParent === undefined) delete process.env.TQP_SHIP_PARENT_PID;
      else process.env.TQP_SHIP_PARENT_PID = previousShipParent;
    }
  }

  }
  if(poolGroup==="identity") {
  const identityTest = "build/tools/test_identity.mjs", baselineTree = "1".repeat(64), candidateTree = "2".repeat(64), sourceCommit = "a".repeat(40);
  write("build/config/affected_tests.json", JSON.stringify({schemaVersion: 1, mappings: []}));
  write("build/tools/dependency.mjs", "export const value = 1;\n");
  write(identityTest, "import {value} from './dependency.mjs'; console.log(value);\n");
  const identity = canonicalTestInputIdentity(root, identityTest, {candidateTreeHash: baselineTree});
  assert.equal(identity.cacheScope, "input-closure", "a closed, unmapped deterministic test is baseline-reusable");
  recordCanonicalTestResult(root, identityTest, {candidateTreeHash: baselineTree, sourceCommit, status: "passed", outputSha256: "b".repeat(64), sourceIsolation: true});
  assert.equal(JSON.parse(fs.readFileSync(path.join(path.dirname(releaseMarkerPath(root)), "canonical_test_results.json"), "utf8")).records.some(row => "fileHashes" in row), false, "cache records stay compact: inputClosureSha256 binds the per-file hashes");
  assert.ok(getCanonicalTestCache(root, identityTest, {candidateTreeHash: baselineTree}), "a compact record is still reusable");
  const cacheEvidence = canonicalTestEvidence(root, [identityTest], {candidateTreeHash: baselineTree});
  const canonicalEvidenceBeforeUnrelatedCacheEntry = structuredClone(cacheEvidence);
  write("build/tools/test_unrelated_evidence.mjs", "console.log('unrelated');\n");
  recordCanonicalTestResult(root, "build/tools/test_unrelated_evidence.mjs", {candidateTreeHash: baselineTree, sourceCommit,
    status: "passed", outputSha256: "f".repeat(64), sourceIsolation: true});
  assert.deepEqual(canonicalTestEvidence(root, [identityTest], {candidateTreeHash: baselineTree}), canonicalEvidenceBeforeUnrelatedCacheEntry,
    "indexed canonical-plan lookup preserves the same proof when unrelated cache rows are present");
  const testPlanBody = {schemaVersion: 1, candidateEngineTreeHash: baselineTree, stressRequired: false,
    suites: {targeted: [identityTest], critical: [identityTest], all: [identityTest], stress: []},
    inputs: cacheEvidence.inputs, results: cacheEvidence.results};
  const testPlan = {...testPlanBody, planSha256: crypto.createHash("sha256").update(stableStringify(testPlanBody)).digest("hex")};
  const suiteRows = ["critical", "all"].map(mode => ({mode, status: "passed", failed: 0, outputSha256: "c".repeat(64), outputLineCount: 1}));
  suiteRows.push({mode: "stress", status: "not-required", failed: 0});
  const baselineEvidence = createProtectedValidationEvidence({sourceCommit, engineTreeHash: baselineTree, protectedFiles: {}, suites: suiteRows,
    stressRequired: false, testPlan, generatedAt: "2026-09-27T00:00:00.000Z"});
  baselineEvidence.tagName = "engine-release-" + baselineTree;
  assert.equal(validateProtectedValidationEvidence(baselineEvidence, {root, engineTreeHash: baselineTree}), baselineEvidence, "canonical test plan validates against the candidate hash");
  assert.equal(seedCanonicalTestCache(root, baselineEvidence), 1, "a validated result can seed the next candidate cache");
  assert.equal(getCanonicalTestCache(root, identityTest, {candidateTreeHash: candidateTree, allowBaseline: true})?.reused, "input-closure",
    "cross-release reuse requires matching test, dependency closure, runtime and environment identities");
  const otherCandidateTree = "3".repeat(64);
  recordCanonicalTestResult(root, identityTest, {candidateTreeHash: otherCandidateTree, sourceCommit, status: "passed", outputSha256: "d".repeat(64), sourceIsolation: true});
  assert.equal(getCanonicalTestCache(root, identityTest, {candidateTreeHash: baselineTree})?.sourceEngineTreeHash, baselineTree,
    "cache keys retain separate source-isolated results for each engine tree and test identity");
  assert.equal(getCanonicalTestCache(root, identityTest, {candidateTreeHash: candidateTree, allowBaseline: true})?.reused, "input-closure",
    "an unrelated candidate result cannot replace a trusted baseline entry");
  const corruptEvidence = structuredClone(baselineEvidence);
  corruptEvidence.testPlan.results[0].inputIdentity.inputClosureSha256 = "d".repeat(64);
  const {planSha256: _discardedPlanHash, ...corruptPlanBody} = corruptEvidence.testPlan;
  corruptEvidence.testPlan.planSha256 = crypto.createHash("sha256").update(stableStringify(corruptPlanBody)).digest("hex");
  assert.throws(() => validateProtectedValidationEvidence(corruptEvidence, {root, engineTreeHash: baselineTree}), /input closure hash is invalid/,
    "re-hashing a tampered plan cannot hide an incomplete or altered input proof");
  write("build/config/affected_tests.json", JSON.stringify({schemaVersion: 1, mappings: [{path: "build/tools/producer.mjs", tests: [identityTest]}]}));
  const mappedTree = "5".repeat(64);
  const mappedIdentity = canonicalTestInputIdentity(root, identityTest, {candidateTreeHash: mappedTree});
  assert.equal(mappedIdentity.cacheScope, "input-closure", "override-mapped tests add the mapped path to their input closure (W454A)");
  assert.ok(mappedIdentity.fileHashes.some(row => row.path === "build/tools/producer.mjs") === fs.existsSync(path.join(root, "build/tools/producer.mjs")), "the mapped path is part of the closure when it exists");
  recordCanonicalTestResult(root, identityTest, {candidateTreeHash: mappedTree, sourceCommit, status: "passed", outputSha256: "e".repeat(64), sourceIsolation: true});
  assert.equal(getCanonicalTestCache(root, identityTest, {candidateTreeHash: "6".repeat(64)})?.reused, "input-closure",
    "an identity-equal isolated pass is reused on another tree");

  }
  if(poolGroup==="shared") {
  // A preship checkout and ENG-rel share Git's common directory, so only exact candidate+input identities cross over.
  {
    const sharedRoot = path.join(root, "shared-cache-main"), releaseRoot = path.join(root, "shared-cache-release");
    const writeShared = (cwd, relative, body) => {
      const file = path.join(cwd, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, body);
    };
    const git = (cwd, args) => {
      const result = spawnSync("git", args, {cwd, encoding: "utf8", windowsHide: true, shell: false});
      assert.equal(result.status, 0, `${args.join(" ")}: ${result.error?.message || result.stderr}`);
      return String(result.stdout || "").trim();
    };
    fs.mkdirSync(sharedRoot, {recursive: true});
    writeShared(sharedRoot, ".gitattributes", "* -text\n");
    writeShared(sharedRoot, "build/config/affected_tests.json", JSON.stringify({schemaVersion: 1, mappings: []}));
    writeShared(sharedRoot, "build/tools/test_shared_cache.mjs", "import {value} from './shared_dependency.mjs'; console.log(value);\n");
    writeShared(sharedRoot, "build/tools/shared_dependency.mjs", "export const value = 1;\n");
    writeShared(sharedRoot, "build/tools/test_changed_cache.mjs", "import {value} from './changed_dependency.mjs'; console.log(value);\n");
    writeShared(sharedRoot, "build/tools/changed_dependency.mjs", "export const value = 1;\n");
    git(sharedRoot, ["init", "-b", "main"]);
    git(sharedRoot, ["config", "user.name", "Fixture"]);
    git(sharedRoot, ["config", "user.email", "fixture@example.invalid"]);
    git(sharedRoot, ["config", "commit.gpgsign", "false"]);
    git(sharedRoot, ["add", "-A"]);
    git(sharedRoot, ["commit", "-m", "shared-cache fixture"]);
    git(sharedRoot, ["reset", "--hard", "HEAD"]);
    const sourceCommit = git(sharedRoot, ["rev-parse", "HEAD"]), treeHash = "9".repeat(64);
    git(sharedRoot, ["worktree", "add", "--detach", releaseRoot, sourceCommit]);
    const sharedTest = "build/tools/test_shared_cache.mjs";
    canonicalTestInputIdentity(sharedRoot, sharedTest, {candidateTreeHash: treeHash});
    recordCanonicalTestResult(sharedRoot, sharedTest, {candidateTreeHash: treeHash, sourceCommit, status: "passed", outputSha256: "f".repeat(64), sourceIsolation: true});
    const changedTest = "build/tools/test_changed_cache.mjs";
    canonicalTestInputIdentity(sharedRoot, changedTest, {candidateTreeHash: treeHash});
    recordCanonicalTestResult(sharedRoot, changedTest, {candidateTreeHash: treeHash, sourceCommit, status: "passed", outputSha256: "e".repeat(64), sourceIsolation: true});
    assert.ok(fs.existsSync(path.join(sharedRoot, ".git", "canonical_test_results.json")), "canonical test results live beside shared Git coordination state");
    const linkedHit = getCanonicalTestCache(releaseRoot, sharedTest, {candidateTreeHash: treeHash});
    assert.equal(linkedHit?.sourceCommit, sourceCommit,
      "a linked release worktree reuses preship results from the common Git cache");
    const mergedRecords = JSON.parse(fs.readFileSync(path.join(sharedRoot, ".git", "canonical_test_results.json"), "utf8")).records;
    assert.ok(mergedRecords.some(row => row.test === changedTest), "cache writes from one worktree merge with earlier identities");
    const oldCandidateHash = process.env.TEST_PLAN_CANDIDATE_TREE_HASH;
    try {
      process.env.TEST_PLAN_CANDIDATE_TREE_HASH = treeHash;
      const releaseRun = runAffectedTests(releaseRoot, [sharedTest], {stdio: "pipe"});
      assert.equal(releaseRun[0].reused, "same-candidate", "release validation consumes the shared preship result without launching the test again");
    } finally {
      if (oldCandidateHash === undefined) delete process.env.TEST_PLAN_CANDIDATE_TREE_HASH;
      else process.env.TEST_PLAN_CANDIDATE_TREE_HASH = oldCandidateHash;
    }
    assert.equal(recordCanonicalTestResult(releaseRoot, sharedTest, {candidateTreeHash: treeHash, sourceCommit, status: "passed", outputSha256: "f".repeat(64), sourceIsolation: false}), null,
      "a result without source-isolation proof cannot enter the shared cache");

    const identityProbe = `import {canonicalTestInputIdentity} from ${JSON.stringify(new URL("../affected_tests.mjs", import.meta.url).href)};process.stdout.write(canonicalTestInputIdentity(process.cwd(), ${JSON.stringify(sharedTest)}, {candidateTreeHash: ${JSON.stringify(treeHash)}}).identitySha256);`;
    const probeIdentity = (cwd, extra) => spawnSync(process.execPath, ["--input-type=module", "-e", identityProbe], {
      cwd, encoding: "utf8", windowsHide: true, shell: false, env: {...process.env, ...extra},
    });
    const fromPreship = probeIdentity(sharedRoot, {PRESHIP_ROOT: sharedRoot, PWD: sharedRoot, OLDPWD: root, SHLVL: "2"});
    const fromRelease = probeIdentity(releaseRoot, {PRESHIP_ROOT: releaseRoot, PWD: releaseRoot, OLDPWD: sharedRoot, SHLVL: "3"});
    assert.equal(fromPreship.status, 0, fromPreship.stderr);
    assert.equal(fromRelease.status, 0, fromRelease.stderr);
    assert.equal(fromRelease.stdout, fromPreship.stdout, "worktree and wrapper-shell paths do not alter test identity");

    writeShared(releaseRoot, "build/tools/changed_dependency.mjs", "export const value = 2;\n");
    assert.equal(getCanonicalTestCache(releaseRoot, changedTest, {candidateTreeHash: treeHash}), null,
      "a changed test input closure misses even when the engine tree key is supplied");
    const freshRun = runAffectedTests(releaseRoot, [changedTest], {stdio: "pipe"});
    assert.equal(freshRun[0].status, "passed");
    assert.match(freshRun[0].output, /2/, "a cache miss executes the test against its changed input");
  }

  }
  if(poolGroup==="runner") {
  const log = path.join(root, "order.log").replaceAll("\\", "/");
  const stamp = (name, delay = 0) => `import fs from "node:fs"; const log=${JSON.stringify(log)}; fs.appendFileSync(log,${JSON.stringify(`start-${name}\n`)}); setTimeout(()=>fs.appendFileSync(log,${JSON.stringify(`end-${name}\n`)}),${delay});`;
  write("build/tools/test_ok_a.mjs", `${stamp("a")} setTimeout(() => {}, 300);`);
  write("build/tools/test_ok_b.mjs", `${stamp("b")} setTimeout(() => {}, 300);`);
  write("build/tools/test_fails.mjs", `${stamp("f")} console.error("boom"); process.exit(3);`);
  const tests = ["build/tools/test_ok_a.mjs", "build/tools/test_ok_b.mjs", "build/tools/test_fails.mjs", "build/tools/test_ok_a.mjs"];
  const rows = runAffectedTests(root, tests, {status: () => "", continueOnFailure: true, stdio: "pipe", concurrency: 3});
  assert.deepEqual(rows.map(row => row.test), tests, "results keep the requested order");
  assert.deepEqual(rows.map(row => row.status), ["passed", "passed", "failed", "passed"], "each requested test's own outcome is reported");
  assert.equal(rows[2].exitCode, 3); assert.match(rows[2].output, /boom/);
  const events = fs.readFileSync(log, "utf8").trim().split(/\r?\n/);

  const nested = path.join(root, "build/tools/tests/control_plane_writer.test.mjs"); fs.mkdirSync(path.dirname(nested), {recursive: true}); fs.writeFileSync(nested, "import test from 'node:test'; test('fixture',()=>{});\n");
  assert(discoverHardeningTests(root).includes("build/tools/tests/control_plane_writer.test.mjs"), "nested node:test files join the canonical all-suite inventory");
  assert.throws(() => runAffectedTests(root, tests, {status: () => "", continueOnFailure: false, stdio: "pipe", concurrency: 3}), /affected test failed: build\/tools\/test_fails\.mjs/);
  console.log("test_affected_tests_pool: PASS (shared inventory, ordered results, resource lanes, failure reporting)");
  }
} finally { removeTempDirSafe(root); }
if(poolGroup==="runner") {
  // Release coordination state must not change a test's input identity: the owning release exports its marker
  // id to children, and identities recorded with it must match evidence computed without it (2026-09-28).
  const probe = `import {canonicalTestInputIdentity} from ${JSON.stringify(new URL("../affected_tests.mjs", import.meta.url).href)};process.stdout.write(canonicalTestInputIdentity(process.cwd(), "build/tools/test_rule_registry.mjs", {candidateTreeHash: "c".repeat(64)}).identitySha256);`;
  const run = extra => spawnSync(process.execPath, ["--input-type=module", "-e", probe], {cwd: process.cwd(), encoding: "utf8", env: {...process.env, ...extra}, shell: false});
  const without = run({}), withMarker = run({TQP_RELEASE_MARKER_ID: "release-marker-under-test"});
  assert.equal(without.status, 0, without.stderr); assert.equal(withMarker.status, 0, withMarker.stderr);
  assert.equal(withMarker.stdout, without.stdout, "the release marker env var is excluded from test input identity");
  console.log("test_affected_tests_pool: PASS (release marker env excluded from identity)");
}
if(poolGroup==="runner") {
  // Runtime state must never be a test input: it changes during every release (canonical cache, ledger, journal).
  const {VOLATILE_RUNTIME_INPUT} = await import("../affected_tests.mjs");
  const identity = canonicalTestInputIdentity(process.cwd(), "build/tools/test_adaptive_contract.mjs", {candidateTreeHash: "d".repeat(64)});
  const volatile = identity.fileHashes.map(file => file.path).filter(file => VOLATILE_RUNTIME_INPUT.test(file));
  assert.deepEqual(volatile, [], "runtime state files are excluded from test input identity");
  assert.ok(VOLATILE_RUNTIME_INPUT.test("build/runtime/canonical_test_results.json") && VOLATILE_RUNTIME_INPUT.test("build/stage_journal.json"));
  console.log("test_affected_tests_pool: PASS (runtime state excluded from identity)");
}

if(poolGroup==="runner") {
  // build/tools tests are catalogued by bare name; import discovery must still reach them (2026-10-10: a change to
  // p11_render_chapters.mjs selected 1 unrelated test instead of its importers, so lane gates missed regressions).
  const {selectAffectedTests} = await import("../affected_tests.mjs");
  const {fileURLToPath} = await import("node:url"), repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const selected = selectAffectedTests(repo, ["build/tools/p11_render_chapters.mjs"]).tests;
  assert.ok(selected.includes("build/tools/test_w365_audio_render.mjs"), "a direct importer of a changed module is selected");
  assert.ok(selected.every(test => test.includes("/")), "selected tests carry their canonical repo-relative path");
  console.log("test_affected_tests_pool: PASS (bare-name catalog tests reached by import discovery)");
}
