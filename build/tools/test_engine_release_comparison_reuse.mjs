import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {after, test} from "node:test";
import {computeEngineTreeHash} from "./lib/engine_tree.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {recordCanonicalTestResults} from "./affected_tests.mjs";
import {classifyTestFailures, findComparisonPasses} from "./engine_release.mjs";

const privateTemp = path.resolve("build/runtime/test_engine_release_comparison_reuse");
fs.mkdirSync(privateTemp, {recursive: true});
process.env.TEMP = privateTemp;
process.env.TMP = privateTemp;
const roots = [];
let fixtureSequence = 0;
after(() => {
  // TEMP/TMP stay on the private directory until exit: test_temp's exit cleanup re-checks containment against os.tmpdir().
  for (const root of roots) removeTempDirSafe(root);
});

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
function command(root, args, {allowFailure = false} = {}) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  if (!allowFailure && (result.error || result.status !== 0)) throw new Error(result.stderr || result.error?.message || "git fixture command failed");
  return String(result.stdout || "").trim();
}
function write(root, relative, content) {
  const file = path.join(root, ...relative.split("/"));
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, content);
}
function makeRepo({testName = "test_reuse.mjs", testSource = "export const value = 1;\n", dependency = "baseline\n"} = {}) {
  const root = makeTestTempDir("w454b8-fixture-"); roots.push(root);
  const series = FIXTURE_RANGE_LABEL.match(/^EP(\d)/)?.[1];
  const fixtureEpisode = assertFixtureEpisode(`EP${series}${String(fixtureSequence++).padStart(2, "0")}`, "create isolated release fixture");
  command(root, ["init", "-q"]);
  command(root, ["config", "user.email", "fixture@example.invalid"]);
  command(root, ["config", "user.name", "fixture"]);
  write(root, ".gitattributes", "* -text\n");
  write(root, "package.json", '{"type":"module"}\n');
  write(root, "package-lock.json", "{}\n");
  write(root, "node_modules/.package-lock.json", "{}\n");
  write(root, "build/tools/lib/hardening_test_catalog.mjs", "export {};\n");
  write(root, "build/tools/lib/test_timeouts.mjs", "export {};\n");
  write(root, "build/tools/lib/test_input_trace.mjs", "export {};\n");
  write(root, "build/tools/lib/contained_temp.mjs", "export {};\n");
  write(root, "build/config/affected_tests.json", '{"schemaVersion":1,"mappings":[]}\n');
  write(root, "build/config/engine_tree_policy.json", fs.readFileSync(path.resolve("build/config/engine_tree_policy.json"), "utf8"));
  write(root, `build/tools/${testName}`, testSource);
  write(root, "build/tools/lib/fixture-dependency.mjs", dependency);
  command(root, ["add", "."]);
  command(root, ["commit", "-qm", "fixture baseline"]);
  const commit = command(root, ["rev-parse", "HEAD"]);
  return {root, commit, test: `build/tools/${testName}`, fixtureEpisode};
}
function tracePaths(testPath) {
  return [testPath, "build/tools/lib/hardening_test_catalog.mjs", "build/tools/lib/test_timeouts.mjs", "build/tools/lib/test_input_trace.mjs", "build/tools/lib/contained_temp.mjs", "package.json", "package-lock.json", "node_modules/.package-lock.json", "build/tools/lib/fixture-dependency.mjs"];
}
function recordPass(fixture, {scope = "traced", inputPaths = tracePaths(fixture.test)} = {}) {
  const treeHash = computeEngineTreeHash(fixture.root, fixture.commit).hash;
  const trace = scope === "traced" ? {complete: true, inputPaths} : null;
  const rows = recordCanonicalTestResults(fixture.root, [{test: fixture.test, candidateTreeHash: treeHash, sourceCommit: fixture.commit, status: "passed", outputSha256: sha("pass"), sourceIsolation: true, trace}]);
  assert.equal(rows.length, 1);
  return rows[0];
}
const failure = test => ({test, exitCode: 1, error: null, output: "current failure"});

test("exact-base traced PASS avoids a comparison checkout after candidate input changes", () => {
  const fixture = makeRepo();
  const row = recordPass(fixture);
  write(fixture.root, "build/tools/lib/fixture-dependency.mjs", "candidate changed\n");
  const before = fs.readFileSync(path.join(fixture.root, "build/tools/test_reuse.mjs"));
  let creates = 0, runs = 0;
  const result = classifyTestFailures(fixture.root, {commit: fixture.commit}, [failure(fixture.test)], {
    createCheckout() { creates++; throw new Error("unexpected comparison checkout"); },
    run() { runs++; throw new Error("unexpected test run"); },
  });
  assert.equal(creates, 0);
  assert.equal(runs, 0);
  assert.equal(result.newFailures.length, 1);
  assert.equal(result.newFailures[0].releaseBucket, "NEW");
  assert.equal(result.newFailures[0].blocking, true);
  assert.equal(result.newFailures[0].baseline.execution, "reused");
  assert.equal(result.newFailures[0].baseline.reusedResult.identitySha256, row.identitySha256);
  assert.deepEqual(fs.readFileSync(path.join(fixture.root, "build/tools/test_reuse.mjs")), before);
});

test("matching input-closure and candidate records are checked with the canonical identity", () => {
  const closure = makeRepo({testName: "test_closure.mjs"});
  const closureRow = recordPass(closure, {scope: "input-closure"});
  assert.equal(closureRow.cacheScope, "input-closure");
  assert.equal(findComparisonPasses(closure.root, {commit: closure.commit}, [closure.test]).has(closure.test), true);
  const candidate = makeRepo({testName: "test_candidate.mjs", testSource: "import {spawnSync} from 'node:child_process'; export const x = spawnSync;\n"});
  const candidateRow = recordPass(candidate, {scope: "candidate"});
  assert.equal(candidateRow.cacheScope, "candidate");
  assert.equal(findComparisonPasses(candidate.root, {commit: candidate.commit}, [candidate.test]).has(candidate.test), true);
  write(candidate.root, "build/tools/test_candidate.mjs", "export const changed = true;\n");
  assert.equal(findComparisonPasses(candidate.root, {commit: candidate.commit}, [candidate.test]).has(candidate.test), false);
});

test("only misses run in one comparison checkout and original ordering including duplicates is preserved", () => {
  const fixture = makeRepo();
  const row = recordPass(fixture);
  const missing = "build/tools/test_missing.mjs";
  write(fixture.root, missing, "export {};\n");
  let creates = 0, cleanups = 0, ran = [];
  const result = classifyTestFailures(fixture.root, {commit: fixture.commit}, [failure(fixture.test), failure(missing), failure(fixture.test)], {
    findPasses() { return new Map([[fixture.test, {status: "passed", execution: "reused", reusedResult: {identitySha256: row.identitySha256}}]]); },
    createCheckout() { creates++; return {root: fixture.root, cleanup() { cleanups++; }}; },
    run(_file, args) { ran.push(path.relative(fixture.root, args.at(-1)).replaceAll("\\", "/")); return {status: 1, signal: null, error: null, stdout: "", stderr: ""}; },
  });
  assert.equal(creates, 1);
  assert.equal(cleanups, 1);
  assert.deepEqual(ran, [missing]);
  assert.equal(result.newFailures.length, 2);
  assert.deepEqual(result.newFailures.map(value => value.test), [fixture.test, fixture.test]);
  assert.equal(result.preExistingFailures.length, 1);
  assert.equal(result.preExistingFailures[0].test, missing);
});

test("missing comparison tests and unavailable checkout stay blocking; empty failures do no lookup", () => {
  const fixture = makeRepo();
  let lookups = 0, creates = 0;
  const empty = classifyTestFailures(fixture.root, {commit: fixture.commit}, [], {findPasses() { lookups++; }, createCheckout() { creates++; }});
  assert.deepEqual(empty, {newFailures: [], preExistingFailures: []});
  assert.equal(lookups, 0);
  assert.equal(creates, 0);
  const result = classifyTestFailures(fixture.root, {commit: fixture.commit}, [failure("build/tools/test_absent.mjs")], {
    findPasses() { return new Map(); }, createCheckout() { creates++; throw new Error("checkout blocked"); },
  });
  assert.equal(creates, 1);
  assert.equal(result.newFailures[0].blocking, true);
  assert.equal(result.newFailures[0].baseline.status, "unavailable");
});

test("malformed, foreign, stale, future, failed, and nonisolated records miss while the age ceiling is inclusive", () => {
  const fixture = makeRepo();
  const row = recordPass(fixture);
  const cachePath = path.join(fixture.root, ".git", "canonical_test_results.json");
  const original = JSON.parse(fs.readFileSync(cachePath, "utf8"));
  const fields = [
    {sourceCommit: "f".repeat(40)}, {sourceEngineTreeHash: "0".repeat(64)}, {identitySha256: "bad"},
    {command: "node"}, {runtime: null}, {sourceIsolation: false}, {status: "failed"},
    {recordedAt: new Date(Date.now() + 10_000).toISOString()},
    {recordedAt: new Date(Date.now() - 604800001).toISOString()}, {cacheScope: "none"},
  ];
  for (const patch of fields) {
    fs.writeFileSync(cachePath, JSON.stringify({...original, records: [{...row, ...patch}]}));
    assert.equal(findComparisonPasses(fixture.root, {commit: fixture.commit}, [fixture.test]).has(fixture.test), false);
  }
  const boundaryNow = Date.now();
  fs.writeFileSync(cachePath, JSON.stringify({...original, records: [{...row, recordedAt: new Date(boundaryNow - 604800000).toISOString()}]}));
  assert.equal(findComparisonPasses(fixture.root, {commit: fixture.commit}, [fixture.test], {now: boundaryNow}).has(fixture.test), true);
  fs.writeFileSync(cachePath, JSON.stringify({...original, records: [
    {...row, recordedAt: new Date(boundaryNow - 1000).toISOString()},
    {...row, sourceCommit: "f".repeat(40), recordedAt: new Date(boundaryNow).toISOString()},
  ]}));
  assert.equal(findComparisonPasses(fixture.root, {commit: fixture.commit}, [fixture.test], {now: boundaryNow}).has(fixture.test), true);
  fs.writeFileSync(cachePath, "not json");
  assert.equal(findComparisonPasses(fixture.root, {commit: fixture.commit}, [fixture.test]).has(fixture.test), false);
});

test("trace tampering or changed environment tool and dependency installation misses", () => {
  const fixture = makeRepo();
  const row = recordPass(fixture);
  const cachePath = path.join(fixture.root, ".git", "canonical_test_results.json");
  const raw = fs.readFileSync(cachePath, "utf8"), cache = JSON.parse(raw);
  for (const patch of [{identitySha256: "0".repeat(64)}, {inputClosureSha256: "0".repeat(64)}, {traceSetSha256: "f".repeat(64)}]) {
    fs.writeFileSync(cachePath, JSON.stringify({...cache, records: [{...row, ...patch}]}));
    assert.equal(findComparisonPasses(fixture.root, {commit: fixture.commit}, [fixture.test]).has(fixture.test), false);
  }
  fs.writeFileSync(cachePath, raw);
  const traceFile = path.join(fixture.root, ".git", "canonical_test_traces", `${row.traceSetSha256}.json`);
  const traceRaw = fs.readFileSync(traceFile, "utf8");
  fs.writeFileSync(traceFile, `${traceRaw} `);
  assert.equal(findComparisonPasses(fixture.root, {commit: fixture.commit}, [fixture.test]).has(fixture.test), false);
  fs.writeFileSync(traceFile, traceRaw);
  // Only allowlisted variables bind identity (W474): launcher noise must still hit, an allowlisted change must miss.
  const priorEnv = process.env.TZ, priorNoise = process.env.TQP_W454B8_IDENTITY;
  process.env.TQP_W454B8_IDENTITY = "launcher-noise";
  assert.equal(findComparisonPasses(fixture.root, {commit: fixture.commit}, [fixture.test]).has(fixture.test), true);
  if (priorNoise === undefined) delete process.env.TQP_W454B8_IDENTITY; else process.env.TQP_W454B8_IDENTITY = priorNoise;
  process.env.TZ = "Pacific/Chatham";
  assert.equal(findComparisonPasses(fixture.root, {commit: fixture.commit}, [fixture.test]).has(fixture.test), false);
  if (priorEnv === undefined) delete process.env.TZ; else process.env.TZ = priorEnv;
  const priorPath = process.env.PATH;
  const toolDirectory = path.join(fixture.root, "tool-bin");
  fs.mkdirSync(toolDirectory, {recursive: true});
  const toolName = "w454b8-fixture-tool";
  write(fixture.root, `tool-bin/${toolName}${process.platform === "win32" ? ".EXE" : ""}`, "tool bytes");
  const toolRow = recordCanonicalTestResults(fixture.root, [{test: fixture.test, candidateTreeHash: computeEngineTreeHash(fixture.root, fixture.commit).hash, sourceCommit: fixture.commit, status: "passed", outputSha256: sha("tool"), sourceIsolation: true, trace: {complete: true, inputPaths: [...tracePaths(fixture.test), `@tool/${toolName}`]}}])[0];
  // Keep only the tool-bound PASS so the tool-independent baseline row cannot satisfy the lookup.
  const toolCache = JSON.parse(fs.readFileSync(cachePath, "utf8"));
  fs.writeFileSync(cachePath, JSON.stringify({...toolCache, records: toolCache.records.filter(record => record.identitySha256 === toolRow.identitySha256)}));
  assert.equal(findComparisonPasses(fixture.root, {commit: fixture.commit}, [fixture.test]).has(fixture.test), true);
  const beforeLookup = fs.readFileSync(cachePath, "utf8");
  process.env.PATH = `${toolDirectory}${path.delimiter}${priorPath || ""}`;
  assert.equal(findComparisonPasses(fixture.root, {commit: fixture.commit}, [fixture.test]).has(fixture.test), false);
  if (priorPath === undefined) delete process.env.PATH; else process.env.PATH = priorPath;
  assert.ok(toolRow);
  assert.equal(fs.readFileSync(cachePath, "utf8"), beforeLookup);
});

test("baseline probes lists and trees reconstruct binary bytes without executing source", () => {
  const fixture = makeRepo();
  write(fixture.root, "build/tools/fixture-view/binary.dat", Buffer.from([0, 1, 2, 255, 10]));
  write(fixture.root, "build/tools/fixture-view/nested/item.txt", "baseline trailing newline\n");
  command(fixture.root, ["add", "build/tools/fixture-view"]);
  command(fixture.root, ["commit", "-qm", "add traced view"]);
  fixture.commit = command(fixture.root, ["rev-parse", "HEAD"]);
  const paths = [...tracePaths(fixture.test), "@probe/build/tools/fixture-view", "@probe/build/tools/fixture-view/missing.bin", "@list/build/tools/fixture-view", "@tree/build/tools/fixture-view", "build/tools/fixture-view/binary.dat"];
  recordPass(fixture, {inputPaths: paths});
  write(fixture.root, "build/tools/fixture-view/binary.dat", Buffer.from([9, 8, 7]));
  write(fixture.root, "build/tools/fixture-view/nested/item.txt", "candidate text\n");
  write(fixture.root, "build/tools/fixture-view/new.txt", "candidate only\n");
  const result = findComparisonPasses(fixture.root, {commit: fixture.commit}, [fixture.test]);
  assert.equal(result.has(fixture.test), true);
  assert.equal(fs.readdirSync(path.join(fixture.root, "build/runtime/engine_release_comparison_identity")).length, 0);
});

test("comparison fallback restores candidate environment and source isolation", () => {
  const fixture = makeRepo();
  const name = "build/tools/test_unrecorded.mjs";
  write(fixture.root, name, "export const baseline = true;\n");
  command(fixture.root, ["add", name]);
  command(fixture.root, ["commit", "-qm", "add test"]);
  const comparisonCommit = command(fixture.root, ["rev-parse", "HEAD"]);
  const sentinel = "c".repeat(64), seen = [];
  process.env.TEST_PLAN_CANDIDATE_TREE_HASH = sentinel;
  const result = classifyTestFailures(fixture.root, {commit: comparisonCommit}, [failure(name)], {
    findPasses() { return new Map(); },
    createCheckout(_root, commit) { assert.equal(commit, comparisonCommit); return {root: fixture.root, cleanup() {}}; },
    run() { seen.push(process.env.TEST_PLAN_CANDIDATE_TREE_HASH); return {status: 0, signal: null, error: null, stdout: "", stderr: ""}; },
  });
  assert.equal(process.env.TEST_PLAN_CANDIDATE_TREE_HASH, sentinel);
  assert.equal(result.newFailures[0].blocking, true);
  assert.equal(seen[0], computeEngineTreeHash(fixture.root, comparisonCommit).hash);
  assert.notEqual(seen[0], sentinel);
  let cleanups = 0;
  const thrown = classifyTestFailures(fixture.root, {commit: comparisonCommit}, [failure(name)], {
    findPasses() { return new Map(); },
    createCheckout() { return {root: fixture.root, cleanup() { cleanups++; }}; },
    run() { throw new Error("fixture runner failure"); },
  });
  assert.equal(thrown.newFailures[0].baseline.status, "unavailable");
  assert.equal(cleanups, 1);
  assert.equal(process.env.TEST_PLAN_CANDIDATE_TREE_HASH, sentinel);
  const mutated = classifyTestFailures(fixture.root, {commit: comparisonCommit}, [failure(name)], {
    findPasses() { return new Map(); },
    createCheckout() { return {root: fixture.root, cleanup() {}}; },
    run() { write(fixture.root, name, "baseline mutation\n"); return {status: 0, error: null, stdout: "", stderr: ""}; },
  });
  assert.equal(mutated.newFailures[0].baseline.status, "unavailable");
  delete process.env.TEST_PLAN_CANDIDATE_TREE_HASH;
});

test("cached baseline PASS remains a blocking current failure with unchanged evidence", () => {
  const fixture = makeRepo();
  recordPass(fixture);
  const cachePath = path.join(fixture.root, ".git", "canonical_test_results.json");
  const before = fs.readFileSync(cachePath, "utf8");
  const result = classifyTestFailures(fixture.root, {commit: fixture.commit}, [failure(fixture.test)]);
  assert.equal(result.newFailures[0].blocking, true);
  assert.equal(result.newFailures[0].current.exitCode, 1);
  assert.equal(result.newFailures[0].baseline.execution, "reused");
  assert.equal(fs.readFileSync(cachePath, "utf8"), before);
});
