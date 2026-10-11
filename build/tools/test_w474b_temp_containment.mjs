import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import test, {after} from "node:test";
import {createTestRuntime, removeContainedTemp} from "./lib/contained_temp.mjs";
import {quietTestEnvironment} from "./lib/hardening_test_catalog.mjs";
import {canonicalTestEnvironment, runAffectedTests, testChildEnvironment, tracedTestLaunch, collectTestTrace} from "./affected_tests.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const fixture = createTestRuntime(repo, "w474b-fixture");
const root = fixture.directory;
after(() => fixture.finish(true));
const runtimeBase = path.join(root, ".tmp/test-runtime");

test("identity filtering preserves the full execution environment", () => {
  const source = {Path: "lookup", SystemRoot: "windows", ComSpec: "cmd", PATHEXT: ".EXE", Temp: "old", TMP: "old", TMPDIR: "old", CUSTOM: "keep"};
  const runtime = createTestRuntime(root, "environment");
  try {
    const env = quietTestEnvironment(testChildEnvironment(source), runtime);
    for (const key of ["Path", "SystemRoot", "ComSpec", "PATHEXT", "CUSTOM"]) assert.equal(env[key], source[key]);
    for (const key of ["TEMP", "TMP", "TMPDIR"]) assert.equal(env[key], runtime.directory);
    assert.equal(env.Temp, undefined);
    assert.equal(canonicalTestEnvironment(env).PATH, undefined);
    assert.deepEqual(canonicalTestEnvironment({...env, TEST_PLAN_CANDIDATE_TREE_HASH: "one", TEST_PLAN_ALLOW_BASELINE_CACHE: "1"}),
      canonicalTestEnvironment({...env, TEST_PLAN_CANDIDATE_TREE_HASH: "two", TEST_PLAN_HOTFIX_MODE: "1"}));
  } finally { runtime.finish(true); }
  assert.deepEqual(fs.readdirSync(runtimeBase), []);
});

test("only the last three failed children remain; active children survive pruning", () => {
  const active = createTestRuntime(root, "active");
  const failures = [];
  try {
    for (let index = 0; index < 5; index++) {
      const runtime = createTestRuntime(root, `failure-${index}`);
      fs.writeFileSync(path.join(runtime.directory, "diagnostic.txt"), "failure");
      runtime.finish(false);
      // Distinct completion timestamps make retention order deterministic.
      const run = path.dirname(runtime.directory);
      fs.writeFileSync(path.join(run, "failure.json"), JSON.stringify({finishedAt: index * 1000}));
      failures.push(runtime.directory);
    }
    assert.equal(fs.existsSync(active.directory), true);
    assert.equal(failures.filter(directory => fs.existsSync(directory)).length, 3);
    assert.equal(fs.readdirSync(runtimeBase).length, 4);
  } finally {
    active.finish(true);
    for (const entry of fs.readdirSync(runtimeBase)) removeContainedTemp(root, path.join(runtimeBase, entry));
  }
});

test("cleanup unlinks reparse points and refuses traversal through ancestors", () => {
  const outside = path.join(root, "outside-runtime");
  fs.mkdirSync(outside);
  const sentinel = path.join(outside, "keep.txt");
  fs.writeFileSync(sentinel, "keep");
  const runtime = createTestRuntime(root, "links");
  const link = path.join(runtime.directory, "junction");
  try {
    fs.symlinkSync(outside, link, process.platform === "win32" ? "junction" : "dir");
    assert.throws(() => removeContainedTemp(root, path.join(link, "keep.txt")), /reparse ancestor/);
    assert.throws(() => removeContainedTemp(root, outside), /outside/);
    runtime.finish(true);
    assert.equal(fs.readFileSync(sentinel, "utf8"), "keep");
    assert.deepEqual(fs.readdirSync(runtimeBase), []);
  } finally { runtime.finish(true); }
});

test("real traced child writes only in its contained os.tmpdir and passes leave nothing", () => {
  const marker = `w474b-${crypto.randomUUID()}.txt`, actualTemp = os.tmpdir();
  const name = "build/tools/test_temp_writer.mjs";
  fs.mkdirSync(path.join(root, "build/tools"), {recursive: true});
  fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
  fs.writeFileSync(path.join(root, "build/config/affected_tests.json"), JSON.stringify({schemaVersion: 1, mappings: []}));
  fs.writeFileSync(path.join(root, name), `import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; fs.writeFileSync(path.join(os.tmpdir(), ${JSON.stringify(marker)}), 'ok'); console.log(os.tmpdir());`);
  const launch = tracedTestLaunch(root, testChildEnvironment(), name);
  let result, descriptor;
  const output = path.join(launch.env.TEMP, "stdout.txt");
  try {
    descriptor = fs.openSync(output, "w");
    result = spawnSync(process.execPath, [name],
      {cwd: root, env: launch.env, stdio: ["ignore", descriptor, descriptor], shell: false, windowsHide: true});
    fs.closeSync(descriptor); descriptor = undefined;
    const stdout = fs.readFileSync(output, "utf8");
    assert.equal(result.status, 0, result.error?.message || stdout);
    assert.equal(stdout.trim(), launch.env.TEMP);
    assert.equal(fs.existsSync(path.join(launch.env.TEMP, marker)), true);
    assert.equal(fs.existsSync(path.join(actualTemp, marker)), false);
    const trace = collectTestTrace(root, name, {traceDir: launch.traceDir, pid: result.pid});
    assert.equal(trace.complete, true, trace.reasons.join(","));
    assert.equal(trace.inputPaths.some(input => input.includes(".tmp/test-runtime")), false, "generated temp paths must not split cache identities");
  } finally { if (descriptor !== undefined) fs.closeSync(descriptor); launch.finish(true); }
  assert.deepEqual(fs.readdirSync(runtimeBase), []);
});

test("affected serial and pool children clean their temp output after pass", () => {
  const init = spawnSync("git", ["init"], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  assert.equal(init.status, 0, init.error?.message || init.stderr);
  const names = ["build/tools/test_temp_a.mjs", "build/tools/test_temp_b.mjs"];
  fs.mkdirSync(path.join(root, "build/tools"), {recursive: true});
  const marker = `w474b-${crypto.randomUUID()}.txt`;
  for (const name of names) fs.writeFileSync(path.join(root, name), `import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; fs.writeFileSync(path.join(os.tmpdir(), ${JSON.stringify(marker)}), 'ok');`);
  for (const concurrency of [1, 2]) {
    const rows = runAffectedTests(root, names, {cache: false, recordLedger: false, status: () => "", concurrency, stdio: "pipe"});
    assert.ok(rows.every(row => row.status === "passed"));
    assert.equal(fs.existsSync(path.join(os.tmpdir(), marker)), false);
    assert.deepEqual(fs.readdirSync(runtimeBase), []);
  }
});
