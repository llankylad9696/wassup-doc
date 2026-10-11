// W477: harness source edits must not invalidate every cached test (preship 50 reran ~600 tests for a runner edit).
// Traced identities bind only the child execution contract: trace preload, temp layout, installed dependencies and
// the argv/environment builders. The comparison reuse path must require exactly the same harness files.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {tracedTestIdentity} from "./affected_tests.mjs";
import {protectedSuiteOutputEvidence, verifyProtectedCriticalSuite} from "./protected_validation_evidence.mjs";

const tools = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(tools, "../..");
const listFrom = (file, name) => {
  const source = fs.readFileSync(path.join(tools, file), "utf8");
  const match = new RegExp(`const ${name} = \\[([^\\]]*)\\]`).exec(source);
  assert.ok(match, `${file} declares ${name}`);
  return match[1].split(",").map(item => item.trim().replace(/^"|"$/g, "")).map(item => item === "TRACE_PRELOAD_RELATIVE" ? "build/tools/lib/test_input_trace.mjs" : item).sort();
};
const traced = listFrom("affected_tests.mjs", "TRACE_HARNESS_INPUTS"), comparison = listFrom("engine_release.mjs", "COMPARISON_TRACE_HARNESS_INPUTS");
assert.deepEqual(comparison, traced, "comparison reuse requires exactly the traced harness inputs");
for (const volatile of ["build/tools/affected_tests.mjs", "build/tools/verify_project_hardening.mjs", "build/tools/lib/hardening_test_catalog.mjs", "build/tools/lib/test_timeouts.mjs", "build/config/affected_tests.json", "package.json"]) {
  assert.equal(traced.includes(volatile), false, `${volatile} must bind through the execution contract, not as a file input`);
}
const test = "build/tools/test_w477_harness_identity.mjs";
const first = tracedTestIdentity(root, test, [test]), second = tracedTestIdentity(root, test, [test]);
assert.match(first.harnessContract, /^[0-9a-f]{64}$/, "identity carries the harness execution contract");
assert.equal(first.identitySha256, second.identitySha256, "identity is stable for unchanged inputs");
assert.deepEqual(first.fileHashes.map(row => row.path), [test], "harness files are not implicit inputs of the identity itself");
// Adoption reuses a provable release record instead of a ~15 min critical replay; unprovable reuse still replays.
{
  const digest = protectedSuiteOutputEvidence("PASS test_a.mjs");
  const evidence = {suites: [{mode: "critical", ...digest}]};
  let runs = 0;
  const run = () => { runs++; return {status: 0, stdout: "PASS test_a.mjs\n", stderr: ""}; };
  const isolate = () => ({dir: root, cleanup() {}});
  const reused = verifyProtectedCriticalSuite(root, evidence, {run, isolate, reuse: () => ({status: "passed", ...digest, execution: "reused"})});
  assert.equal(reused.execution, "reused");
  assert.equal(runs, 0, "a provable release record skips the replay");
  verifyProtectedCriticalSuite(root, evidence, {run, isolate, reuse: () => null});
  assert.equal(runs, 1, "unprovable reuse replays");
  verifyProtectedCriticalSuite(root, evidence, {run, isolate, reuse: () => ({status: "passed", outputSha256: "0".repeat(64), outputLineCount: digest.outputLineCount})});
  assert.equal(runs, 2, "a reuse digest that differs from the release evidence replays");
}
console.log("test_w477_harness_identity: PASS");
