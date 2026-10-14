#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {collectTestTrace} from "./affected_tests.mjs";
import {canonicalTraceInputKind, encodeTraceInput, gitTraceDigest, isTraceableGitQuery, testInputDigest} from "./lib/canonical_test_cache_inputs.mjs";
import {equivalentToolEnvironment} from "./lib/test_input_trace.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

test("read-only Git command allowlist rejects mutations and hashes the query result", () => {
  const queries = [
    ["rev-parse", "HEAD"], ["ls-files", "--", "build/tools/sample.mjs"], ["status", "--porcelain=v1"],
    ["diff", "--name-only", "HEAD"], ["log", "-1", "HEAD"], ["show", "HEAD:build/tools/sample.mjs"], ["cat-file", "-p", "HEAD"],
    ["status", "--short"], ["rev-parse", "--show-cdup"], ["merge-base", "--is-ancestor", "HEAD", "HEAD"], ["ls-tree", "-r", "-z", "HEAD"],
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

test("copied child environment may differ only in tracing and runner bookkeeping", () => {
  const parent = {PATH: "fixed", GIT_CONFIG_GLOBAL: "C:/fixed/config", NODE_OPTIONS: ""};
  assert.equal(equivalentToolEnvironment({...parent, TQP_TEST_TRACE_DIR: "scratch", NODE_OPTIONS: "--import=trace"}, parent), true);
  assert.equal(equivalentToolEnvironment({...parent, GIT_CONFIG_GLOBAL: "C:/other/config"}, parent), false);
  assert.equal(equivalentToolEnvironment({...parent, PATH: "other"}, parent), false);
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

test("outside directory enumeration and fixed files invalidate when their bytes change", () => {
  const root = makeTestTempDir("w562-external-root-");
  const external = makeTestTempDir("w562-external-input-");
  try {
    const listKey = `@external-list/${encodeTraceInput(external)}`;
    const treeKey = `@external-tree/${encodeTraceInput(external)}`;
    const file = path.join(external, "tool.exe"), fileKey = `@external/${encodeTraceInput(file)}`;
    assert.equal(canonicalTraceInputKind(listKey), "external-list");
    assert.equal(canonicalTraceInputKind(treeKey), "external-tree");
    const empty = testInputDigest(root, listKey);
    fs.writeFileSync(file, "v1");
    assert.notEqual(testInputDigest(root, listKey), empty);
    const tree = testInputDigest(root, treeKey), fixed = testInputDigest(root, fileKey);
    fs.writeFileSync(file, "v2");
    assert.notEqual(testInputDigest(root, treeKey), tree);
    assert.notEqual(testInputDigest(root, fileKey), fixed);
  } finally { removeTempDirSafe(root); removeTempDirSafe(external); }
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

test("worker observations must be present before a trace can authorize reuse", () => {
  const root = makeTestTempDir("w562-worker-");
  try {
    const traceDir = path.join(root, ".trace"); fs.mkdirSync(traceDir);
    fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
    fs.writeFileSync(path.join(root, "build/config/affected_tests.json"), JSON.stringify({schemaVersion: 1, mappings: []}));
    fs.writeFileSync(path.join(root, "sample.mjs"), "export {};\n");
    const parent = {schemaVersion: 1, root, pid: 42, ppid: 1, threadId: 0, reads: ["sample.mjs"], workerThreads: [3], observed: {}};
    fs.writeFileSync(path.join(traceDir, "parent.json"), JSON.stringify(parent));
    assert.ok(collectTestTrace(root, "sample.mjs", {traceDir, pid: 42}).reasons.includes("trace-missing-worker"));
    fs.writeFileSync(path.join(root, "worker-input.txt"), "first");
    fs.writeFileSync(path.join(traceDir, "worker.json"), JSON.stringify({schemaVersion: 1, root, pid: 42, ppid: 1, threadId: 3, reads: ["worker-input.txt"], observed: {"worker-input.txt": testInputDigest(root, "worker-input.txt")}}));
    const complete = collectTestTrace(root, "sample.mjs", {traceDir, pid: 42});
    assert.equal(complete.complete, true, complete.reasons?.join(","));
    assert.ok(complete.inputPaths.includes("worker-input.txt"));
  } finally { removeTempDirSafe(root); }
});

test("a nested generated fixture trace is separate from a foreign durable input", () => {
  const root = makeTestTempDir("w562-foreign-root-");
  const fixture = makeTestTempDir("w562-foreign-generated-");
  try {
    const traceDir = path.join(root, ".trace"); fs.mkdirSync(traceDir);
    fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
    fs.writeFileSync(path.join(root, "build/config/affected_tests.json"), JSON.stringify({schemaVersion: 1, mappings: []}));
    fs.writeFileSync(path.join(root, "sample.mjs"), "export {};\n");
    fs.writeFileSync(path.join(traceDir, "parent.json"), JSON.stringify({schemaVersion: 1, root, pid: 42, ppid: 1, generatedDirs: [fixture], observed: {}}));
    const nested = path.join(traceDir, "nested.json");
    fs.writeFileSync(nested, JSON.stringify({schemaVersion: 1, root: fixture, pid: 43, ppid: 42, observed: {}}));
    assert.equal(collectTestTrace(root, "sample.mjs", {traceDir, pid: 42}).complete, true);
    fs.writeFileSync(nested, JSON.stringify({schemaVersion: 1, root: fixture, pid: 43, ppid: 42, observed: {"@external/fake": "x"}}));
    assert.ok(collectTestTrace(root, "sample.mjs", {traceDir, pid: 42}).reasons.includes("trace-foreign"));
    fs.writeFileSync(nested, JSON.stringify({schemaVersion: 1, root: fixture, pid: 43, ppid: 42, reasons: ["shell-exec"], observed: {}}));
    assert.ok(collectTestTrace(root, "sample.mjs", {traceDir, pid: 42}).reasons.includes("trace-foreign"));
  } finally { removeTempDirSafe(root); removeTempDirSafe(fixture); }
});
