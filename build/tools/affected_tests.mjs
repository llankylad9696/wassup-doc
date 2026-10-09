#!/usr/bin/env node
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {spawnSync} from "node:child_process";
import os from "node:os";
import {defaultTestConcurrency, testTimeoutMs} from "./lib/test_timeouts.mjs";
import {CRITICAL_TESTS, discoverHardeningTests, hardeningTestArguments, hardeningTestCommand, hardeningTestResource, quietTestEnvironment} from "./lib/hardening_test_catalog.mjs";
import {computeEngineTreeHash, globPathMatches} from "./lib/engine_tree.mjs";
import {RELEASE_OWNER_ENV, releaseAwareConcurrency, releaseMarkerPath} from "./lib/release_marker.mjs";
// The untracked release-candidate projection must not disable result caching/recording during a release (2026-10-09).
import {RELEASE_CANDIDATE_PATHS} from "./lib/preship_untracked_guard.mjs";


function git(root, args) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 32 * 1024 * 1024});
  if (result.error || result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.error?.message || String(result.stderr || result.stdout || result.status).trim()}`);
  return result.stdout;
}

function normalize(relative) { return String(relative).replaceAll("\\", "/").replace(/^\.\//, ""); }

export function affectedTestArguments(test) {
  return hardeningTestArguments(test);
}

// Work-order logs/reports under plan/orders are written by running lanes during preship; they are not test inputs,
// so they must not trigger the serial fallback (which stops at the first failure: one failure per ship, 2026-10-01).
export function repositoryStatus(root = process.cwd()) {
  return String(git(root, ["status", "--porcelain=v1", "--untracked-files=all"])).replaceAll("\r\n", "\n")
    .split("\n").filter(line => !/^.. "?plan\/orders\//.test(line) && !(line.startsWith("?? ") && RELEASE_CANDIDATE_PATHS.includes(line.slice(3).trim()))).join("\n").trim();
}

function walkTests(root) {
  return discoverHardeningTests(root).map(normalize);
}

function localImports(source) {
  const results = [];
  const expressions = [
    /\b(?:import|export)\s+(?:[^'";]*?\s+from\s+)?["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const expression of expressions) {
    for (const match of source.matchAll(expression)) if (match[1].startsWith(".")) results.push(match[1]);
  }
  return results;
}

// Per-process memo of committed source reads: canonicalTestInputIdentity re-walked the same import graph for
// every literal path of every test (~29 s per test; ~87 min for the release all-suite, 2026-09-28). Test runs
// require a clean committed tree, so file contents cannot change underneath one process.
const isFileMemo = new Map(), textMemo = new Map(), closureMemo = new Map();
// Runtime state is not test source: the canonical cache, release ledger, journals and job state change during every
// release, so hashing them made recorded identities unmatchable at evidence time (2026-09-28). Tests that read
// runtime state are already scoped to the candidate tree (runtimeRead), which is what binds them.
export const VOLATILE_RUNTIME_INPUT = /^(?:build\/runtime\/|build\/analytics\/|build\/stage_journal\.json$|build\/episode_cursor\.json$|build\/STAGE_STATUS\.md$|production\/jobs\/|production\/completed\/)/;
function isFileCached(absolute) {
  if (!isFileMemo.has(absolute)) { let ok = false; try { ok = fs.statSync(absolute).isFile(); } catch {} if (!ok) return false; isFileMemo.set(absolute, ok); }
  return isFileMemo.get(absolute);
}
const hashMemo = new Map();
function fileHashCached(absolute) {
  if (!hashMemo.has(absolute)) hashMemo.set(absolute, sha256(fs.readFileSync(absolute)));
  return hashMemo.get(absolute);
}
function readTextCached(absolute) {
  if (!textMemo.has(absolute)) textMemo.set(absolute, fs.readFileSync(absolute, "utf8"));
  return textMemo.get(absolute);
}
function resolveImport(root, from, specifier) {
  const base = path.resolve(root, path.dirname(from), specifier);
  const candidates = [base, `${base}.mjs`, `${base}.js`, `${base}.json`, path.join(base, "index.mjs")];
  return candidates.map(candidate => path.relative(root, candidate)).find(relative => {
    const absolute = path.resolve(root, relative);
    return absolute.startsWith(`${path.resolve(root)}${path.sep}`) && isFileCached(absolute);
  }) || null;
}

function dependencyClosure(root, entry, cache = null) {
  const memoKey = `${path.resolve(root)}\0${normalize(entry)}`;
  if (!cache && closureMemo.has(memoKey)) return closureMemo.get(memoKey);
  if (cache?.has(entry)) return cache.get(entry);
  const visited = new Set();
  const pending = [entry];
  while (pending.length) {
    const current = normalize(pending.pop());
    if (visited.has(current)) continue;
    visited.add(current);
    const file = path.join(root, current);
    if (!isFileCached(file)) continue;
    const source = readTextCached(file);
    for (const specifier of localImports(source)) {
      const resolved = resolveImport(root, current, specifier);
      if (resolved && !visited.has(resolved)) pending.push(resolved);
    }
  }
  if (cache) cache.set(entry, visited); else closureMemo.set(memoKey, visited);
  return visited;
}

const CACHE_FILE = "canonical_test_results.json";
const TEST_HARNESS_INPUTS = ["build/tools/lib/hardening_test_catalog.mjs", "build/tools/lib/test_timeouts.mjs", "build/tools/lib/release_marker.mjs", "build/tools/affected_tests.mjs", "build/tools/verify_project_hardening.mjs", "build/config/affected_tests.json", "package.json", "package-lock.json", "production/EXECUTION_MAP.json"];
const identityMemo = new Map();
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
// Shell/worktree selectors and release coordination do not affect the tests; omit them from both identity and child env.
const NON_TEST_LAUNCHER_ENV = new Set(["PRESHIP_ROOT", "PWD", "OLDPWD", "SHLVL", "_", "TQP_SHIP_PARENT_PID", RELEASE_OWNER_ENV]);
export function canonicalTestEnvironment() {
  return Object.fromEntries(Object.entries({...process.env, CI: process.env.CI || "1", PRODUCTION_AGENT: process.env.PRODUCTION_AGENT || "agent", NODE_NO_WARNINGS: "1"})
    .filter(([key]) => !key.startsWith("TEST_PLAN_") && !NON_TEST_LAUNCHER_ENV.has(key))
    .sort(([a], [b]) => a.localeCompare(b)));
}
const testChildEnvironment = () => quietTestEnvironment(canonicalTestEnvironment());
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (!value || typeof value !== "object") return JSON.stringify(value);
  return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + stable(value[key])).join(",") + "}";
}
function addInputFiles(root, relative, output) {
  const file = path.join(root, relative);
  if (!fs.existsSync(file)) return;
  const stat = fs.statSync(file);
  if (stat.isFile()) { output.add(normalize(relative)); return; }
  if (!stat.isDirectory()) return;
  for (const entry of fs.readdirSync(file, {withFileTypes: true})) {
    const child = path.posix.join(normalize(relative), entry.name);
    if (entry.isDirectory()) addInputFiles(root, child, output);
    else if (entry.isFile()) output.add(child);
  }
}

export function canonicalTestInputIdentity(root, test, {candidateTreeHash = null} = {}) {
  const relativeTest = normalize(test), command = hardeningTestCommand(relativeTest, `<ROOT>/${relativeTest}`).slice(1);
  const memoKey = `${path.resolve(root)}\0${relativeTest}\0${stable(command)}\0${process.version}\0${process.platform}\0${process.arch}\0${candidateTreeHash || ""}`;
  if (identityMemo.has(memoKey)) return identityMemo.get(memoKey);
  const files = new Set([...dependencyClosure(root, relativeTest), ...TEST_HARNESS_INPUTS]);
  for (const directory of ["build/config", "build/schemas", "build/contracts", "build/fixtures"]) addInputFiles(root, directory, files);
  const literalPath = /["'`]((?:build|engine|engine-tests|production|plan|research|scripts|metadata|assets|videos|fonts)\/[^"'`]+)["'`]/g;
  const pending = [...files].filter(file => /\.(?:mjs|cjs|js)$/i.test(file)), visited = new Set();
  while (pending.length) {
    const relative = pending.pop();
    if (visited.has(relative)) continue;
    visited.add(relative);
    const file = path.join(root, relative);
    if (!isFileCached(file)) continue;
    const source = readTextCached(file);
    for (const match of source.matchAll(literalPath)) {
      const target = normalize(match[1]);
      if (VOLATILE_RUNTIME_INPUT.test(target) || !isFileCached(path.join(root, target))) continue;
      files.add(target);
      if (/\.(?:mjs|cjs|js)$/i.test(target)) for (const nested of dependencyClosure(root, target)) pending.push(nested);
    }
  }
  const fileHashes = [...files].filter(relative => isFileCached(path.join(root, relative)))
    .sort((a, b) => a.localeCompare(b)).map(relative => ({path: relative, sha256: fileHashCached(path.join(root, relative))}));
  const sourceText = [...visited].map(relative => { try { return fs.readFileSync(path.join(root, relative), "utf8"); } catch { return ""; } }).join("\n");
  const basename = path.posix.basename(relativeTest);
  const live = /^test_live_.*\.mjs$/i.test(basename) || /^test_.*integration_live.*\.mjs$/i.test(basename);
  const broadScan = /(?:git\s+(?:status|diff|ls-files)|readdirSync\s*\(\s*(?:ROOT|repoRoot|process\.cwd\s*\(\)))/i.test(sourceText);
  const runtimeRead = /build[\\/]runtime|production[\\/]jobs|production[\\/]completed/i.test(sourceText);
  const childProcessUse = /(?:node:child_process|child_process|\bspawn(?:Sync)?\s*\(|\bexecFile(?:Sync)?\s*\()/i.test(sourceText);
  const mappedTest = (() => {
    try { return JSON.parse(fs.readFileSync(path.join(root, "build/config/affected_tests.json"), "utf8")).mappings.some(row => row.tests?.map(normalize).includes(relativeTest)); }
    catch { return true; }
  })();
  const cacheScope = live ? "none" : (broadScan || runtimeRead || childProcessUse || mappedTest) ? "candidate" : "input-closure";
  const testEnv = canonicalTestEnvironment();
  const environmentSha256 = sha256(stable(testEnv));
  const runtime = {node: process.version, platform: process.platform, arch: process.arch, executable: process.execPath};
  const inputClosureSha256 = sha256(stable(fileHashes));
  const identityBasis = {test: relativeTest, command, inputClosureSha256, environmentSha256, runtime, cacheScope,
    ...(cacheScope === "candidate" ? {candidateTreeHash} : {})};
  const identity = {test: relativeTest, command, fileHashes, inputClosureSha256, environmentSha256, runtime, cacheScope, identitySha256: sha256(stable(identityBasis))};
  identityMemo.set(memoKey, identity);
  return identity;
}

// The cache is consulted once per test; re-parsing it every time (58 MB with per-file hash lists) kept the
// release all-suite CPU-bound for an hour with no test running (2026-09-28). Parse once per file version and
// store records without per-file hash lists (inputClosureSha256 already binds them).
const testCacheMemo = new Map(), testCachePathMemo = new Map();
function canonicalTestCachePath(root) {
  const absoluteRoot = path.resolve(root);
  // releaseMarkerPath resolves the shared Git common directory, with build/runtime as its non-Git fallback.
  if (!testCachePathMemo.has(absoluteRoot)) testCachePathMemo.set(absoluteRoot, path.join(path.dirname(releaseMarkerPath(absoluteRoot)), CACHE_FILE));
  return testCachePathMemo.get(absoluteRoot);
}
function compactCacheRecord(record) {
  if (!record || typeof record !== "object" || !("fileHashes" in record)) return record;
  const {fileHashes, ...compact} = record;
  return compact;
}
function cacheRecordKey(record) { return `${record.sourceEngineTreeHash || ""}:${record.identitySha256}`; }
function cacheStatKey(stat) { return `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}:${stat.ino}`; }
function readTestCacheFile(file, {fresh = false} = {}) {
  let stat;
  try { stat = fs.statSync(file); } catch { return {schemaVersion: 1, records: []}; }
  const key = cacheStatKey(stat), memo = testCacheMemo.get(file);
  if (!fresh && memo?.key === key) return {schemaVersion: 1, records: [...memo.records]};
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    const records = value.schemaVersion === 1 && Array.isArray(value.records) ? value.records.map(compactCacheRecord) : [];
    testCacheMemo.set(file, {key, records});
    return {schemaVersion: 1, records: [...records]};
  } catch { return {schemaVersion: 1, records: []}; }
}
function readTestCache(root) { return readTestCacheFile(canonicalTestCachePath(root)); }
function acquireTestCacheLock(file) {
  const lockFile = `${file}.lock`, lockId = crypto.randomUUID(), owner = JSON.stringify({pid: process.pid, lockId, startedAt: Date.now()});
  const waitBuffer = new Int32Array(new SharedArrayBuffer(4)), deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    let descriptor;
    try {
      descriptor = fs.openSync(lockFile, "wx");
      fs.writeFileSync(descriptor, owner, "utf8");
      fs.fsyncSync(descriptor);
      fs.closeSync(descriptor);
      return () => { try { if (fs.readFileSync(lockFile, "utf8") === owner) fs.rmSync(lockFile, {force: true}); } catch (error) { if (error?.code !== "ENOENT") throw error; } };
    } catch (error) {
      if (descriptor !== undefined) { try { fs.closeSync(descriptor); } catch {} }
      if (error?.code !== "EEXIST") throw error;
    }
    try {
      const raw = fs.readFileSync(lockFile, "utf8"), stat = fs.statSync(lockFile);
      let lock;
      try { lock = JSON.parse(raw); } catch {}
      let alive = false;
      if (Number.isSafeInteger(lock?.pid) && lock.pid > 0) {
        try { process.kill(lock.pid, 0); alive = true; } catch (error) { alive = error?.code === "EPERM"; }
      }
      if (!alive && Date.now() - stat.mtimeMs > 120_000 && fs.readFileSync(lockFile, "utf8") === raw) fs.rmSync(lockFile, {force: true});
    } catch (error) { if (error?.code !== "ENOENT") throw error; }
    Atomics.wait(waitBuffer, 0, 0, 50);
  }
  throw new Error(`timed out waiting for canonical test cache lock: ${lockFile}`);
}
function writeTestCache(root, updates) {
  const file = canonicalTestCachePath(root), temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const releaseLock = acquireTestCacheLock(file);
  try {
    const recordsByKey = new Map(readTestCacheFile(file, {fresh: true}).records.map(row => [cacheRecordKey(row), row]));
    for (const record of updates) {
      const compact = compactCacheRecord(record), key = cacheRecordKey(compact);
      recordsByKey.delete(key);
      recordsByKey.set(key, compact);
    }
    const records = [...recordsByKey.values()].slice(-5000);
    fs.writeFileSync(temp, `${JSON.stringify({schemaVersion: 1, records})}\n`, {flag: "wx"});
    fs.renameSync(temp, file);
    try { const stat = fs.statSync(file); testCacheMemo.set(file, {key: cacheStatKey(stat), records}); } catch {}
  } finally {
    try { fs.rmSync(temp, {force: true}); } finally { releaseLock(); }
  }
}
export function getCanonicalTestCache(root, test, {candidateTreeHash = null, allowBaseline = false} = {}) {
  if (!candidateTreeHash) return null;
  const identity = canonicalTestInputIdentity(root, test, {candidateTreeHash});
  if (identity.cacheScope === "none") return null;
  const records = readTestCache(root).records.filter(row => row.test === identity.test && row.identitySha256 === identity.identitySha256 && row.status === "passed" && row.sourceIsolation === true);
  const current = records.find(row => row.sourceEngineTreeHash === candidateTreeHash);
  if (current) return {...current, reused: "same-candidate"};
  if (allowBaseline && identity.cacheScope === "input-closure") {
    const baseline = records.find(row => row.trustedBaseline === true && row.inputClosureSha256 === identity.inputClosureSha256 && row.environmentSha256 === identity.environmentSha256);
    if (baseline) return {...baseline, reused: "input-closure"};
  }
  return null;
}
function canonicalTestRecord(root, test, {candidateTreeHash, sourceCommit = null, status, outputSha256, durationMs = null, startedAt = null, endedAt = null, sourceIsolation = false} = {}) {
  if (status !== "passed" || sourceIsolation !== true || !candidateTreeHash || !/^[a-f0-9]{64}$/i.test(String(outputSha256 || ""))) return null;
  const identity = canonicalTestInputIdentity(root, test, {candidateTreeHash});
  if (identity.cacheScope === "none") return null;
  return {schemaVersion: 1, test: identity.test, identitySha256: identity.identitySha256,
    inputClosureSha256: identity.inputClosureSha256, environmentSha256: identity.environmentSha256, command: identity.command,
    runtime: identity.runtime, fileHashes: identity.fileHashes, status, outputSha256, durationMs, startedAt, endedAt, sourceIsolation: true,
    sourceEngineTreeHash: candidateTreeHash, sourceCommit, recordedAt: new Date().toISOString(), cacheScope: identity.cacheScope, trustedBaseline: false};
}
export function recordCanonicalTestResults(root, results = []) {
  const records = results.map(row => canonicalTestRecord(root, row.test, row)).filter(Boolean);
  if (!records.length) return [];
  writeTestCache(root, records);
  return records;
}
export function recordCanonicalTestResult(root, test, options = {}) {
  return recordCanonicalTestResults(root, [{test, ...options}])[0] || null;
}
export function seedCanonicalTestCache(root, previousEvidence) {
  const plan = previousEvidence?.testPlan;
  if (!plan || plan.schemaVersion !== 1 || !Array.isArray(plan.results) || !Array.isArray(plan.inputs) || !/^[a-f0-9]{64}$/i.test(String(plan.planSha256 || ""))) return 0;
  const {planSha256, ...planBody} = plan;
  if (sha256(stable(planBody)) !== planSha256) return 0;
  const seeded = [];
  const planInputs = new Map(plan.inputs.map(row => [row.path, row.sha256]));
  for (const row of plan.results) {
    if (row.status !== "passed" || row.sourceIsolation !== true || !row.inputIdentity || !row.outputSha256 || !row.resultSha256 || row.execution !== "executed") continue;
    const identity = row.inputIdentity, fileHashes = (identity.inputPaths || []).map(inputPath => {
      const inputHash = planInputs.get(inputPath);
      if (!inputHash) throw new Error("trusted baseline test plan omits input " + inputPath + " for " + row.test);
      return {path: inputPath, sha256: inputHash};
    }).sort((a, b) => a.path.localeCompare(b.path));
    if (sha256(stable(fileHashes)) !== identity.inputClosureSha256) throw new Error("trusted baseline test plan input closure hash mismatch for " + row.test);
    const record = {schemaVersion: 1, test: row.test, identitySha256: identity.identitySha256,
      inputClosureSha256: identity.inputClosureSha256, environmentSha256: identity.environmentSha256, command: identity.command,
      runtime: identity.runtime, fileHashes, status: "passed", outputSha256: row.outputSha256,
      durationMs: row.durationMs || null, sourceIsolation: true, sourceEngineTreeHash: previousEvidence.engineTreeHash,
      sourceCommit: previousEvidence.sourceCommit, recordedAt: previousEvidence.generatedAt, cacheScope: identity.cacheScope, trustedBaseline: true,
      baselineRelease: {engineTreeHash: previousEvidence.engineTreeHash, tagName: previousEvidence.tagName, planSha256: plan.planSha256, resultSha256: row.resultSha256}};
    seeded.push(record);
  }
  if (seeded.length) writeTestCache(root, seeded);
  return seeded.length;
}
export function canonicalTestEvidence(root, tests, {candidateTreeHash = null} = {}) {
  const cacheByTest = new Map();
  for (const row of readTestCache(root).records) {
    const rows = cacheByTest.get(row.test) || [];
    rows.push(row);
    cacheByTest.set(row.test, rows);
  }
  const results = [], inputFiles = new Map();
  for (const test of tests) {
    const identity = canonicalTestInputIdentity(root, test, {candidateTreeHash});
    const matching = (cacheByTest.get(identity.test) || []).filter(value => value.identitySha256 === identity.identitySha256 && value.status === "passed" && value.sourceIsolation === true);
    const row = matching.find(value => value.sourceEngineTreeHash === candidateTreeHash) || matching.find(value => value.trustedBaseline === true);
    if (!row) throw new Error(`canonical test evidence is missing a current isolated PASS for ${test}`);
    const reusedResult = row.sourceEngineTreeHash === candidateTreeHash ? null : row.baselineRelease || null;
    const resultSha256 = sha256(stable({test: identity.test, identitySha256: identity.identitySha256, inputClosureSha256: identity.inputClosureSha256,
      outputSha256: row.outputSha256, sourceIsolation: row.sourceIsolation, sourceEngineTreeHash: row.sourceEngineTreeHash, sourceCommit: row.sourceCommit}));
    for (const file of identity.fileHashes) {
      const prior = inputFiles.get(file.path);
      if (prior && prior.sha256 !== file.sha256) throw new Error(`canonical test input changed while building evidence: ${file.path}`);
      inputFiles.set(file.path, file);
    }
    const {fileHashes, ...compactIdentity} = identity;
    compactIdentity.inputPaths = fileHashes.map(file => file.path);
    results.push({test: identity.test, status: row.status, sourceIsolation: row.sourceIsolation, inputIdentity: compactIdentity, outputSha256: row.outputSha256,
      durationMs: row.durationMs || null, startedAt: row.startedAt || null, endedAt: row.endedAt || null,
      sourceEngineTreeHash: row.sourceEngineTreeHash, sourceCommit: row.sourceCommit,
      execution: reusedResult ? "reused" : "executed", reusedResult, resultSha256});
  }
  return {results, inputs: [...inputFiles.values()].sort((a, b) => a.path.localeCompare(b.path))};
}

export function loadAffectedTestMap(root = process.cwd()) {
  const file = path.join(root, "build/config/affected_tests.json");
  const map = JSON.parse(fs.readFileSync(file, "utf8"));
  if (map.schemaVersion !== 1 || !Array.isArray(map.mappings)) throw new Error("affected-test override map is malformed");
  for (const row of map.mappings) {
    if (!row || typeof row.path !== "string" || !Array.isArray(row.tests) || row.tests.some(test => typeof test !== "string")) throw new Error("affected-test override row is malformed");
    for (const test of row.tests) if (!fs.existsSync(path.join(root, test))) throw new Error(`affected-test override points to missing test ${test}`);
  }
  // Tests that are not release gates (e.g. historical-head conformance proofs that need untracked
  // artifacts) must be excluded explicitly, each with a reason, never silently.
  for (const row of map.excludedTests || []) if (!row || typeof row.test !== "string" || typeof row.reason !== "string" || row.reason.trim().length < 20) throw new Error("affected-test exclusion needs a test and a substantive reason");
  return map;
}

export function selectAffectedTests(root, changedFiles, {testFiles = walkTests(root), map = loadAffectedTestMap(root)} = {}) {
  const changed = [...new Set(changedFiles.map(normalize))].sort((a, b) => a.localeCompare(b));
  const closureCache = new Map();
  const selected = new Set();
  for (const test of testFiles) {
    const closure = dependencyClosure(root, test, closureCache);
    if (changed.some(file => closure.has(file))) selected.add(test);
  }
  for (const file of changed) {
    for (const row of map.mappings) if (globPathMatches(row.path, file)) for (const test of row.tests) selected.add(normalize(test));
  }
  for (const row of map.excludedTests || []) selected.delete(normalize(row.test));
  const ordered = [...selected].sort((a, b) => a.localeCompare(b));
  return {changedFiles: changed, tests: ordered, unmappedFiles: changed.filter(file => !ordered.some(test => dependencyClosure(root, test, closureCache).has(file)) && !map.mappings.some(row => globPathMatches(row.path, file)))};
}

function changedFilesFromGit(root, base) {
  const names = new Set();
  const diffArgs = base ? ["diff", "--name-only", "-z", `${base}`] : ["diff", "--name-only", "-z", "HEAD"];
  for (const relative of String(git(root, diffArgs)).split("\0")) if (relative) names.add(normalize(relative));
  for (const relative of String(git(root, ["ls-files", "--others", "--exclude-standard", "-z"])).split("\0")) if (relative) names.add(normalize(relative));
  return [...names];
}

function changedPathsForPreship(root, base, head) {
  return String(git(root, ["diff", "--name-only", "-z", `${base}`, `${head}`, "--", "build", "production", "src", "engine"]))
    .split("\0").filter(Boolean).map(normalize);
}

function stageTestsForChangedEnginePaths(root, changedPaths) {
  const stages = new Set([...changedPaths.join("\n").matchAll(/(?:^|[\/._-])S(\d{2})(?=$|[\/._-])/gmi)].map(match => Number(match[1])));
  if (!stages.size) return [];
  const found = [];
  const visit = directory => {
    if (!fs.existsSync(directory)) return;
    for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
      if (entry.isDirectory() && entry.name === "legacy") continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile() && entry.name.endsWith(".mjs")) {
        const name = entry.name.toLowerCase();
        const matches = stage => {
          if ([...name.matchAll(/(?:^|[^a-z0-9])s(\d{2})(?=$|[^a-z0-9])/g)].some(match => Number(match[1]) === stage)) return true;
          return [...name.matchAll(/s(\d{2})_s(\d{2})/g)].some(match => stage >= Math.min(Number(match[1]), Number(match[2])) && stage <= Math.max(Number(match[1]), Number(match[2])));
        };
        if ([...stages].some(matches)) found.push(normalize(path.relative(root, file)));
      }
    }
  };
  visit(path.join(root, "engine/tests"));
  return found;
}

export function selectPreshipTests(root, {base = "HEAD", head = "HEAD"} = {}) {
  const changedPaths = changedPathsForPreship(root, base, head);
  const affected = selectAffectedTests(root, changedPaths).tests;
  const critical = CRITICAL_TESTS.map(test => test.includes("/") ? normalize(test) : `build/tools/${test}`);
  const stageTests = stageTestsForChangedEnginePaths(root, changedPaths);
  const removedPaths = String(git(root, ["diff", "--name-only", "--diff-filter=DR", `${base}`, `${head}`]))
    .split(/\r?\n/).filter(Boolean).map(normalize);
  const pathTests = [];
  if (removedPaths.length) {
    // The hardening catalog lists build/tools tests by bare name; resolve them the way CRITICAL_TESTS are.
    for (const test of walkTests(root).map(name => name.includes("/") ? name : `build/tools/${name}`)) {
      const source = fs.readFileSync(path.join(root, test), "utf8");
      if (removedPaths.some(relative => source.includes(path.posix.basename(relative)))) pathTests.push(test);
    }
  }
  const universal = [
    "build/tools/test_execution_blueprint.mjs", "build/tools/test_architecture_regressions.mjs",
    "build/tools/test_schema_check.mjs", "build/tools/test_failure_policy.mjs",
    "engine/tests/pool_first_w103_offline.test.mjs",
  ];
  return [...new Set([...affected, ...stageTests, ...critical, ...pathTests, ...universal])]
    .filter(Boolean).sort((a, b) => a.localeCompare(b));
}

// Parallel pool for the real runner. The release ran its affected tests one at a time (64 tests, 6 minutes,
// 2026-09-26); the pool runs them at defaultTestConcurrency with serial-only tests afterwards. Repository
// mutation is checked for the whole batch; on a mutation the batch is re-run serially for exact attribution.
function runAffectedTestsPool(root, tests, {timeoutMs, status, continueOnFailure, concurrency}) {
  const before = status(root);
  const child = spawnSync(process.execPath, [fileURLToPathSafe(import.meta.url), "--pool-json", String(concurrency), ...(timeoutMs ? ["--timeout-ms", String(timeoutMs)] : []), "--", ...tests], {
    cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 256 * 1024 * 1024,
    env: testChildEnvironment(),
  });
  let rows;
  try { rows = JSON.parse(String(child.stdout || "").trim().split(/\r?\n/).at(-1)); } catch { rows = null; }
  if (!Array.isArray(rows) || rows.length !== tests.length) throw new Error(`parallel affected-test pool failed: ${String(child.stderr || child.error?.message || child.status).slice(-600)}`);
  if (status(root) !== before) return runAffectedTests(root, tests, {timeoutMs, status, continueOnFailure, stdio: "pipe", concurrency: 1});
  // A pool kill on timeout is load, not a verdict (2026-10-09: three passing tests were killed in preship under pool
  // load and cost a 45-minute bootstrap cycle). Re-run each timed-out test once, alone, with its full timeout.
  for (let index = 0; index < rows.length; index += 1) {
    if (rows[index]?.status === "passed" || rows[index]?.exitCode !== null) continue;
    const [rerun] = runAffectedTests(root, [tests[index]], {timeoutMs, status, continueOnFailure: true, stdio: "pipe", concurrency: 1, cache: false});
    if (rerun) rows[index] = {...rerun, poolTimeoutRerun: true};
  }
  // Report every failure from the pool at once: preship stopped at the first one, costing a full cycle per failure (2026-09-28).
  const failures = rows.filter(row => row.status !== "passed");
  if (failures.length && !continueOnFailure) throw new Error(failures.map(failed => `affected test failed: ${failed.test} (exit ${failed.exitCode ?? "unknown"}${failed.error ? `: ${failed.error}` : ""})`).join("\n"));
  return rows;
}
function fileURLToPathSafe(url) { return decodeURIComponent(new URL(url).pathname.replace(/^\/([A-Za-z]:)/, "$1")); }
async function poolMain(args) {
  const {spawn} = await import("node:child_process");
  const concurrency = Math.max(1, Number(args[args.indexOf("--pool-json") + 1]) || 1);
  const timeoutArg = args.indexOf("--timeout-ms") >= 0 ? Number(args[args.indexOf("--timeout-ms") + 1]) : null;
  const tests = args.slice(args.indexOf("--") + 1), root = process.cwd(), rows = new Array(tests.length);
  const runOne = index => new Promise(resolve => {
    const test = tests[index], chunks = [];
    const command = hardeningTestCommand(test, path.join(root, test));
    const child = spawn(command[0], command.slice(1), {cwd: root, env: testChildEnvironment(), windowsHide: true, shell: false});
    const timer = setTimeout(() => child.kill(), timeoutArg || testTimeoutMs(test));
    child.stdout.on("data", chunk => chunks.push(chunk)); child.stderr.on("data", chunk => chunks.push(chunk));
    child.on("close", code => { clearTimeout(timer); const output = Buffer.concat(chunks); rows[index] = {test, status: code === 0 ? "passed" : "failed", exitCode: code, error: code === null ? "timed out or killed" : null, outputSha256: sha256(output), outputBytes: output.length, output: output.toString("utf8").slice(-6000)}; resolve(); });
    child.on("error", error => { clearTimeout(timer); rows[index] = {test, status: "failed", exitCode: null, error: error.message, output: ""}; resolve(); });
  });
  const lanes = new Map();
  for (let index = 0; index < tests.length; index += 1) {
    const resource = hardeningTestResource(tests[index]), queue = lanes.get(resource) || [];
    queue.push(index); lanes.set(resource, queue);
  }
  const runLane = async (queue, workers) => {
    let next = 0;
    await Promise.all(Array.from({length: Math.min(workers, queue.length)}, async () => {
      while (next < queue.length) await runOne(queue[next++]);
    }));
  };
  await Promise.all([...lanes.entries()].map(([resource, queue]) => runLane(queue, resource === "general" ? concurrency : 1)));
  console.log(JSON.stringify(rows));
}

export function runAffectedTests(root, tests, {timeoutMs = null, run = spawnSync, status = repositoryStatus, continueOnFailure = false, stdio = "inherit", concurrency = null, cache = true, allowBaselineCache = false} = {}) {
  if (cache && run === spawnSync && tests.length && status(root) === "") {
    let candidateTreeHash = process.env.TEST_PLAN_CANDIDATE_TREE_HASH || null;
    try { candidateTreeHash ||= computeEngineTreeHash(root, "HEAD").hash; } catch { candidateTreeHash = null; }
    if (candidateTreeHash) {
      const hits = new Map(), fresh = [];
      for (const test of tests) {
        const hit = getCanonicalTestCache(root, test, {candidateTreeHash, allowBaseline: allowBaselineCache});
        if (hit) hits.set(test, hit);
        else fresh.push(test);
      }
      const freshResults = fresh.length
        ? runAffectedTests(root, fresh, {timeoutMs, run, status, continueOnFailure: true, stdio: "pipe", concurrency, cache: false})
        : [];
      const freshByTest = new Map(freshResults.map(row => [row.test, row]));
      const headResult = spawnSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
      const sourceCommit = headResult.status === 0 ? String(headResult.stdout || "").trim() : null;
      const cacheResults = [];
      for (const row of freshResults) {
        const outputSha256 = row.outputSha256 || sha256(row.output || "");
        if (row.status === "passed") cacheResults.push({test: row.test, candidateTreeHash, sourceCommit, status: row.status, outputSha256, sourceIsolation: true});
      }
      recordCanonicalTestResults(root, cacheResults);
      const results = tests.map(test => {
        const hit = hits.get(test);
        if (hit) return {test, status: "passed", exitCode: 0, error: null, output: "", outputSha256: hit.outputSha256, reused: hit.reused, sourceIsolation: true};
        return freshByTest.get(test);
      });
      const failed = results.find(row => row?.status !== "passed");
      if (failed && !continueOnFailure) throw new Error(`affected test failed: ${failed?.test || "unknown"} (exit ${failed?.exitCode ?? "unknown"}${failed?.error ? `: ${failed.error}` : ""})`);
      return results;
    }
  }
  const poolSize = releaseAwareConcurrency(root, concurrency ?? defaultTestConcurrency(os.cpus().length));
  if (run === spawnSync && poolSize > 1 && tests.length > 1) return runAffectedTestsPool(root, tests, {timeoutMs, status, continueOnFailure, concurrency: poolSize});
  const results = [];
  for (const test of tests) {
    const before = status(root);
    const command = hardeningTestCommand(test, path.join(root, test));
    const result = run(command[0], command.slice(1), {
      cwd: root,
      env: testChildEnvironment(),
      stdio,
      windowsHide: true,
      shell: false,
      timeout: timeoutMs ?? testTimeoutMs(test),
    });
    const after = status(root);
    if (before !== after) throw new Error(`affected test mutated repository state: ${test}`);
    const passed = !result.error && result.status === 0;
    const stdout = Buffer.isBuffer(result.stdout) ? result.stdout.toString("utf8") : String(result.stdout || "");
    const stderr = Buffer.isBuffer(result.stderr) ? result.stderr.toString("utf8") : String(result.stderr || "");
    const combinedOutput = `${stdout}${stderr}`;
    const row = {
      test,
      status: passed ? "passed" : "failed",
      exitCode: Number.isInteger(result.status) ? result.status : null,
      error: result.error?.message || null,
      outputSha256: sha256(combinedOutput),
      outputBytes: Buffer.byteLength(combinedOutput),
      output: combinedOutput.slice(-6000),
    };
    if (!passed && !continueOnFailure) throw new Error(`affected test failed: ${test} (exit ${result.status ?? "unknown"}${result.error ? `: ${result.error.message}` : ""})\n${combinedOutput}`);
    results.push(row);
  }
  return results;
}

function main() {
  const args = process.argv.slice(2);
  const value = flag => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : null; };
  const root = path.resolve(value("--root") || process.cwd());
  const explicit = [];
  for (let index = 0; index < args.length; index += 1) if (args[index] === "--file" && args[index + 1]) explicit.push(args[++index]);
  const base = value("--base");
  const head = value("--head") || "HEAD";
  let changed = explicit.length ? explicit : changedFilesFromGit(root, base);
  if (args.includes("--all")) changed = walkTests(root);
  const tests = args.includes("--preship")
    ? selectPreshipTests(root, {base: base || "HEAD", head})
    : selectAffectedTests(root, changed).tests;
  const plan = args.includes("--preship")
    ? {changedFiles: changedPathsForPreship(root, base || "HEAD", head), tests, unmappedFiles: []}
    : selectAffectedTests(root, changed);
  plan.tests = tests;
  if (args.includes("--dry-run")) {
    console.log(JSON.stringify({status: "planned", ...plan}, null, 2));
    return;
  }
  process.env.TQP_QUIET = "1";
  const results = runAffectedTests(root, plan.tests, {continueOnFailure: true});
  if (process.env.TQP_QUIET === "1") {
    for (const row of results) {
      if (row.status !== "passed" && row.output) process.stderr.write(`${row.output}\n`);
      process.stdout.write(`${row.status === "passed" ? "PASS" : "FAIL"} ${row.test} outputBytes=${row.outputBytes ?? Buffer.byteLength(row.output || "")}${row.status === "passed" ? "" : ` exit=${row.exitCode ?? "null"}${row.error ? ` error=${row.error}` : ""}`}\n`);
    }
    console.log(`AFFECTED_TESTS_SUMMARY passed=${results.filter(row => row.status === "passed").length} failed=${results.filter(row => row.status !== "passed").length}`);
    if (results.some(row => row.status !== "passed")) throw new Error("one or more affected tests failed");
  } else console.log(JSON.stringify({status: "passed", ...plan, results}, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href && process.argv.includes("--pool-json")) {
  poolMain(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
} else if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { main(); }
  catch (error) { console.error(`test:affected: ${error.message}`); process.exitCode = 1; }
}
