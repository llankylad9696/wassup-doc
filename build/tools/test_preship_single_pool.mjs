#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {planPreshipPool, preshipCriticalPath} from "./lib/hardening_test_catalog.mjs";
import {runAffectedTests, recordCanonicalSuiteReuse, runPoolLanes, poolLanePlan} from "./affected_tests.mjs";

const suite = planPreshipPool(["build/tools/test_a.mjs", "build/tools/test_b.mjs"], ["test_a.mjs", "test_b.mjs", "test_c.mjs"]);
assert.deepEqual(suite.poolTests, ["build/tools/test_a.mjs", "build/tools/test_b.mjs", "build/tools/test_c.mjs"]);
assert.deepEqual(poolLanePlan(process.cwd(), suite.poolTests, 2, {durations: new Map([[suite.poolTests[0], 90], [suite.poolTests[1], 70], [suite.poolTests[2], 200]])})[0].queue,
  [2, 0, 1], "the union is scheduled longest first");
const pathInfo = preshipCriticalPath([
  {test: suite.poolTests[0], startedAt: "2026-01-01T00:00:00.000Z", endedAt: "2026-01-01T00:00:00.100Z"},
  {test: suite.poolTests[1], startedAt: "2026-01-01T00:00:00.100Z", endedAt: "2026-01-01T00:00:00.300Z"},
  {test: suite.poolTests[2], startedAt: "2026-01-01T00:00:00.000Z", endedAt: "2026-01-01T00:00:00.200Z"},
], () => 2);
assert.equal(pathInfo.seconds, 0.3);
assert.equal(pathInfo.utilisation, 83.3);

// The same two resource lanes are measured with a separate phase barrier and
// with one pool. Durations are deliberately short so this is a dry fixture.
const jobs = [90, 70], run = index => new Promise(resolve => setTimeout(resolve, jobs[index]));
const elapsed = async work => { const started = performance.now(); await work(); return Math.round(performance.now() - started); };
const beforeMs = await elapsed(async () => { await runPoolLanes([{queue: [0], workers: 1}], run, {freemem: () => Infinity}); await runPoolLanes([{queue: [1], workers: 1}], run, {freemem: () => Infinity}); });
const afterMs = await elapsed(() => runPoolLanes([{queue: [0], workers: 1}, {queue: [1], workers: 1}], run, {freemem: () => Infinity}));
assert.ok(afterMs + 35 < beforeMs, `one pool should remove the phase barrier (${beforeMs}ms vs ${afterMs}ms)`);
console.log(`PRESHIP_FIXTURE_WALLCLOCK beforeMs=${beforeMs} afterMs=${afterMs}`);

if (!process.argv.includes("--timing-only")) {
const root = makeTestTempDir("preship-one-pool-");
const previous = process.env.TEST_PLAN_CANDIDATE_TREE_HASH;
const names = suite.poolTests;
const write = (relative, content) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, content); };
try {
  write(".gitignore", "build/runtime/\n");
  write("build/config/affected_tests.json", JSON.stringify({schemaVersion: 1, mappings: []}));
  for (const name of names) {
    const id = path.basename(name, ".mjs");
    write(name, `import fs from "node:fs";\nfs.mkdirSync("build/runtime", {recursive: true});\nfs.appendFileSync("build/runtime/${id}.log", "run\\n");\nconst flag = "build/runtime/${id}.flag";\nif (fs.existsSync(flag) && fs.readFileSync(flag, "utf8").trim() !== "pass") process.exitCode = 1;\n`);
  }
  write("build/runtime/test_b.flag", "fail\n");
  const git = (...args) => { const result = spawnSync("git", args, {cwd: root, encoding: "utf8", shell: false, windowsHide: true}); assert.equal(result.status, 0, result.stderr); };
  git("init", "-b", "main"); git("config", "user.name", "Fixture"); git("config", "user.email", "fixture@example.invalid"); git("config", "commit.gpgsign", "false"); git("add", "-A"); git("commit", "-m", "fixture");
  process.env.TEST_PLAN_CANDIDATE_TREE_HASH = "a".repeat(64);
  const options = {status: () => "", stdio: "pipe", concurrency: 3, continueOnFailure: true};
  const first = runAffectedTests(root, names, options);
  assert.deepEqual(first.map(row => row.status), ["passed", "failed", "passed"]);
  assert.equal(recordCanonicalSuiteReuse(root, "affected-tests", suite.affectedTests, first.slice(0, 2), {candidateTreeHash: process.env.TEST_PLAN_CANDIDATE_TREE_HASH}).outcome, "miss");
  write("build/runtime/test_b.flag", "pass\n");
  const second = runAffectedTests(root, names, options);
  assert.equal(second.filter(row => !row.reused).length, 1, "retry executes exactly the failed test");
  assert.equal(second[1].status, "passed");
  assert.equal(recordCanonicalSuiteReuse(root, "full-hardening", suite.allTests, second, {candidateTreeHash: process.env.TEST_PLAN_CANDIDATE_TREE_HASH}).outcome, "ran");
  for (const [index, name] of names.entries()) {
    const log = fs.readFileSync(path.join(root, "build/runtime", `${path.basename(name, ".mjs")}.log`), "utf8").trim().split(/\r?\n/);
    // test_b: pool run + the solo rerun every pool failure gets (W530A FLAKY_UNDER_LOAD check), then once on the retry.
    assert.equal(log.length, index === 1 ? 3 : 1, `${name} rerun count`);
  }
  console.log("preship single pool and failed-only retry: PASS");
} finally {
  if (previous === undefined) delete process.env.TEST_PLAN_CANDIDATE_TREE_HASH;
  else process.env.TEST_PLAN_CANDIDATE_TREE_HASH = previous;
  removeTempDirSafe(root);
}
}
