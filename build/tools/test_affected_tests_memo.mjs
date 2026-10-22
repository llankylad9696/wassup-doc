#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {canonicalTestInputIdentity} from "./affected_tests.mjs";

const parent = fs.mkdtempSync(path.join(os.tmpdir(), "affected-identity-memo-"));
const tree = "a".repeat(64);
const test = "build/tools/test_sample.mjs";
function write(root, relative, value) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, value);
}
function fixture(root) {
  write(root, test, 'import "./lib/helper.mjs"; const input = "build/config/sample.json";\n');
  write(root, "build/tools/lib/helper.mjs", 'export const value = "build/config/sample.json";\n');
  write(root, "build/config/sample.json", '{"value":"first"}\n');
  write(root, "build/config/affected_tests.json", '{"schemaVersion":1,"mappings":[]}\n');
}
try {
  const firstRoot = path.join(parent, "first"), secondRoot = path.join(parent, "second");
  fixture(firstRoot); fixture(secondRoot);
  const cold = canonicalTestInputIdentity(firstRoot, test, {candidateTreeHash: tree});
  assert.equal(cold.inputClosureSha256, "9e88613448d232238c247aae053439ba0c497d54117c77e3726a2346d835a527", "pre-memo fixture closure stays byte identical");
  const warm = canonicalTestInputIdentity(firstRoot, test, {candidateTreeHash: tree});
  const independent = canonicalTestInputIdentity(secondRoot, test, {candidateTreeHash: tree});
  assert.deepEqual(warm, cold, "memoized identity preserves every byte of the cold result");
  assert.deepEqual(independent, cold, "an independent scan produces the same identity");
  write(firstRoot, "build/config/sample.json", '{"value":"changed"}\n');
  const changed = canonicalTestInputIdentity(firstRoot, test, {candidateTreeHash: tree});
  assert.notEqual(changed.identitySha256, cold.identitySha256, "a changed shared input invalidates the identity");
  assert.notEqual(changed.inputClosureSha256, cold.inputClosureSha256);
  console.log("test_affected_tests_memo: PASS");
} finally {
  if (path.dirname(parent) !== path.resolve(os.tmpdir())) throw new Error("test temp escaped os.tmpdir");
  fs.rmSync(parent, {recursive: true, force: true});
}

// 2026-10-22: reuse recording must share the verify pass's proof context (a fresh context re-read the result cache and
// re-hashed every input per test: ~10 min of ship i's release step and of ship j's preship).
{
  const runner = fs.readFileSync(new URL("./affected_tests.mjs", import.meta.url), "utf8");
  assert.ok(runner.includes("recordTestReuse(root, tests, results, candidateTreeHash, priorPassingTraces, {proof});"), "runAffectedTests passes its verify proof to recordTestReuse");
  assert.ok(runner.includes("const proof = sharedProof?.root === path.resolve(root) ? sharedProof : createCanonicalProofContext(root);"), "recordTestReuse reuses a supplied proof context");
  const suite = fs.readFileSync(new URL("./verify_project_hardening.mjs", import.meta.url), "utf8");
  assert.equal((suite.match(/createCanonicalProofContext\(/g) || []).length, 1, "the hardening suite builds exactly one proof context");
  assert.equal((suite.match(/getCanonicalTestCache\(ROOT, [^\n]*proof: hardeningProof\(\)/g) || []).length, (suite.match(/getCanonicalTestCache\(ROOT,/g) || []).length, "every suite cache lookup shares it");
  assert.equal((suite.match(/recordTestReuse\(ROOT, [^\n]*\{proof: hardeningProof\(\)\}\)/g) || []).length, (suite.match(/recordTestReuse\(ROOT,/g) || []).length, "every suite reuse record shares it");
  console.log("test_affected_tests_memo: shared proof context PASS");
}
