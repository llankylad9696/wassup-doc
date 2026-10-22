#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath, pathToFileURL} from "node:url";
import {collectTestTrace, readTraceHashSidecar, recordCanonicalTestResult, recordTestReuse} from "./affected_tests.mjs";
import {testInputDigest} from "./lib/canonical_test_cache_inputs.mjs";
import {TRACE_DIR_ENV, TRACE_ROOT_ENV, TRACE_IGNORED_DIRS_ENV, traceImportFlag} from "./lib/test_input_trace.mjs";
import {cacheKey, readVerifiedCache, verifiedCacheDirectory, writeVerifiedCache} from "./lib/verified_release_cache.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const testName = "build/tools/test_w705b_trace_cache_ignore.mjs";

function runTracedRead(root, key, traceRoot, traceName) {
  const traceDir = path.join(traceRoot, traceName);
  fs.mkdirSync(traceDir, {recursive: true});
  const script = path.join(traceRoot, `${traceName}.mjs`);
  const helper = pathToFileURL(path.join(repository, "build/tools/lib/verified_release_cache.mjs")).href;
  fs.writeFileSync(script, `import fs from "node:fs"; import {readVerifiedCache} from ${JSON.stringify(helper)}; const value=readVerifiedCache(process.cwd(),"engine-tree",${JSON.stringify(key)}); fs.readFileSync("build/tools/lib/test_temp.mjs"); process.stdout.write(value===null?"miss":"hit");\n`);
  const env = {...process.env, [TRACE_ROOT_ENV]: root, [TRACE_DIR_ENV]: traceDir, TQP_TEST_TRACE_GENERATED_DIRS: JSON.stringify([traceRoot])};
  delete env[TRACE_IGNORED_DIRS_ENV];
  const result = spawnSync(process.execPath, [traceImportFlag(), script], {cwd: root, env, encoding: "utf8", windowsHide: true, shell: false});
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  const trace = collectTestTrace(root, testName, {traceDir, pid: result.pid});
  assert.equal(trace.complete, true, `trace completes: ${trace.reasons?.join(",")}`);
  return {stdout: result.stdout, trace};
}

function identityHashes(root, inputPaths) {
  return Object.fromEntries(inputPaths.map(input => [input, testInputDigest(root, input)]));
}

const cacheRoot = makeTestTempDir("w705b-trace-cache-");
try {
  const key = cacheKey({fixture: "verified-cache-trace", nonce: crypto.randomUUID()});
  const cacheDirectory = verifiedCacheDirectory(repository, {create: true});
  assert.ok(cacheDirectory, "the repository resolves its verified cache directory");
  assert.equal(readVerifiedCache(repository, "engine-tree", key), null);
  try {
    const miss = runTracedRead(repository, key, cacheRoot, "trace-miss");
    assert.equal(miss.stdout, "miss");
    writeVerifiedCache(repository, "engine-tree", key, {cached: true});
    assert.deepEqual(readVerifiedCache(repository, "engine-tree", key), {cached: true});
    const hit = runTracedRead(repository, key, cacheRoot, "trace-hit");
    assert.equal(hit.stdout, "hit");
    assert.deepEqual(miss.trace.inputPaths, hit.trace.inputPaths, "verified cache misses and hits produce the same traced input paths");
    assert.ok(miss.trace.inputPaths.includes("build/tools/lib/test_temp.mjs"), "a file read outside the verified cache remains a test input");
    const observedAbsolutePaths = [...miss.trace.inputPaths, ...hit.trace.inputPaths].flatMap(input => {
      const match = /^@external(?:-list|-tree)?\/(.+)$/.exec(input);
      if (!match) return [];
      try { return [JSON.parse(Buffer.from(match[1], "base64url").toString("utf8"))]; } catch { return []; }
    });
    const cachePrefix = `${path.resolve(cacheDirectory).toLowerCase()}${path.sep}`;
    const cacheObservations = observedAbsolutePaths.filter(input => typeof input === "string" && path.resolve(input).toLowerCase().startsWith(cachePrefix));
    assert.deepEqual(cacheObservations, [], "verified memo cache observations do not enter trace input identity");
  } finally { fs.rmSync(path.join(cacheDirectory, `engine-tree-${key}.json`), {force: true}); }

  const identityRoot = makeTestTempDir("w705b-rerun-hashes-");
  const previousCanonicalRoot = process.env.TQP_TEST_LOCAL_CANONICAL_CACHE_ROOT;
  const previousLedgerRoot = process.env.TQP_TEST_LOCAL_REUSE_LEDGER_ROOT;
  try {
    fs.mkdirSync(path.join(identityRoot, "build/tools"), {recursive: true});
    fs.mkdirSync(path.join(identityRoot, "data"), {recursive: true});
    fs.writeFileSync(path.join(identityRoot, testName), "// identity fixture test\n");
    const changedPath = "data/only-changed.txt", inputPaths = [testName, changedPath];
    fs.writeFileSync(path.join(identityRoot, changedPath), "first version\n");
    process.env.TQP_TEST_LOCAL_CANONICAL_CACHE_ROOT = identityRoot;
    process.env.TQP_TEST_LOCAL_REUSE_LEDGER_ROOT = identityRoot;
    const firstHashes = identityHashes(identityRoot, inputPaths);
    const first = recordCanonicalTestResult(identityRoot, testName, {candidateTreeHash: "a".repeat(64), sourceCommit: "fixture", status: "passed",
      outputSha256: "b".repeat(64), sourceIsolation: true, trace: {complete: true, inputPaths, inputHashes: firstHashes}});
    assert.ok(first?.traceSetSha256, "the first passing run records a content-addressed trace set");
    assert.deepEqual(readTraceHashSidecar(identityRoot, first.traceSetSha256), firstHashes, "the trace set has its per-path input hash sidecar");

    fs.writeFileSync(path.join(identityRoot, changedPath), "second version\n");
    const currentHashes = identityHashes(identityRoot, inputPaths);
    const lines = [], log = console.log;
    console.log = line => lines.push(String(line));
    try {
      recordTestReuse(identityRoot, [testName], [{test: testName, status: "passed", trace: {complete: true, inputPaths, inputHashes: currentHashes}}], "c".repeat(64), new Map([[testName, first]]));
    } finally { console.log = log; }
    assert.ok(lines.includes(`RERUN_CHANGED ${testName} ${changedPath}`), "RERUN_CHANGED names the sole file changed between the two fixture runs");
  } finally {
    if (previousCanonicalRoot === undefined) delete process.env.TQP_TEST_LOCAL_CANONICAL_CACHE_ROOT;
    else process.env.TQP_TEST_LOCAL_CANONICAL_CACHE_ROOT = previousCanonicalRoot;
    if (previousLedgerRoot === undefined) delete process.env.TQP_TEST_LOCAL_REUSE_LEDGER_ROOT;
    else process.env.TQP_TEST_LOCAL_REUSE_LEDGER_ROOT = previousLedgerRoot;
    removeTempDirSafe(identityRoot);
  }
} finally { removeTempDirSafe(cacheRoot); }

console.log("test_w705b_trace_cache_ignore: PASS");
