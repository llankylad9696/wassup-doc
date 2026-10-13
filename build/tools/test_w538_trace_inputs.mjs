#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {collectTestTrace} from "./affected_tests.mjs";
import {encodeTraceInput, gitTraceDigest, isTraceableGitQuery, testInputDigest} from "./lib/canonical_test_cache_inputs.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

test("read-only Git command allowlist rejects mutations and hashes the query result", () => {
  const queries = [
    ["rev-parse", "HEAD"], ["ls-files", "--", "build/tools/sample.mjs"], ["status", "--porcelain=v1"],
    ["diff", "--name-only", "HEAD"], ["log", "-1", "HEAD"], ["show", "HEAD:build/tools/sample.mjs"], ["cat-file", "-p", "HEAD"],
  ];
  for (const args of queries) {
    assert.equal(isTraceableGitQuery(args), true, args.join(" "));
    const query = {cwd: ".", args};
    const first = gitTraceDigest(process.cwd(), query, process.env, {status: 0, stdout: "before", stderr: ""});
    const changed = gitTraceDigest(process.cwd(), query, process.env, {status: 0, stdout: "after", stderr: ""});
    assert.notEqual(first, changed, `changed ${args[0]} result invalidates reuse`);
    assert.ok(encodeTraceInput(query));
  }
  for (const args of [["add", "-A"], ["commit", "-m", "x"], ["reset", "--hard"], ["cat-file", "--batch"], ["show", "--format=%H"], ["status", "--ignored"]]) {
    assert.equal(isTraceableGitQuery(args), false, args.join(" "));
  }
});

test("package tree identity changes when a Python local import changes", () => {
  const root = makeTestTempDir("w538-python-");
  try {
    const packageDir = path.join(root, "package"); fs.mkdirSync(packageDir);
    fs.writeFileSync(path.join(packageDir, "main.py"), "import helper\n");
    fs.writeFileSync(path.join(packageDir, "helper.py"), "value = 1\n");
    const first = testInputDigest(root, "@tree/package");
    fs.writeFileSync(path.join(packageDir, "helper.py"), "value = 2\n");
    assert.notEqual(testInputDigest(root, "@tree/package"), first);
  } finally { removeTempDirSafe(root); }
});

test("nested trace includes both runner and child and names changed inputs", () => {
  const root = makeTestTempDir("w538-nested-");
  try {
    const outer = path.join(root, "outer"), inner = path.join(root, "inner");
    fs.mkdirSync(outer); fs.mkdirSync(inner);
    fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
    fs.writeFileSync(path.join(root, "build/config/affected_tests.json"), JSON.stringify({schemaVersion: 1, mappings: []}));
    fs.writeFileSync(path.join(root, "sample.test.mjs"), "export {};\n");
    fs.writeFileSync(path.join(root, "input.txt"), "before");
    const digest = testInputDigest(root, "input.txt");
    fs.writeFileSync(path.join(outer, "runner.json"), JSON.stringify({schemaVersion: 1, root, pid: 42, ppid: 1, reads: ["sample.test.mjs"], nodeChildren: [43], nestedTraceDirs: [inner], observed: {}}));
    fs.writeFileSync(path.join(inner, "child.json"), JSON.stringify({schemaVersion: 1, root, pid: 43, ppid: 42, reads: ["input.txt"], observed: {"input.txt": digest}}));
    const complete = collectTestTrace(root, "sample.test.mjs", {traceDir: outer, pid: 42});
    assert.equal(complete.complete, true, complete.reasons?.join(","));
    assert.ok(complete.inputPaths.includes("input.txt"));
    fs.writeFileSync(path.join(root, "input.txt"), "after");
    const changed = collectTestTrace(root, "sample.test.mjs", {traceDir: outer, pid: 42});
    assert.ok(changed.reasons.includes("input-changed-during-test:input.txt"));
    fs.rmSync(path.join(inner, "child.json"));
    const missing = collectTestTrace(root, "sample.test.mjs", {traceDir: outer, pid: 42});
    assert.ok(missing.reasons.includes("trace-missing-child"));
  } finally { removeTempDirSafe(root); }
});
