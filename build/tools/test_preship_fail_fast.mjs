#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {preshipFirstWave, readPreshipLastFailures, writePreshipLastFailures} from "./affected_tests.mjs";

// Enforces the preship-fail-fast-first-wave rule.
const PRESHIP_PATH = "build/runtime/preship_last_failures.json";
const root = makeTestTempDir("preship-first-wave-");
const write = (relative, content) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, content);
};
try {
  const pool = ["build/tools/test_changed.mjs", "build/tools/test_importer.mjs", "build/tools/test_previous_failure.mjs", "build/tools/test_unrelated.mjs"];
  write("build/tools/test_changed.mjs", "export {};\n");
  write("build/tools/test_importer.mjs", 'import "./lib/changed.mjs";\n');
  write("build/tools/test_previous_failure.mjs", "export {};\n");
  write("build/tools/test_unrelated.mjs", "export {};\n");
  write("build/tools/lib/changed.mjs", "export const changed = true;\n");

  assert.deepEqual(readPreshipLastFailures(root), [], "missing last-failures file is empty");
  write(PRESHIP_PATH, "{corrupt");
  assert.deepEqual(readPreshipLastFailures(root), [], "corrupt last-failures file is empty");
  const selected = preshipFirstWave(root, pool, ["build/tools/test_changed.mjs", "build/tools/lib/changed.mjs"]);
  assert.deepEqual(selected, ["build/tools/test_changed.mjs", "build/tools/test_importer.mjs"], "changed test and importer are selected; unrelated tests are excluded");

  writePreshipLastFailures(root, [pool[2], pool[2]]);
  assert.deepEqual(readPreshipLastFailures(root), [pool[2]], "last-failures write/read round-trip is normalized and de-duplicated");
  assert.deepEqual(preshipFirstWave(root, pool, ["build/tools/test_changed.mjs", "build/tools/lib/changed.mjs"]),
    [pool[0], pool[1], pool[2]], "first wave includes changed test, changed dependency importer, and last failure; excludes unrelated test");
  assert.deepEqual(preshipFirstWave(root, pool, []), [pool[2]], "previously failing test is selected");
  writePreshipLastFailures(root, []);
  assert.deepEqual(readPreshipLastFailures(root), [], "empty list is persisted");

  const source = fs.readFileSync(new URL("./verify_project_hardening.mjs", import.meta.url), "utf8");
  const failedAt = source.indexOf("if (wave1Failures.length && process.env.PRESHIP_FAIL_FAST !== \"0\") return;");
  // Director 2026-10-18: planPreshipPool returns no changedFiles; wave 1 must read the real preship changed paths.
  assert.ok(source.includes("preshipFirstWave(ROOT, suites.poolTests, preshipChangedPaths(ROOT, base, \"HEAD\"))"), "wave 1 uses the preship changed paths");
  const evidenceAt = source.indexOf('evidence("affected-tests"');
  assert.ok(failedAt >= 0 && evidenceAt > failedAt, "wave1 fail-fast return occurs before suite evidence");
  console.log("preship fail-fast first wave: PASS");
} finally {
  removeTempDirSafe(root);
}
