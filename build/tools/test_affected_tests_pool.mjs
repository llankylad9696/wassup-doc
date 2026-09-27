#!/usr/bin/env node
// The release's affected-tests phase runs as a parallel pool (it ran one test at a time: 64 tests, 6 minutes,
// 2026-09-26). Results keep order, failures are reported (or thrown), serial-only tests run after the pool.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {runAffectedTests} from "./affected_tests.mjs";
import {isSerialOnlyTest, testTimeoutMs} from "./lib/test_timeouts.mjs";

assert.equal(isSerialOnlyTest("engine/tests/test_pipeline_e2e_fixture.mjs"), true, "the two-render fixture runs alone");
assert.equal(testTimeoutMs("test_pipeline_e2e_fixture.mjs"), 360_000, "the fixture has a bounded six-minute timeout");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "affected-pool-"));
const write = (relative, body) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, body); };
try {
  const log = path.join(root, "order.log").replaceAll("\\", "/");
  const stamp = name => `import fs from "node:fs"; fs.appendFileSync(${JSON.stringify(log)}, ${JSON.stringify(name + ",")});`;
  write("build/tools/test_ok_a.mjs", `${stamp("a")} setTimeout(() => {}, 300);`);
  write("build/tools/test_ok_b.mjs", `${stamp("b")} setTimeout(() => {}, 300);`);
  write("build/tools/test_fails.mjs", `${stamp("f")} console.error("boom"); process.exit(3);`);
  write("build/tools/test_engine_release_train.mjs", `${stamp("serial")}`);
  const tests = ["build/tools/test_engine_release_train.mjs", "build/tools/test_ok_a.mjs", "build/tools/test_fails.mjs", "build/tools/test_ok_b.mjs"];
  const rows = runAffectedTests(root, tests, {status: () => "", continueOnFailure: true, stdio: "pipe", concurrency: 3});
  assert.deepEqual(rows.map(row => row.test), tests, "results keep the requested order");
  assert.deepEqual(rows.map(row => row.status), ["passed", "passed", "failed", "passed"], "each test's own outcome is reported");
  assert.equal(rows[2].exitCode, 3); assert.match(rows[2].output, /boom/);
  assert.equal(fs.readFileSync(log, "utf8").split(",").filter(Boolean).at(-1), "serial", "serial-only tests run after the parallel pool");
  assert.throws(() => runAffectedTests(root, tests, {status: () => "", continueOnFailure: false, stdio: "pipe", concurrency: 3}), /affected test failed: build\/tools\/test_fails\.mjs/);
  console.log("test_affected_tests_pool: PASS (parallel pool, ordered results, failure reporting, serial-only tail)");
} finally { fs.rmSync(root, {recursive: true, force: true}); }
