#!/usr/bin/env node
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {spawnSync} from "node:child_process";
import {createTestRuntime} from "./lib/contained_temp.mjs";
import {removeTempDirSafe} from "./lib/test_temp.mjs";
import os from "node:os";
import {testInputDigest, canonicalTestInputManifest, validateCanonicalTestInputManifest} from "./lib/canonical_test_cache_inputs.mjs";
import {defaultTestConcurrency, testTimeoutMs} from "./lib/test_timeouts.mjs";
import {acquireMachineTestBudget} from "./lib/machine_test_budget.mjs";
import {TRACE_DIR_ENV, TRACE_IGNORED_DIRS_ENV, TRACE_PRELOAD_RELATIVE, TRACE_ROOT_ENV, VOLATILE_RUNTIME_INPUT, materializeTraceJournals, traceImportFlag, verifiedCacheIgnoreDirectories} from "./lib/test_input_trace.mjs";
import {CRITICAL_TESTS, declaredUntraceableTest, discoverHardeningTests, hardeningTestArguments, hardeningTestCommand, hardeningTestResource, planHardeningSuite, poolWorkerBudget, quietTestEnvironment, resourceLaneWorkers} from "./lib/hardening_test_catalog.mjs";
import {computeCurrentEngineTreeHash, computeEngineTreeHash, globPathMatches} from "./lib/engine_tree.mjs";
import {repositoryCacheDirectory} from "./lib/verified_release_cache.mjs";
import {releaseAwareConcurrency, releaseMarkerPath} from "./lib/release_marker.mjs";
import {appendReuseLedgerRow, compareReuseComponents, readReuseLedger, reuseComponentDigests} from "./lib/reuse_ledger.mjs";
import {classifyPoolFailure, repositoryStatus} from "./lib/repository_status.mjs";


function git(root, args) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 32 * 1024 * 1024});
  if (result.error || result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.error?.message || String(result.stderr || result.stdout || result.status).trim()}`);
  return result.stdout;
}

function normalize(relative) { return String(relative).replaceAll("\\", "/").replace(/^\.\//, ""); }

// classifyPoolFailure and repositoryStatus live in lib/repository_status.mjs so release tooling need not load the runner.
export {classifyPoolFailure, repositoryStatus};

export function affectedTestArguments(test) {
  return hardeningTestArguments(test);
}


function walkTests(root) {
  // The catalog lists build/tools tests by bare file name (the hardening runner's canonical form is
  // build/tools/<name>). Without the prefix their import closure resolved from the repo root, was empty, and ~300
  // tests were never selected by import discovery (2026-10-10: W456C/W456E regressions passed lane gates).
  return discoverHardeningTests(root).map(name => normalize(name.includes("/") ? name : `build/tools/${name}`));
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
const directoryMemo = new Map(), literalMemo = new Map(), sourceFlagsMemo = new Map();
let lastMachineTestBudget = null;
// The static source closure excludes runtime state. Actual runtime reads are bound by the observed trace;
// an incomplete trace retains only a fresh candidate execution receipt and cannot authorize reuse.
export {VOLATILE_RUNTIME_INPUT};
function isFileCached(absolute) {
  if (!isFileMemo.has(absolute)) { let ok = false; try { ok = fs.statSync(absolute).isFile(); } catch {} if (!ok) return false; isFileMemo.set(absolute, ok); }
  return isFileMemo.get(absolute);
}
const hashMemo = new Map();
function fileHashCached(absolute) {
  const stat = fs.statSync(absolute), key = `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.ino}`;
  const cached = hashMemo.get(absolute);
  if (!cached || cached.key !== key) hashMemo.set(absolute, {key, hash: sha256(fs.readFileSync(absolute))});
  return hashMemo.get(absolute).hash;
}
function readTextCached(absolute) {
  const stat = fs.statSync(absolute), key = `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.ino}`;
  const cached = textMemo.get(absolute);
  if (!cached || cached.key !== key) textMemo.set(absolute, {key, text: fs.readFileSync(absolute, "utf8")});
  return textMemo.get(absolute).text;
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

const PRESHIP_LAST_FAILURES = "build/runtime/preship_last_failures.json";
export function readPreshipLastFailures(root = process.cwd()) {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(root, PRESHIP_LAST_FAILURES), "utf8"));
    if (value?.schemaVersion !== 1 || !Array.isArray(value.tests) || value.tests.some(test => typeof test !== "string" || !test.trim())) return [];
    return [...new Set(value.tests.map(normalize))].sort((a, b) => a.localeCompare(b));
  } catch { return []; }
}

export function writePreshipLastFailures(root = process.cwd(), tests = []) {
  if (!Array.isArray(tests) || tests.some(test => typeof test !== "string" || !test.trim())) throw new TypeError("preship last failures must be an array of test paths");
  const file = path.join(root, PRESHIP_LAST_FAILURES);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const body = {schemaVersion: 1, recordedAt: new Date().toISOString(), tests: [...new Set(tests.map(normalize))].sort((a, b) => a.localeCompare(b))};
  const temp = `${file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try { fs.writeFileSync(temp, `${JSON.stringify(body, null, 2)}\n`, {flag: "wx"}); fs.renameSync(temp, file); }
  catch (error) { try { fs.rmSync(temp, {force: true}); } catch {} throw error; }
  return body;
}

// The same changed-path set preship selects affected tests from (wave 1 of the ship pool, W640).
export function preshipChangedPaths(root, base = "HEAD", head = "HEAD") { return changedPathsForPreship(root, base, head); }

export function preshipFirstWave(root, poolTests, changedFiles = []) {
  const changed = new Set(changedFiles.map(normalize));
  const previousFailures = new Set(readPreshipLastFailures(root));
  const closureCache = new Map();
  return [...new Set(poolTests.map(normalize))].filter(test => {
    if (changed.has(test) || previousFailures.has(test)) return true;
    for (const file of changed) if (dependencyClosure(root, test, closureCache).has(file)) return true;
    return false;
  }).sort((a, b) => a.localeCompare(b));
}

const CACHE_FILE = "canonical_test_results.json";
const TEST_HARNESS_INPUTS = ["build/tools/lib/hardening_test_catalog.mjs", "build/tools/lib/contained_temp.mjs", "build/tools/lib/test_timeouts.mjs", "build/tools/lib/release_marker.mjs", "build/tools/affected_tests.mjs", "build/tools/verify_project_hardening.mjs", "build/config/affected_tests.json", "package.json", "package-lock.json", "production/EXECUTION_MAP.json"];
const identityMemo = new Map();
const sharedInputMemo = new Map();
const identityTableContexts = new Map();
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
// Only these values can change an offline hardening test.  The same allowlist is used by
// preship, engine:release, and adopt; launcher/session, worktree, and shell noise is never
// part of the identity.  PATH/PATHEXT remain execution-only so tool resolution is bound by
// the traced tool digest instead of machine-specific search paths.
export const TEST_ENVIRONMENT_ALLOWLIST = Object.freeze([
  "CI", "PRODUCTION_AGENT", "NODE_NO_WARNINGS", "TQP_QUIET", "NODE_OPTIONS",
  "FFMPEG_PATH", "FFPROBE_PATH",
  "TZ", "LANG", "LC_ALL",
]);
// Runs 24-27 (2026-10-09): per-run launcher values (bootstrap/ship mktemp snapshot paths, Claude process and trace ids)
// changed the environment hash on every bootstrap, so 0 of ~130 cacheable tests reused across runs. Records now carry
// per-key value digests (never values) so environmentDriftKeys() names any key that splits identities again.
const TRACED_ENV_EXCLUDED = /^(?:PATH|PATHEXT)$/i;
// One enumeration per call: scanning the whole (Windows proxy) environment once per allowlisted key cost ~67 s of CPU
// in one release-train run (2026-10-11 profile). First match wins, as before.
function upperEnvironment(source) {
  const upper = new Map();
  for (const [key, value] of Object.entries(source || {})) { const name = key.toUpperCase(); if (!upper.has(name)) upper.set(name, String(value)); }
  return upper;
}
// A binary inside a checkout's node_modules is identified by its package-relative path; any other path stays as given.
export function bundledBinaryIdentity(value) {
  const normalized = String(value).replaceAll("\\", "/");
  const index = normalized.toLowerCase().lastIndexOf("/node_modules/");
  return index >= 0 ? `<node_modules>${normalized.slice(index + "/node_modules".length)}` : String(value);
}
export function canonicalTestEnvironment(source = process.env) {
  const values = {}, upper = upperEnvironment(source);
  for (const key of TEST_ENVIRONMENT_ALLOWLIST) {
    let value = upper.get(key);
    if (key === "CI" && !value) value = "1";
    if (key === "PRODUCTION_AGENT" && !value) value = "agent";
    if (key === "NODE_NO_WARNINGS") value = "1";
    if (key === "TQP_QUIET") value = "1";
    if (key === "NODE_OPTIONS" && value) value = value.split(/\s+/).filter(token => token && token !== traceImportFlag()).join(" ");
    // stage_runner points these at the running checkout's bundled binaries, so the same binary had a different absolute path
    // in the release worktree and the engine root and their cache rows never matched (ship f 2026-10-22: 39 reruns).
    if ((key === "FFMPEG_PATH" || key === "FFPROBE_PATH") && value) value = bundledBinaryIdentity(value);
    if (value !== undefined && value !== "") values[key] = value;
  }
  return Object.fromEntries(Object.entries(values).sort(([a], [b]) => a.localeCompare(b)));
}
function environmentKeyDigests(env = tracedTestEnvironment()) { return Object.fromEntries(Object.entries(env).map(([key, value]) => [key, sha256(`${key}=${value}`).slice(0, 16)])); }
export function environmentDriftKeys(root) {
  const latest = [...readTestCache(root).records].reverse().find(row => row.cacheScope === "traced" && row.environmentKeyDigests && typeof row.environmentKeyDigests === "object");
  if (!latest) return [];
  const current = environmentKeyDigests(), keys = new Set([...Object.keys(current), ...Object.keys(latest.environmentKeyDigests)]);
  return [...keys].filter(key => current[key] !== latest.environmentKeyDigests[key]).sort();
}
export function tracedTestEnvironment() { return Object.fromEntries(Object.entries(canonicalTestEnvironment()).filter(([key]) => !TRACED_ENV_EXCLUDED.test(key))); }
// Identity normalization must never become a child environment. Keep executable
// lookup, OS settings and caller variables intact; apply only runner defaults.
// Test temp files live under one dedicated root (default %TEMP%	qp-tests) so a single antivirus folder exclusion covers
// every test's scratch repos and files: pooled preship tests ran 10-20x slower than alone (memo 19 s alone, 337 s pooled;
// 2026-10-23 isolation timings). Children inherit the root, so nested runners do not nest it again.
export function testTempRoot(source = process.env) {
  const root = source.TQP_TEST_TEMP_ROOT || path.join(os.tmpdir(), "tqp-tests");
  fs.mkdirSync(root, {recursive: true});
  return root;
}
export const testChildEnvironment = (source = process.env) => {
  const tempRoot = testTempRoot(source);
  return quietTestEnvironment({
    ...source, CI: source.CI || "1", PRODUCTION_AGENT: source.PRODUCTION_AGENT || "agent", NODE_NO_WARNINGS: "1",
    TQP_TEST_TEMP_ROOT: tempRoot, TEMP: tempRoot, TMP: tempRoot, TMPDIR: tempRoot,
  });
};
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
  const key = `${stat.mtimeMs}:${stat.ctimeMs}:${stat.ino}`;
  let cached = directoryMemo.get(file);
  if (!cached || cached.key !== key) {
    cached = {key, entries: fs.readdirSync(file, {withFileTypes: true})};
    directoryMemo.set(file, cached);
  }
  for (const entry of cached.entries) {
    const child = path.posix.join(normalize(relative), entry.name);
    if (entry.isDirectory()) addInputFiles(root, child, output);
    else if (entry.isFile()) output.add(child);
  }
}

const literalPath = /["'`]((?:build|engine|engine-tests|production|plan|research|scripts|metadata|assets|videos|fonts)\/[^"'`]+)["'`]/g;
function literalTargets(file) {
  const source = readTextCached(file), cached = literalMemo.get(file);
  if (cached?.source === source) return cached.targets;
  const targets = [...source.matchAll(literalPath)].map(match => normalize(match[1]));
  literalMemo.set(file, {source, targets});
  return targets;
}
function sourceFlags(file) {
  const source = readTextCached(file), cached = sourceFlagsMemo.get(file);
  if (cached?.source === source) return cached.flags;
  const flags = {
    broadScan: /(?:git\s+(?:status|diff|ls-files)|readdirSync\s*\(\s*(?:ROOT|repoRoot|process\.cwd\s*\(\)))/i.test(source),
    runtimeRead: /build[\\/]runtime|production[\\/]jobs|production[\\/]completed/i.test(source),
    childProcessUse: /(?:node:child_process|child_process|\bspawn(?:Sync)?\s*\(|\bexecFile(?:Sync)?\s*\()/i.test(source),
  };
  sourceFlagsMemo.set(file, {source, flags});
  return flags;
}
function mergeSourceFlags(visited, root, initial = {broadScan: false, runtimeRead: false, childProcessUse: false}) {
  const all = {...initial};
  for (const relative of visited) {
    try { const current = sourceFlags(path.join(root, relative)); for (const key of Object.keys(all)) all[key] ||= current[key]; } catch {}
  }
  return all;
}
function expandLiteralFiles(root, files, visited, pending) {
  while (pending.length) {
    const relative = pending.pop();
    if (visited.has(relative)) continue;
    visited.add(relative);
    const file = path.join(root, relative);
    if (!isFileCached(file)) continue;
    for (const target of literalTargets(file)) {
      if (VOLATILE_RUNTIME_INPUT.test(target) || !isFileCached(path.join(root, target))) continue;
      files.add(target);
      if (/\.(?:mjs|cjs|js)$/i.test(target)) for (const nested of dependencyClosure(root, target)) pending.push(nested);
    }
  }
}
function sharedInputs(root) {
  const key = path.resolve(root), cached = sharedInputMemo.get(key);
  if (cached) return cached;
  const files = new Set(TEST_HARNESS_INPUTS);
  for (const directory of ["build/config", "build/schemas", "build/contracts", "build/fixtures"]) addInputFiles(root, directory, files);
  const visited = new Set();
  expandLiteralFiles(root, files, visited, [...files].filter(file => /\.(?:mjs|cjs|js)$/i.test(file)));
  const hashes = new Map([...files].filter(relative => isFileCached(path.join(root, relative))).map(relative => [relative, fileHashCached(path.join(root, relative))]));
  const result = {files, visited, hashes, flags: mergeSourceFlags(visited, root)};
  sharedInputMemo.set(key, result);
  return result;
}

// Only a clean committed checkout can use a table without re-reading every input.
// The Git index binds the exact tracked bytes, including paths excluded from the
// engine-tree projection. Dirty fixture roots continue through the byte checks.
function trackedBlobIds(root) {
  const rows = new Map();
  for (const record of git(root, ["ls-files", "-s", "-z"]).split("\0")) {
    if (!record) continue;
    const match = /^(100644|100755) ([a-f0-9]{40,64}) \d+\t(.+)$/.exec(record);
    if (match) rows.set(normalize(match[3]), `${match[1]}:${match[2]}`);
  }
  return rows;
}
function identityTableContext(root, candidateTreeHash) {
  if (!/^[a-f0-9]{64}$/.test(String(candidateTreeHash || ""))) return null;
  const key = `${path.resolve(root)}\0${candidateTreeHash}`;
  if (identityTableContexts.has(key)) return identityTableContexts.get(key);
  let context = null;
  try {
    if (repositoryStatus(root) === "" && computeEngineTreeHash(root, "HEAD").hash === candidateTreeHash) {
      const codePaths = ["build/tools/affected_tests.mjs", "build/tools/lib/hardening_test_catalog.mjs", "build/tools/lib/canonical_test_cache_inputs.mjs", "build/config/affected_tests.json"];
      const codeDigest = sha256(stable(codePaths.map(relative => [relative, fileHashCached(path.join(root, relative))])));
      const runtimeDigest = sha256(stable({node: process.version, platform: process.platform, arch: process.arch, executable: process.execPath, environment: canonicalTestEnvironment()}));
      // Lives in the git common dir (never the working tree) so preship, release and adopt worktrees share one table.
      const tableDir = repositoryCacheDirectory(root, "canonical_test_identity_tables", {create: true}); if (!tableDir) throw new Error("no repository cache");
      const file = path.join(tableDir, `${candidateTreeHash}.${codeDigest}.${runtimeDigest}.json`);
      const blobs = trackedBlobIds(root), rows = new Map();
      const blobIdentity = paths => sha256(stable(paths.map(relative => [relative, blobs.get(relative) || null])));
      try {
        const wrapper = JSON.parse(fs.readFileSync(file, "utf8")), body = wrapper.body;
        if (wrapper.sha256 === sha256(JSON.stringify(body)) && body.schemaVersion === 1 && body.treeHash === candidateTreeHash && body.codeDigest === codeDigest && body.runtimeDigest === runtimeDigest && Array.isArray(body.paths) && body.paths.every(relative => blobs.has(relative)) && body.blobIdentity === blobIdentity(body.paths) && Array.isArray(body.rows)) {
          for (const [rowKey, identity] of body.rows) if (typeof rowKey === "string" && identity?.identitySha256 && Array.isArray(identity.fileHashes)) rows.set(rowKey, identity);
        }
      } catch {}
      // The table is shared by every worktree of one engine tree and validated against index blobs, but the release worktree
      // rewrites tracked files the tree hash excludes (build/audit/provider_qualification_release.json): ship 2026-10-19a mixed a
      // collect-gate row (committed bytes) with fresh working-copy hashes. Rows that read a working-tree-modified path are dropped.
      const modified = new Set(String(git(root, ["diff", "--name-only", "-z"])).split("\0").filter(Boolean).map(normalize));
      if (modified.size) for (const [rowKey, identity] of [...rows]) if (identity.fileHashes.some(input => modified.has(normalize(input.path)))) rows.delete(rowKey);
      context = {file, candidateTreeHash, codeDigest, runtimeDigest, blobs, rows, dirty: false, blobIdentity};
      process.once("exit", () => {
        if (!context.dirty) return;
        try { if (repositoryStatus(root) !== "") return; } catch { return; }
        const paths = [...new Set([...context.rows.values()].flatMap(row => row.fileHashes.map(input => input.path)))].sort();
        if (paths.some(relative => !context.blobs.has(relative))) return;
        const body = {schemaVersion: 1, treeHash: candidateTreeHash, codeDigest, runtimeDigest, paths, blobIdentity: context.blobIdentity(paths), rows: [...context.rows]};
        const temp = `${file}.${process.pid}.tmp`;
        try { repositoryCacheDirectory(root, "canonical_test_identity_tables", {create: true}); fs.writeFileSync(temp, JSON.stringify({sha256: sha256(JSON.stringify(body)), body})); fs.renameSync(temp, file); }
        catch { try { fs.rmSync(temp, {force: true}); } catch {} }
      });
    }
  } catch {}
  identityTableContexts.set(key, context);
  return context;
}

export function canonicalTestInputIdentity(root, test, {candidateTreeHash = null, forceCandidate = false} = {}) {
  const relativeTest = normalize(test), command = hardeningTestCommand(relativeTest, `<ROOT>/${relativeTest}`).slice(1);
  const memoKey = `${path.resolve(root)}\0${relativeTest}\0${stable(command)}\0${process.version}\0${process.platform}\0${process.arch}\0${candidateTreeHash || ""}\0${forceCandidate}\0${sha256(stable(canonicalTestEnvironment()))}`;
  const table = identityTableContext(root, candidateTreeHash), tableKey = `${relativeTest}\0${forceCandidate}`;
  if (table?.rows.has(tableKey)) return table.rows.get(tableKey);
  if (identityMemo.has(memoKey)) {
    const cached = identityMemo.get(memoKey);
    try { if (cached.fileHashes.every(input => fileHashCached(path.join(root, input.path)) === input.sha256)) return cached; } catch {}
    identityMemo.delete(memoKey); closureMemo.clear(); mappedMemo.clear(); trackedMemo.clear(); sharedInputMemo.clear();
  }
  const shared = sharedInputs(root);
  const files = new Set([...shared.files, ...dependencyClosure(root, relativeTest)]);
  let mappedPaths = null; try { mappedPaths = mappedInputPaths(root, relativeTest); } catch {}
  for (const mapped of mappedPaths || []) for (const relative of dependencyClosure(root, mapped)) files.add(relative);
  const visited = new Set(shared.visited);
  expandLiteralFiles(root, files, visited, [...files].filter(file => /\.(?:mjs|cjs|js)$/i.test(file) && !visited.has(file)));
  const fileHashes = [...files].filter(relative => isFileCached(path.join(root, relative)))
    .sort((a, b) => a.localeCompare(b)).map(relative => ({path: relative, sha256: shared.hashes.get(relative) || fileHashCached(path.join(root, relative))}));
  const live = isLiveTestName(relativeTest);
  const flags = mergeSourceFlags([...visited].filter(relative => !shared.visited.has(relative)), root, shared.flags);
  const {broadScan, runtimeRead, childProcessUse} = flags;
  const cacheScope = live ? "none" : (forceCandidate || mappedPaths === null || broadScan || runtimeRead || childProcessUse) ? "candidate" : "input-closure";
  const testEnv = quietTestEnvironment(canonicalTestEnvironment());
  const environmentSha256 = sha256(stable(testEnv));
  // Bind fresh-only policy inside the already validated runtime identity so
  // historical comparison readers cannot mistake this receipt for a cache hit.
  const runtime = {node: process.version, platform: process.platform, arch: process.arch, executable: process.execPath,
    ...(forceCandidate ? {cachePolicy: "fresh-execution-only-v1"} : {})};
  const inputClosureSha256 = sha256(stable(fileHashes));
  const identityBasis = {test: relativeTest, command, inputClosureSha256, environmentSha256, runtime, cacheScope,
    ...(cacheScope === "candidate" ? {candidateTreeHash} : {})};
  const identity = {test: relativeTest, command, fileHashes, inputClosureSha256, environmentSha256, runtime, cacheScope, ...(forceCandidate ? {reuseDisabled: true} : {}), identitySha256: sha256(stable(identityBasis))};
  identityMemo.set(memoKey, identity);
  if (table && identity.fileHashes.every(input => table.blobs.has(input.path))) { table.rows.set(tableKey, identity); table.dirty = true; }
  return identity;
}

const trackedMemo = new Map(), trackedFailureMemo = new Set(), mappedMemo = new Map(), affectedMapMemo = new Map();
function trackedFiles(root) {
  const absolute = path.resolve(root);
  if (trackedFailureMemo.has(absolute)) throw new Error("tracked test inputs are unavailable");
  if (!trackedMemo.has(absolute)) {
    try { trackedMemo.set(absolute, String(git(root, ["ls-files", "-z"])).split("\0").filter(Boolean).map(normalize)); }
    catch (error) { trackedFailureMemo.add(absolute); throw error; }
  }
  return trackedMemo.get(absolute);
}
// Throws when the map is unreadable or a glob cannot be expanded; callers then keep the candidate scope.
export function mappedInputPaths(root, test) {
  const memoKey = `${path.resolve(root)}\0${normalize(test)}`;
  if (mappedMemo.has(memoKey)) return mappedMemo.get(memoKey);
  const file = path.join(root, "build/config/affected_tests.json"), stat = fs.statSync(file), key = `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.ino}`;
  let cached = affectedMapMemo.get(file);
  if (!cached || cached.key !== key) { cached = {key, map: JSON.parse(fs.readFileSync(file, "utf8"))}; affectedMapMemo.set(file, cached); }
  const map = cached.map;
  if (map.schemaVersion !== 1 || !Array.isArray(map.mappings)) throw new Error("affected-test map is malformed");
  const output = new Set();
  for (const row of map.mappings) {
    if (!row?.tests?.map(normalize).includes(normalize(test))) continue;
    if (!/[*?\[\]{}]/.test(row.path)) { if (isFileCached(path.join(root, row.path))) output.add(normalize(row.path)); continue; }
    for (const relative of trackedFiles(root)) if (globPathMatches(row.path, relative)) output.add(relative);
  }
  const result = [...output].sort((a, b) => a.localeCompare(b));
  mappedMemo.set(memoKey, result);
  return result;
}
const isLiveTestName = test => { const base = path.posix.basename(normalize(test)); return /^test_live_.*\.mjs$/i.test(base) || /^test_.*integration_live.*\.mjs$/i.test(base); };

// W477: harness source files used to be inputs of every traced test, so any edit to the runner, catalog, ledger or
// affected-test map reran all ~600 tests (preship 50: 0 reused, 29 min). Only what reaches the child binds identity:
// the trace preload, the temp layout and installed dependencies as files, plus harnessContractSha256 below.
const TRACE_HARNESS_INPUTS = [TRACE_PRELOAD_RELATIVE, "build/tools/lib/contained_temp.mjs", "package-lock.json", "node_modules/.package-lock.json"];
// The child's execution contract: its timeout and the source of the two functions that build its environment beyond
// the allowlist. argv (command) and allowlisted values (environmentSha256) are already identity fields, so their
// builders are not hashed: refactoring them (e.g. the 2026-10-11 env-scan speedup) must not invalidate every test.
function harnessContractSha256(test) {
  let timeoutMs = null; try { timeoutMs = testTimeoutMs(test); } catch {}
  return sha256(stable({timeoutMs, builders: [quietTestEnvironment, testChildEnvironment].map(fn => String(fn))}));
}
function tracedInputDigest(root, inputPath) { return testInputDigest(root, inputPath, testChildEnvironment()); }
export function createCanonicalProofContext(root, verifiedDigests = null) {
  const resolvedRoot = path.resolve(root), digests = new Map(), verified = new Map(verifiedDigests || []);
  const recordsByTest = new Map();
  for (const row of readTestCache(root).records) {
    const rows = recordsByTest.get(row.test) || [];
    rows.push(row); recordsByTest.set(row.test, rows);
  }
  const metrics = {tests: 0, hashedFiles: 0};
  const statKey = inputPath => {
    try {
      const info = fs.statSync(path.join(resolvedRoot, inputPath));
      return `${inputPath}\0${info.size}:${info.mtimeMs}:${info.ctimeMs}:${info.ino}`;
    } catch (error) {
      if (error?.code !== "ENOENT" && error?.code !== "ENOTDIR") throw error;
      return `${inputPath}\0absent`;
    }
  };
  let snapshotKeys = null;
  return {root: resolvedRoot, recordsByTest, metrics, digest(inputPath, environment) {
    // A proof is shared across the suite, but a file may change while the proof
    // is being assembled. Reuse only a digest tied to its current stat identity.
    const ordinary = !inputPath.startsWith("@") && inputPath !== "node_modules/.package-lock.json";
    let key = inputPath;
    if (ordinary && snapshotKeys) { key = snapshotKeys.get(inputPath); if (key === undefined) snapshotKeys.set(inputPath, key = statKey(inputPath)); }
    else if (ordinary) key = statKey(inputPath);
    if (!digests.has(key)) {
      const digest = verified.has(inputPath) ? verified.get(inputPath) : testInputDigest(root, inputPath, environment, {onHash: () => { metrics.hashedFiles++; }});
      digests.set(key, digest);
      verified.delete(inputPath);
    }
    return digests.get(key);
  }, snapshot(fn) {
    // One verify pass stats each file once: re-statting per reference (a test's ~100 historical trace sets share most
    // inputs) was 23 of 37 s in the 2026-10-22 lookup profile (preship reuse verify 464 s). The pass stands only if every
    // file still has the stat identity its digest was taken under; otherwise it re-runs with a stat per reference.
    if (snapshotKeys) return fn();
    snapshotKeys = new Map();
    let result, keys;
    try { result = fn(); } finally { keys = snapshotKeys; snapshotKeys = null; }
    const changed = [...keys].filter(([inputPath, key]) => statKey(inputPath) !== key).map(([inputPath]) => inputPath);
    if (changed.length) { console.error(`PROOF_SNAPSHOT_RERUN changed=${changed.length} first=${changed[0]}`); return fn(); }
    return result;
  }};
}
export function tracedTestIdentity(root, test, inputPaths, {proof = null} = {}) {
  const relativeTest = normalize(test), command = hardeningTestCommand(relativeTest, `<ROOT>/${relativeTest}`).slice(1);
  // One child environment per identity: spreading the Windows process.env proxy per input path was ~90% of reuse-lookup
  // CPU (2026-10-11 profile). The digest only reads it for @git/@tool inputs.
  const childEnvironment = testChildEnvironment();
  const fileHashes = [...new Set(inputPaths)].sort((a, b) => a.localeCompare(b)).map(inputPath => ({path: inputPath, sha256: proof?.root === path.resolve(root) ? proof.digest(inputPath, childEnvironment) : testInputDigest(root, inputPath, childEnvironment)}));
  const environmentSha256 = sha256(stable(tracedTestEnvironment()));
  const runtime = {node: process.version, platform: process.platform, arch: process.arch, executable: process.execPath};
  const inputClosureSha256 = sha256(stable(fileHashes));
  const harnessContract = harnessContractSha256(relativeTest);
  const identitySha256 = sha256(stable({test: relativeTest, command, inputClosureSha256, environmentSha256, runtime, harnessContract, cacheScope: "traced"}));
  return {test: relativeTest, command, fileHashes, inputClosureSha256, environmentSha256, runtime, harnessContract, cacheScope: "traced", identitySha256};
}
function traceSetDirectory(root) { return path.join(path.dirname(canonicalTestCachePath(root)), "canonical_test_traces"); }
export function writeTraceSet(root, inputPaths) {
  const body = `${JSON.stringify({schemaVersion: 1, inputPaths: [...new Set(inputPaths)].sort((a, b) => a.localeCompare(b))})}\n`, digest = sha256(body);
  const directory = traceSetDirectory(root), file = path.join(directory, `${digest}.json`);
  const valid = () => { try { return sha256(fs.readFileSync(file)) === digest; } catch { return false; } };
  if (!valid()) {
    fs.mkdirSync(directory, {recursive: true});
    const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temp, body, {flag: "wx"});
    try { fs.renameSync(temp, file); } catch (error) { fs.rmSync(temp, {force: true}); if (!valid()) throw error; }
  }
  return digest;
}
export function writeTraceHashSidecar(root, traceSetSha256, inputHashes) {
  if (!/^[a-f0-9]{64}$/i.test(String(traceSetSha256 || "")) || !inputHashes || typeof inputHashes !== "object" || Array.isArray(inputHashes)) return null;
  const entries = Object.entries(inputHashes).sort(([left], [right]) => left.localeCompare(right));
  if (entries.some(([input, digest]) => typeof input !== "string" || !/^[a-f0-9]{64}$/i.test(String(digest || "")))) return null;
  const directory = traceSetDirectory(root), file = path.join(directory, `${traceSetSha256}.hashes.json`);
  if (fs.existsSync(file)) return file;
  fs.mkdirSync(directory, {recursive: true});
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  const body = `${JSON.stringify({schemaVersion: 1, inputHashes: Object.fromEntries(entries)})}\n`;
  try {
    fs.writeFileSync(temporary, body, {flag: "wx"});
    try { fs.linkSync(temporary, file); }
    catch (error) { if (error?.code !== "EEXIST") throw error; }
  } finally { fs.rmSync(temporary, {force: true}); }
  return file;
}
export function readTraceHashSidecar(root, traceSetSha256) {
  if (!/^[a-f0-9]{64}$/i.test(String(traceSetSha256 || ""))) return null;
  try {
    const value = JSON.parse(fs.readFileSync(path.join(traceSetDirectory(root), `${traceSetSha256}.hashes.json`), "utf8"));
    if (value?.schemaVersion !== 1 || !value.inputHashes || typeof value.inputHashes !== "object" || Array.isArray(value.inputHashes)) return null;
    for (const [input, digest] of Object.entries(value.inputHashes)) if (typeof input !== "string" || !/^[a-f0-9]{64}$/i.test(String(digest || ""))) return null;
    return value.inputHashes;
  } catch { return null; }
}
// A verified trace set is memoized under its file stat identity (re-reading and re-hashing them per lookup was 3 s of a
// 37 s profile); a rewritten file is read and verified again, so a tampered trace set is still refused.
const traceSetMemo = new Map();
export function readTraceSet(root, digest) {
  if (!/^[a-f0-9]{64}$/.test(String(digest || ""))) return null;
  const file = path.join(traceSetDirectory(root), `${digest}.json`);
  let statKey = null;
  try { const info = fs.statSync(file); statKey = `${info.size}:${info.mtimeMs}:${info.ctimeMs}:${info.ino}`; } catch { return null; }
  const memo = traceSetMemo.get(file);
  if (memo?.statKey === statKey) return [...memo.inputPaths];
  let value = null;
  try { const text = fs.readFileSync(file, "utf8"); const body = JSON.parse(text); if (sha256(text) === digest && body.schemaVersion === 1 && Array.isArray(body.inputPaths) && body.inputPaths.every(item => typeof item === "string")) value = body.inputPaths; } catch {}
  if (value) traceSetMemo.set(file, {statKey, inputPaths: Object.freeze([...value])}); else traceSetMemo.delete(file);
  return value;
}
export function tracedTestLaunch(root, baseEnv, testName = "test") {
  baseEnv = {...testChildEnvironment(), ...baseEnv};
  const runtime = createTestRuntime(root, testName);
  const traceDir = path.join(runtime.directory, ".trace");
  fs.mkdirSync(traceDir);
  const options = String(baseEnv.NODE_OPTIONS || "");
  const generated = [...JSON.parse(baseEnv.TQP_TEST_TRACE_GENERATED_DIRS || "[]"), runtime.directory];
  return {traceDir, setChildPid: pid => { if (Number.isInteger(pid)) fs.writeFileSync(path.join(path.dirname(runtime.directory), ".child-pid"), String(pid)); }, finish: () => runtime.finish(), env: {
    ...quietTestEnvironment(baseEnv, runtime), [TRACE_ROOT_ENV]: path.resolve(root), [TRACE_DIR_ENV]: traceDir,
    [TRACE_IGNORED_DIRS_ENV]: JSON.stringify(verifiedCacheIgnoreDirectories(root)),
    TQP_TEST_TEMP_ROOT: runtime.directory, TQP_TEST_TRACE_GENERATED_DIRS: JSON.stringify(generated), NODE_OPTIONS: options.includes(traceImportFlag()) ? options : `${options} ${traceImportFlag()}`.trim(),
  }};
}
export function finishTestLaunch(root, launch, trace) {
  const errors = [], repository = fs.realpathSync(root);
  for (const dir of [...new Set(trace?.generatedDirs || [])].sort((a, b) => b.length - a.length)) {
    const absolute = path.resolve(dir), relative = path.relative(repository, absolute);
    if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) continue;
    const inTestRoot = path.relative(launch.env.TQP_TEST_TEMP_ROOT, absolute);
    if (!inTestRoot || (inTestRoot !== ".." && !inTestRoot.startsWith(`..${path.sep}`) && !path.isAbsolute(inTestRoot))) continue;
    try { removeTempDirSafe(absolute, {allowedRoot: repository}); }
    catch (error) { errors.push(error.message); }
  }
  try { launch.finish(); }
  catch {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    try { launch.finish(); } catch (error) { errors.push(error.message); }
  }
  return errors.length ? errors.join("; ") : null;
}
export function terminateTestTree(child) {
  if (!child?.pid) return;
  if (process.platform === "win32") {
    const result = spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {windowsHide: true, shell: false});
    if (result.status === 0) return;
  }
  child.kill("SIGTERM");
}
export function collectTestTrace(root, test, {traceDir, pid, allowNodeTestLauncher = false}) {
  const observed = new Map();
  let traceBodies = 0;
  const reasons = new Set(), generatedDirs = new Set(), foreign = [], commands = new Set(), sets = {reads: new Set(), probes: new Set(), lists: new Set(), trees: new Set()}, tools = new Map(), pids = new Set(), ppids = new Set(), children = new Set(), completedChildren = new Set(), nodeTestRunners = new Set(), inertNodeChildren = new Set(), signaledChildren = new Set(), expectedWorkers = new Set(), completedWorkers = new Set(), observedWorkers = new Set();
  const rootKey = value => (process.platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value));
  const visited = new Set();
  function visit(directory) {
    const key = rootKey(directory);
    if (visited.has(key)) return;
    visited.add(key);
    try {
    materializeTraceJournals(directory);
    const nested = [];
    for (const name of fs.readdirSync(directory).filter(entry => /^\.generated-\d+\.json$/.test(entry))) {
      try { for (const item of JSON.parse(fs.readFileSync(path.join(directory, name), "utf8"))) generatedDirs.add(item); }
      catch { reasons.add("generated-dirs-unreadable"); }
    }
    for (const name of fs.readdirSync(directory).filter(entry => entry.endsWith(".json") && !entry.startsWith(".generated-"))) {
      let body;
      try { body = JSON.parse(fs.readFileSync(path.join(directory, name), "utf8")); } catch { reasons.add("trace-unreadable"); continue; }
      if (body?.schemaVersion !== 1 || typeof body.root !== "string") { reasons.add("trace-foreign"); continue; }
      if (rootKey(body.root) !== rootKey(root)) { foreign.push(body); continue; }
      traceBodies++;
      pids.add(body.pid); ppids.add(body.ppid);
      for (const child of body.nodeChildren || []) children.add(child);
      for (const child of body.completedNodeChildren || []) completedChildren.add(child);
      for (const child of body.nodeTestRunners || []) nodeTestRunners.add(child);
      for (const child of body.inertNodeChildren || []) inertNodeChildren.add(child);
      for (const child of body.signaledNodeChildren || []) signaledChildren.add(child);
      for (const threadId of body.workerThreads || []) expectedWorkers.add(`${body.pid}:${threadId}`);
      for (const threadId of body.completedWorkerThreads || []) completedWorkers.add(`${body.pid}:${threadId}`);
      if (Number.isInteger(body.threadId) && body.threadId > 0) observedWorkers.add(`${body.pid}:${body.threadId}`);
      for (const childDirectory of body.nestedTraceDirs || []) nested.push(childDirectory);
      for (const item of body.generatedDirs || []) generatedDirs.add(item);
      for (const field of Object.keys(sets)) for (const item of body[field] || []) sets[field].add(item);
      for (const tool of body.tools || []) tools.set(`${tool.via}:${tool.name}:${tool.resolved}`, tool);
      for (const reason of body.reasons || []) reasons.add(reason);
      for (const command of body.commands || []) commands.add(command);
      for (const [input, digest] of Object.entries(body.observed || {})) {
        if (observed.has(input) && observed.get(input) !== digest) { reasons.add("input-changed-during-test"); reasons.add(`input-changed-during-test:${input}`); }
        observed.set(input, digest);
      }
      if (body.outsideCount > 0) reasons.add("outside-read");
    }
    if (nested.length && !fs.readdirSync(directory).some(entry => entry.endsWith(".json"))) reasons.add("nested-trace-missing-parent");
    for (const entry of fs.readdirSync(directory, {withFileTypes: true})) if (entry.isDirectory() && !entry.isSymbolicLink()) nested.push(path.join(directory, entry.name));
    for (const childDirectory of nested) visit(childDirectory);
    } catch (error) {
      // Nested runtimes can remove their private trace directory after copying every body to a parent.
      // The child PID check below still refuses a missing body from that directory.
      if (directory === traceDir || error?.code !== "ENOENT") reasons.add("trace-missing");
    }
  }
  visit(traceDir);
  // Nested fixture harnesses sometimes trace their own freshly generated Git
  // root into the inherited directory. Those bytes were created by this test
  // and are not a durable input. A foreign trace outside a declared generated
  // directory, or one that observed external bytes, remains untraceable.
  for (const body of foreign) {
    const source = rootKey(body.root);
    const generated = [...generatedDirs].some(dir => source === rootKey(dir) || source.startsWith(`${rootKey(dir)}${path.sep}`));
    if (!generated || Number(body.outsideCount || 0) > 0 || (body.reasons || []).length > 0) reasons.add("trace-foreign");
    else {
      // A generated fixture repo contributes no durable *local* inputs. Its
      // external observations can include source files in the real engine,
      // and those must remain in the parent closure at their observed bytes.
      for (const [input, digest] of Object.entries(body.observed || {})) {
        if (!/^@(?:external|external-list|external-tree|tool|toolpath)\//.test(input)) continue;
        if (/^@external(?:-list|-tree)?\//.test(input)) {
          let absolute;
          try { absolute = JSON.parse(Buffer.from(input.slice(input.indexOf("/") + 1), "base64url").toString("utf8")); if (typeof absolute !== "string" || !path.isAbsolute(absolute)) throw Error("invalid external path"); }
          catch { reasons.add("trace-foreign"); continue; }
          if ([...generatedDirs].some(dir => rootKey(absolute) === rootKey(dir) || rootKey(absolute).startsWith(`${rootKey(dir)}${path.sep}`))) continue;
        }
        if (observed.has(input) && observed.get(input) !== digest) reasons.add("input-changed-during-test");
        observed.set(input, digest);
      }
      pids.add(body.pid);
      ppids.add(body.ppid);
      for (const child of body.nodeChildren || []) children.add(child);
      for (const child of body.completedNodeChildren || []) completedChildren.add(child);
      for (const child of body.signaledNodeChildren || []) signaledChildren.add(child);
    }
  }
  const nodeTestLauncher = allowNodeTestLauncher && path.posix.basename(normalize(test)).endsWith(".test.mjs") && ppids.has(pid);
  // `node --test file` may use an internal launcher with no preload body. The
  // harness owns its command and waits for exit; the traced test child proves
  // that the named file actually ran. Any missing test child still fails below.
  if (!Number.isInteger(pid) || (!pids.has(pid) && !nodeTestLauncher)) reasons.add("trace-missing-test-process");
  // A missing body is incomplete even if the child exited or was signaled:
  // exit alone cannot prove it never read an input. The W591 journal recovers
  // children that started the preload and died before its final flush.
  // With an explicit `node --test file`, Node may use an uninstrumented
  // launcher process. The entry file is already a recorded input. Accept that
  // launcher only if it completed and its test child has a full trace body.
  const transparentRunner = child => nodeTestRunners.has(child) && completedChildren.has(child) && ppids.has(child);
  // The only body-less generated child admitted here runs this literal
  // no-file interval expression and was explicitly terminated by its owner.
  const terminatedInertChild = child => inertNodeChildren.has(child) && signaledChildren.has(child);
  const missingChildren = [...children].filter(child => !pids.has(child) && !transparentRunner(child) && !terminatedInertChild(child)).sort((a, b) => a - b);
  if (missingChildren.length) reasons.add("trace-missing-child");
  for (const worker of expectedWorkers) if (!observedWorkers.has(worker)) reasons.add("trace-missing-worker");
  if (path.posix.basename(normalize(test)).endsWith(".test.mjs") && !ppids.has(pid)) reasons.add("trace-missing-test-runner-child");
  for (const [input, digest] of observed) {
    try { if (tracedInputDigest(root, input) !== digest) { reasons.add("input-changed-during-test"); reasons.add(`input-changed-during-test:${input}`); } }
    catch { reasons.add("input-unreadable"); reasons.add(`input-unreadable:${input}`); }
  }
  if (reasons.size) return {complete: false, reasons: [...reasons].sort(), generatedDirs: [...generatedDirs], traceBodies, missingChildren, commands: [...commands].sort()};
  let mapped;
  try { mapped = mappedInputPaths(root, test); } catch { return {complete: false, reasons: ["mapped-paths-unavailable"], generatedDirs: [...generatedDirs], traceBodies}; }
  const inputPaths = new Set([normalize(test), ...TRACE_HARNESS_INPUTS, ...mapped, ...sets.reads, ...observed.keys()]);
  for (const probe of sets.probes) if (!sets.reads.has(probe)) inputPaths.add(`@probe/${probe}`);
  for (const listed of sets.lists) inputPaths.add(`@list/${listed}`);
  for (const tree of sets.trees) inputPaths.add(`@tree/${tree}`);
  for (const tool of tools.values()) inputPaths.add(tool.via === "path" ? `@tool/${tool.name}` : `@toolpath/${tool.resolved.replaceAll("\\", "/").replace(/^\/+/, "")}`);
  const ordered = [...inputPaths].sort((a, b) => a.localeCompare(b));
  try {
    return {complete: true, reasons: [], generatedDirs: [...generatedDirs], traceBodies, inputPaths: ordered,
      inputHashes: Object.fromEntries(ordered.map(input => [input, observed.get(input) ?? tracedInputDigest(root, input)]))};
  } catch { return {complete: false, reasons: ["input-unreadable"], generatedDirs: [...generatedDirs], traceBodies}; }
}
export function summarizeTestCacheScopes(rows) {
  const count = {}, reused = {};
  for (const row of rows) { if (row?.cacheScope) count[row.cacheScope] = (count[row.cacheScope] || 0) + 1; if (row?.reused) reused[row.reused] = (reused[row.reused] || 0) + 1; }
  const scoped = Object.values(count).reduce((sum, value) => sum + value, 0), portable = (count.traced || 0) + (count["input-closure"] || 0);
  return `traced=${count.traced || 0} input-closure=${count["input-closure"] || 0} declared=${count.declared || 0} candidate=${count.candidate || 0} reused=${Object.entries(reused).map(([kind, value]) => `${kind}:${value}`).join(",") || 0} portableShare=${scoped ? Math.round(100 * portable / scoped) : 0}%`;
}
export function assertNoUndeclaredCandidateScopes(rows) {
  const candidates = rows.filter(row => row?.status === "passed" && row?.cacheScope === "candidate").map(row => normalize(row.test));
  if (candidates.length) throw new Error(`PRESHIP_CANDIDATE_SCOPE ${candidates.join(" ")}`);
}

// A suite is the exact ordered inventory of current test input identities, not
// the engine tree or the last suite's generic PASS. Check every member; a new,
// stale, failed or non-cacheable member prevents whole-suite reuse.
export function canonicalSuiteIdentity(root, tests, {candidateTreeHash, allowCrossTree = true} = {}) {
  if (!Array.isArray(tests) || !tests.length || new Set(tests).size !== tests.length) return null;
  const proof = createCanonicalProofContext(root);
  return proof.snapshot(() => {
    const members = [];
    for (const test of tests) {
      const record = getCanonicalTestCache(root, test, {candidateTreeHash, allowCrossTree, proof});
      if (!record) return null;
      members.push({test: normalize(test), identitySha256: record.identitySha256});
    }
    return {members, identitySha256: sha256(stable(members))};
  });
}

export function recordCanonicalSuiteReuse(root, unitId, tests, results, {candidateTreeHash} = {}) {
  const complete = tests.length > 0 && results.length === tests.length && results.every((row, index) => normalize(row.test) === normalize(tests[index]) && row.status === "passed");
  const identity = complete ? canonicalSuiteIdentity(root, tests, {candidateTreeHash}) : null;
  const outcome = !complete ? "miss" : identity && results.every(row => row.reused) ? "hit" : "ran";
  const components = reuseComponentDigests({inventory: tests.map(normalize), inputs: identity?.members || "unavailable"});
  appendReuseLedgerRow({ledgerPath: reuseLedgerPath(root), row: {step: "preship-suite-inputs", unitId,
    identitySha256: identity?.identitySha256 || sha256(stable(components)), outcome, componentDigests: components,
    missReason: outcome === "miss" ? "suite-incomplete-or-failed" : null}});
  return {outcome, executed: results.filter(row => !row.reused).length, reused: results.filter(row => row.reused).length, identitySha256: identity?.identitySha256 || null};
}

// The cache is consulted once per test; re-parsing it every time (58 MB with per-file hash lists) kept the
// release all-suite CPU-bound for an hour with no test running (2026-09-28). Parse once per file version and
// store records without per-file hash lists (inputClosureSha256 already binds them).
const testCacheMemo = new Map(), testCachePathMemo = new Map();
function canonicalTestCachePath(root) {
  const absoluteRoot = path.resolve(root);
  const localRoot = process.env.TQP_TEST_LOCAL_CANONICAL_CACHE_ROOT;
  if (localRoot && path.isAbsolute(localRoot) && path.resolve(localRoot) === absoluteRoot) return path.join(absoluteRoot, ".tmp", CACHE_FILE);
  // releaseMarkerPath resolves the shared Git common directory, with build/runtime as its non-Git fallback.
  if (!testCachePathMemo.has(absoluteRoot)) testCachePathMemo.set(absoluteRoot, path.join(path.dirname(releaseMarkerPath(absoluteRoot)), CACHE_FILE));
  return testCachePathMemo.get(absoluteRoot);
}
export function reuseLedgerPath(root) {
  const localRoot = process.env.TQP_TEST_LOCAL_REUSE_LEDGER_ROOT;
  if (localRoot && path.isAbsolute(localRoot) && path.resolve(localRoot) === path.resolve(root)) return path.join(root, ".tmp", "reuse_ledger.jsonl");
  return path.join(path.dirname(canonicalTestCachePath(root)), "reuse_ledger.jsonl");
}
function previousPassingTraceRows(root, tests) {
  const wanted = new Set(tests.map(normalize)), rows = new Map();
  for (const record of readTestCache(root).records) {
    if (wanted.has(record.test) && record.status === "passed" && record.cacheScope === "traced" && record.traceSetSha256) rows.set(record.test, record);
  }
  return rows;
}
function changedTraceInputPaths(previousHashes, currentHashes) {
  const inputs = new Set([...Object.keys(previousHashes), ...Object.keys(currentHashes)]);
  return [...inputs].filter(input => previousHashes[input] !== currentHashes[input]).sort((left, right) => left.localeCompare(right));
}
export function recordTestReuse(root, tests, results, candidateTreeHash, previousTraces = previousPassingTraceRows(root, tests), {proof: sharedProof = null} = {}) {
  const ledgerPath = reuseLedgerPath(root), old = readReuseLedger({ledgerPath});
  // Reuse the verify pass's proof context: a fresh one re-read the cache and re-hashed every input (git listings included)
  // for every reused test - 611 s in the 2026-10-22 ship i release step and ~10 min of the same preship.
  const proof = sharedProof?.root === path.resolve(root) ? sharedProof : createCanonicalProofContext(root);
  const byTest = new Map(results.map(row => [normalize(row.test), row]));
  const lastSelected = new Map();
  for (const value of old) if (value.step === "selected-test") lastSelected.set(value.unitId, value);
  // Identities first, in one stat snapshot (no test runs while reuse is recorded); logging and ledger rows after.
  const identities = proof.snapshot(() => tests.map(test => {
    const name = normalize(test), row = byTest.get(name);
    const cached = row?.reused ? getCanonicalTestCache(root, name, {candidateTreeHash, proof}) : null;
    return cached ? identityForRecord(root, cached, candidateTreeHash, proof)
      : row?.trace?.complete ? tracedTestIdentity(root, name, row.trace.inputPaths, {proof})
      : canonicalTestInputIdentity(root, name, {candidateTreeHash, forceCandidate: Boolean(row?.trace)});
  }));
  for (const [index, test] of tests.entries()) {
    const name = normalize(test), row = byTest.get(name), identity = identities[index];
    const components = reuseComponentDigests({
      sourceClosure: identity.inputClosureSha256,
      lockfile: identity.fileHashes.find(file => file.path === "package-lock.json")?.sha256 || "absent",
      candidateEngineTree: identity.cacheScope === "candidate" ? candidateTreeHash || "unavailable" : "not-an-input",
      command: identity.command,
      runtime: identity.runtime,
      allowedEnvironment: identity.environmentSha256,
      harness: identity.fileHashes.map(file => [file.path, file.sha256]),
    });
    const previous = lastSelected.get(name);
    const changed = previous ? compareReuseComponents(previous.componentDigests, components) : [];
    const outcome = row?.reused ? "hit" : row?.status === "passed" ? "ran" : "miss";
    if (outcome === "hit") console.log(`REUSED_TEST ${name}`);
    else {
      const reason = row?.trace?.complete === false ? `trace-incomplete:${(row.trace.reasons || []).join(",")}`
        : changed.length ? changed.join(",") : previous?.outcome === "ran" || previous?.outcome === "hit" ? "unchanged-identity-cache-miss" : "no-prior-pass";
      console.log(`RERUN_REASON ${name} ${reason}`);
      const previousTrace = previousTraces.get(name), previousHashes = previousTrace?.traceSetSha256 ? readTraceHashSidecar(root, previousTrace.traceSetSha256) : null;
      const currentHashes = row?.trace?.inputHashes;
      let changedInputs;
      if (!previousHashes) changedInputs = "unknown-no-prior-hashes";
      else if (!currentHashes || typeof currentHashes !== "object" || Array.isArray(currentHashes)) changedInputs = "unknown-no-current-hashes";
      else {
        const paths = changedTraceInputPaths(previousHashes, currentHashes);
        changedInputs = paths.length > 20 ? `${paths.slice(0, 20).join(",")},+${paths.length - 20} more` : paths.join(",") || "none";
      }
      console.log(`RERUN_CHANGED ${name} ${changedInputs}`);
    }
    const missReason = outcome === "miss" ? (/(?:timeout|timed?\s*out|ETIMEDOUT|truncat)/i.test(String(row?.error || "")) ? "truncated-output" : row?.error ? "failed" : changed[0] || "cache-unavailable") : null;
    if (changed.length) console.log(`REUSE_IDENTITY ${name} ${changed.join(",")}`);
    appendReuseLedgerRow({ledgerPath, row: {step: "selected-test", unitId: name, identitySha256: identity.identitySha256, outcome, missReason, componentDigests: components}});
  }
}
function compactCacheRecord(record) {
  if (!record || typeof record !== "object" || !("fileHashes" in record)) return record;
  const {fileHashes, ...compact} = record;
  return compact;
}
function cacheRecordKey(record) { return `${record.sourceEngineTreeHash || ""}:${record.identitySha256}`; }
export function retainCanonicalTestRecords(all, recentLimit = 5000) {
  const newestByIdentity = new Map();
  // A traced or static input identity can become current again after later
  // changes are reverted. Dropping all but the newest scope record made an
  // unchanged test execute after a busy ship evicted its older matching PASS.
  // Deduplicate repeated PASSes for the same identity, never distinct proven
  // input closures. Candidate records remain bounded to the recent window and
  // the newest receipt per test/tree because they cannot cross engine trees.
  for (const row of all) if (row.status === "passed") {
    const key = row.cacheScope === "traced" || row.cacheScope === "input-closure"
      ? `${row.test}\0${row.cacheScope}\0${row.identitySha256}`
      : `${row.test}\0${row.cacheScope}\0${row.sourceEngineTreeHash}`;
    newestByIdentity.set(key, cacheRecordKey(row));
  }
  const keep = new Set([...newestByIdentity.values()]);
  return all.filter((row, index) => index >= all.length - recentLimit || keep.has(cacheRecordKey(row)));
}
export function retryableTraceInputRace(trace) {
  return trace?.complete === false && Array.isArray(trace.reasons) && trace.reasons.length > 0 &&
    trace.reasons.every(reason => reason === "input-changed-during-test" || reason.startsWith("input-changed-during-test:"));
}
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
    // Keep a recent window plus the newest PASS for every test and cache scope.
    // A series of failed ships can otherwise evict the only reusable PASS for an unchanged test.
    const records = retainCanonicalTestRecords([...recordsByKey.values()]);
    fs.writeFileSync(temp, `${JSON.stringify({schemaVersion: 1, records})}\n`, {flag: "wx"});
    fs.renameSync(temp, file);
    try { const stat = fs.statSync(file); testCacheMemo.set(file, {key: cacheStatKey(stat), records}); } catch {}
    const traceDirectory = traceSetDirectory(root), referenced = new Set(records.map(row => row.traceSetSha256).filter(Boolean));
    try { for (const name of fs.readdirSync(traceDirectory)) {
      if (!/^[a-f0-9]{64}\.json$/.test(name) || referenced.has(name.slice(0, -5))) continue;
      const traceFile = path.join(traceDirectory, name), stat = fs.lstatSync(traceFile);
      if (stat.isFile() && Date.now() - stat.mtimeMs > 24 * 60 * 60 * 1000) fs.rmSync(traceFile, {force: true});
    } } catch (error) { if (error?.code !== "ENOENT") throw error; }
  } finally {
    try { fs.rmSync(temp, {force: true}); } finally { releaseLock(); }
  }
}
function identityForRecord(root, row, candidateTreeHash, proof = null) {
  if (row.cacheScope === "traced") { const inputPaths = readTraceSet(root, row.traceSetSha256); return inputPaths ? tracedTestIdentity(root, row.test, inputPaths, {proof}) : null; }
  return canonicalTestInputIdentity(root, row.test, {candidateTreeHash, forceCandidate: row.reuseDisabled === true});
}
const recordMatches = (root, row, candidateTreeHash, proof = null) => {
  try { return identityForRecord(root, row, candidateTreeHash, proof)?.identitySha256 === row.identitySha256; } catch { return false; }
};
function tracedCandidates(rows) {
  // Rows are already filtered to one test by callers. Keep every distinct
  // trace set so a long-lived test with more than three historical input
  // closures can still reuse the matching unchanged one.
  const seen = new Set(), output = [];
  for (const row of [...rows].reverse()) { if (row.cacheScope !== "traced" || seen.has(row.traceSetSha256)) continue; seen.add(row.traceSetSha256); output.push(row); }
  return output;
}
const FRESH_ONLY_SAME_CANDIDATE_MS = 24 * 60 * 60 * 1000;
export function getCanonicalTestCache(root, test, {candidateTreeHash = null, allowBaseline = false, allowCrossTree = true, proof = null} = {}) {
  if (!candidateTreeHash || isLiveTestName(test)) return null;
  const name = normalize(test);
  const candidates = proof?.root === path.resolve(root) ? (proof.recordsByTest?.get(name) || []) : readTestCache(root).records.filter(row => row.test === name);
  const passes = candidates.filter(row => row.status === "passed" && row.sourceIsolation === true);
  const rows = passes.filter(row => row.reuseDisabled !== true && (!row.traceFallback || row.traceFallback.every(reason => reason === "untraced")));
  for (const row of [...rows].reverse()) if (row.sourceEngineTreeHash === candidateTreeHash && recordMatches(root, row, candidateTreeHash, proof)) return {...row, reused: "same-candidate"};
  // Validate once (user rule 2026-10-09): an incomplete-trace PASS cannot travel to another tree, but for the exact
  // candidate tree and identity it ran against it is still a PASS. Re-executing it in every phase (preship affected,
  // preship hardening, release affected, release hardening: release-train ~10 min each, serial in release) was the
  // largest repeated cost of a ship (2026-10-11). Bounded to 24 h because some of these read state outside the tree.
  for (const row of [...passes].reverse()) {
    if (row.reuseDisabled !== true || row.sourceEngineTreeHash !== candidateTreeHash) continue;
    const age = Date.now() - Date.parse(String(row.recordedAt || ""));
    if (Number.isFinite(age) && age >= 0 && age <= FRESH_ONLY_SAME_CANDIDATE_MS && recordMatches(root, row, candidateTreeHash, proof)) return {...row, reused: "same-candidate-fresh"};
  }
  if (allowCrossTree) for (const row of tracedCandidates(rows)) if (recordMatches(root, row, candidateTreeHash, proof)) return {...row, reused: "traced-inputs"};
  // The static closure below (2-3 s per test: an 11-minute plan for 277 tests, 2026-10-11) can only match an
  // input-closure or trusted-baseline row; with none recorded for this test the answer is already null.
  if (!rows.some(row => (allowCrossTree && row.cacheScope === "input-closure") || (allowBaseline && row.trustedBaseline === true))) return null;
  const identity = canonicalTestInputIdentity(root, name, {candidateTreeHash});
  if (identity.cacheScope !== "input-closure") return null;
  if (allowCrossTree) { const row = [...rows].reverse().find(value => value.cacheScope === "input-closure" && value.identitySha256 === identity.identitySha256); if (row) return {...row, reused: "input-closure"}; }
  if (allowBaseline) {
    const baseline = rows.find(row => row.trustedBaseline === true && row.identitySha256 === identity.identitySha256 && row.inputClosureSha256 === identity.inputClosureSha256 && row.environmentSha256 === identity.environmentSha256);
    if (baseline) return {...baseline, reused: "input-closure"};
  }
  return null;
}
export function planCanonicalTestReuse(root, tests, {candidateTreeHash} = {}) {
  const proof = createCanonicalProofContext(root);
  const results = proof.snapshot(() => tests.map(test => {
    const hit = getCanonicalTestCache(root, test, {candidateTreeHash, proof});
    return {test, action: hit ? "reuse" : "execute", cacheScope: hit?.cacheScope || null};
  }));
  return {executions: results.filter(row => row.action === "execute").length, reused: results.filter(row => row.action === "reuse").length, results};
}
function canonicalTestRecord(root, test, {candidateTreeHash, sourceCommit = null, status, outputSha256, output = "", outputBytes = null, durationMs = null, startedAt = null, endedAt = null, sourceIsolation = false, trace = null} = {}) {
  if (status !== "passed" || sourceIsolation !== true || !candidateTreeHash || !/^[a-f0-9]{64}$/i.test(String(outputSha256 || ""))) return null;
  if (isLiveTestName(test)) return null;
  // Incomplete observations still need a fresh execution receipt for release
  // evidence, but cannot authorize another execution to be skipped.
  if (trace?.complete === true && Array.isArray(trace.inputPaths)) {
    const identity = tracedTestIdentity(root, test, trace.inputPaths);
    // Parallel hardening publishes at batch end. Another test may have changed
    // a runtime input after this test exited; never bind its PASS to those new
    // bytes simply because publication happens later.
    // The PASS still needs a fresh candidate-scope receipt (falls through below): returning null left preship 52 with
    // no evidence for a passing test and failed the whole ship after 50 min.
    const publicationDrift = trace.inputHashes && identity.fileHashes.filter(input => trace.inputHashes[input.path] !== input.sha256);
    if (publicationDrift?.length) {
      const reasons = ["input-changed-before-publication", ...publicationDrift.slice(0, 4).map(input => `input-changed-before-publication:${input.path}`)];
      console.log(`CACHE_TRACE_INCOMPLETE test=${normalize(test)} reasons=${reasons.join(",")}`);
      trace = {complete: false, reasons};
    } else {
      const traceSetSha256 = writeTraceSet(root, identity.fileHashes.map(row => row.path));
      writeTraceHashSidecar(root, traceSetSha256, trace.inputHashes);
      return {schemaVersion: 1, test: identity.test, identitySha256: identity.identitySha256, inputClosureSha256: identity.inputClosureSha256,
        environmentSha256: identity.environmentSha256, environmentKeys: Object.keys(tracedTestEnvironment()).sort(), command: identity.command, runtime: identity.runtime,
        traceSetSha256, environmentKeyDigests: environmentKeyDigests(), status, outputSha256, outputBytes: Number.isInteger(outputBytes) ? outputBytes : Buffer.byteLength(String(output || "")), outputTail: String(output || "").slice(-6000), durationMs, startedAt, endedAt, sourceIsolation: true,
        sourceEngineTreeHash: candidateTreeHash, sourceCommit, recordedAt: new Date().toISOString(), cacheScope: "traced", trustedBaseline: false};
    }
  }
  const identity = canonicalTestInputIdentity(root, test, {candidateTreeHash, forceCandidate: Boolean(trace && trace.complete !== true)});
  if (identity.cacheScope === "none") return null;
  const declaration = trace?.complete === false ? declaredUntraceableTest(test) : null;
  return {schemaVersion: 1, test: identity.test, identitySha256: identity.identitySha256,
    inputClosureSha256: identity.inputClosureSha256, environmentSha256: identity.environmentSha256, command: identity.command,
    environmentKeys: Object.keys(canonicalTestEnvironment()).sort(), traceFallback: trace ? trace.reasons || [] : ["untraced"], runtime: identity.runtime, fileHashes: identity.fileHashes, status, outputSha256, outputBytes: Number.isInteger(outputBytes) ? outputBytes : Buffer.byteLength(String(output || "")), outputTail: String(output || "").slice(-6000), durationMs, startedAt, endedAt, sourceIsolation: true,
    sourceEngineTreeHash: candidateTreeHash, sourceCommit, recordedAt: new Date().toISOString(), cacheScope: declaration ? "declared" : identity.cacheScope,
    ...(declaration ? {declaration} : {}), ...(identity.reuseDisabled ? {reuseDisabled: true} : {}), trustedBaseline: false};
}
export function recordCanonicalTestResults(root, results = []) {
  for (const row of results) if (row.trace && row.trace.complete !== true) console.log(`CACHE_TRACE_INCOMPLETE test=${normalize(row.test)} reasons=${(row.trace.reasons || []).join(",")}`);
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
  if (!plan || ![1, 2].includes(plan.schemaVersion) || !Array.isArray(plan.results) || !Array.isArray(plan.inputs) || !/^[a-f0-9]{64}$/i.test(String(plan.planSha256 || ""))) return 0;
  const {planSha256, ...planBody} = plan;
  if (sha256(stable(planBody)) !== planSha256) return 0;
  const seeded = [];
  const planInputs = validateCanonicalTestInputManifest(plan);
  for (const row of plan.results) {
    if (row.status !== "passed" || row.sourceIsolation !== true || !row.inputIdentity || !row.outputSha256 || !row.resultSha256 || row.execution !== "executed") continue;
    if (row.inputIdentity.reuseDisabled) continue;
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
    if (identity.cacheScope === "traced") {
      record.traceSetSha256 = writeTraceSet(root, identity.inputPaths);
      writeTraceHashSidecar(root, record.traceSetSha256, Object.fromEntries(fileHashes.map(input => [input.path, input.sha256])));
    }
    seeded.push(record);
  }
  if (seeded.length) writeTestCache(root, seeded);
  return seeded.length;
}
function canonicalCacheByTest(root) {
  const cacheByTest = new Map();
  for (const row of readTestCache(root).records) {
    const rows = cacheByTest.get(row.test) || [];
    rows.push(row);
    cacheByTest.set(row.test, rows);
  }
  return cacheByTest;
}
function currentEvidenceRow(root, test, cacheByTest, candidateTreeHash, proof) {
  const rows = (cacheByTest.get(normalize(test)) || []).filter(value => value.status === "passed" && value.sourceIsolation === true).reverse();
  let row = null, currentIdentity = null;
  const tryRows = candidates => { for (const candidate of candidates) { const current = identityForRecord(root, candidate, candidateTreeHash, proof); if (current?.identitySha256 === candidate.identitySha256) { row = candidate; currentIdentity = current; return true; } } return false; };
  tryRows(rows.filter(value => value.sourceEngineTreeHash === candidateTreeHash))
    || tryRows(rows.filter(value => value.trustedBaseline === true))
    // rows is newest-first here; tracedCandidates expects record order
    // (oldest-first) and reverses it itself.
    || tryRows([...tracedCandidates(rows.filter(value => value.trustedBaseline !== true).reverse()), ...rows.filter(value => value.cacheScope === "input-closure" && value.trustedBaseline !== true)]);
  return row ? {row, currentIdentity} : null;
}
// Tests whose recorded PASS no longer matches its current inputs (e.g. a directory-scanning test whose traced
// build/runtime listing changed while release stress ran, ship 77 2026-10-12). The release re-executes only these.
export function staleCanonicalTests(root, tests, {candidateTreeHash = null, proof = createCanonicalProofContext(root)} = {}) {
  const cacheByTest = canonicalCacheByTest(root);
  return proof.snapshot(() => tests.filter(test => !currentEvidenceRow(root, test, cacheByTest, candidateTreeHash, proof)));
}
export function canonicalTestEvidence(root, tests, {candidateTreeHash = null, proof = createCanonicalProofContext(root)} = {}) {
  const cacheByTest = canonicalCacheByTest(root);
  return proof.snapshot(() => {
  const results = [], inputFiles = new Map();
  for (const test of tests) {
    // Only the normalized name was used from a full static-closure identity here (2-3 s per test, ~600 tests per preship).
    const identity = {test: normalize(test)};
    const found = currentEvidenceRow(root, test, cacheByTest, candidateTreeHash, proof);
    if (!found) throw new Error(`canonical test evidence is missing a current isolated PASS for ${test}`);
    const {row, currentIdentity} = found;
    const sameTree = row.sourceEngineTreeHash === candidateTreeHash;
    const resultSha256 = sha256(stable({test: currentIdentity.test, identitySha256: currentIdentity.identitySha256, inputClosureSha256: currentIdentity.inputClosureSha256,
      outputSha256: row.outputSha256, sourceIsolation: row.sourceIsolation, sourceEngineTreeHash: row.sourceEngineTreeHash, sourceCommit: row.sourceCommit}));
    const reusedResult = sameTree ? null : row.baselineRelease || {kind: "isolated-record", engineTreeHash: row.sourceEngineTreeHash, sourceCommit: row.sourceCommit, recordedAt: row.recordedAt || null, resultSha256};
    for (const file of currentIdentity.fileHashes) {
      const prior = inputFiles.get(file.path);
      if (prior && prior.sha256 !== file.sha256) throw new Error(`canonical test input changed while building evidence: ${file.path}`);
      inputFiles.set(file.path, file);
    }
    const {fileHashes, ...compactIdentity} = currentIdentity;
    compactIdentity.inputPaths = fileHashes.map(file => file.path);
    results.push({test: identity.test, status: row.status, sourceIsolation: row.sourceIsolation, inputIdentity: compactIdentity, outputSha256: row.outputSha256,
      durationMs: row.durationMs || null, startedAt: row.startedAt || null, endedAt: row.endedAt || null,
      sourceEngineTreeHash: row.sourceEngineTreeHash, sourceCommit: row.sourceCommit,
      execution: sameTree ? "executed" : "reused", reusedResult, resultSha256});
  }
  return {results, ...canonicalTestInputManifest([...inputFiles.values()].sort((a, b) => a.path.localeCompare(b.path)))};
  });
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

// closureCache may be shared across calls on one unchanged tree: every call otherwise re-reads and re-parses every test's
// import closure (four real-repo selections took 152 s).
export function selectAffectedTests(root, changedFiles, {testFiles = walkTests(root), map = loadAffectedTestMap(root), closureCache = new Map()} = {}) {
  const changed = [...new Set(changedFiles.map(normalize))].sort((a, b) => a.localeCompare(b));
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
function runAffectedTestsPool(root, tests, {timeoutMs, status, continueOnFailure, concurrency, earlyTests = null}) {
  const before = status(root);
  const lease = acquireMachineTestBudget({requested: concurrency, root});
  const budgetSummary = {requested: lease.requested, granted: lease.granted, others: lease.others, memCap: lease.memCap};
  lastMachineTestBudget = budgetSummary;
  let child;
  try {
    child = spawnSync(process.execPath, [fileURLToPathSafe(import.meta.url), "--pool-json", String(lease.granted), ...(timeoutMs ? ["--timeout-ms", String(timeoutMs)] : []), "--", ...tests], {
      cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 256 * 1024 * 1024,
      env: {...testChildEnvironment(), TQP_EARLY_TESTS: JSON.stringify([...(earlyTests || [])])},
      stdio: ["ignore", "pipe", earlyTests ? "inherit" : "pipe"],
    });
  } finally { lease.release(); }
  let rows;
  try { rows = JSON.parse(String(child.stdout || "").trim().split(/\r?\n/).at(-1)); } catch { rows = null; }
  if (!Array.isArray(rows) || rows.length !== tests.length) throw new Error(`parallel affected-test pool failed: ${String(child.stderr || child.error?.message || child.status).slice(-600)}`);
  // Piped pool stderr is otherwise dropped; its PRESHIP_ telemetry (memory waits) belongs in the preship log.
  for (const line of String(child.stderr || "").split(/\r?\n/)) if (line.startsWith("PRESHIP_")) process.stderr.write(`${line}\n`);
  const after = status(root);
  if (after !== before) {
    // W541: no silent serial re-run of the whole pool (ship 102 lost ~35 min that way after one test wrote build/.tmp).
    // A test that writes into the source tree is a defect: name the new status lines and fail now.
    const prior = new Set(before.split("\n")), added = after.split("\n").filter(line => line && !prior.has(line));
    throw Object.assign(new Error(`POOL_SOURCE_MUTATION tests changed the worktree during the pool: ${added.slice(0, 20).join(" | ") || "(status lines removed)"}`), {code: "POOL_SOURCE_MUTATION"});
  }
  // A pool kill on timeout is load, not a verdict (2026-10-09: three passing tests were killed in preship under pool
  // load and cost a 45-minute bootstrap cycle). Re-run each timed-out test once, alone, with its full timeout.
  // Same for assertion failures (preship 51: a deadline assertion failed only under pool load and cost a 54-min cycle):
  // every pool failure reruns once alone. A solo pass is a valid pass, logged FLAKY_UNDER_LOAD for a test fix; a solo
  // failure stays a failure.
  for (let index = 0; index < rows.length; index += 1) {
    if (rows[index]?.status === "passed") continue;
    const timedOut = rows[index]?.exitCode === null;
    const [rerun] = runAffectedTests(root, [tests[index]], {timeoutMs, status, continueOnFailure: true, stdio: "pipe", concurrency: 1, cache: false, recordLedger: false});
    if (!rerun) continue;
    rows[index] = {...rerun, ...(timedOut ? {poolTimeoutRerun: true} : {poolFailureRerun: true})};
    if (earlyTests?.has(normalize(tests[index])) && rerun.status === "passed") console.log(`EARLY_PASS ${tests[index]} solo-rerun`);
    if (classifyPoolFailure(false, rerun.status === "passed") === "FLAKY_UNDER_LOAD" && !timedOut) console.error(`FLAKY_UNDER_LOAD ${tests[index]} failed in the pool and passed alone`);
  }
  lastMachineTestBudget = budgetSummary;
  // Report every failure from the pool at once: preship stopped at the first one, costing a full cycle per failure (2026-09-28).
  const failures = rows.filter(row => row.status !== "passed");
  if (failures.length && !continueOnFailure) throw new Error(failures.map(failed => `affected test failed: ${failed.test} (exit ${failed.exitCode ?? "unknown"}${failed.error ? `: ${failed.error}` : ""})`).join("\n"));
  return rows;
}
export function recordedTestDurations(root) {
  const durations = new Map();
  for (const row of readTestCache(root).records) {
    const durationMs = Number(row.durationMs);
    if (typeof row.test !== "string" || !Number.isFinite(durationMs) || durationMs < 0) continue;
    const previous = durations.get(normalize(row.test));
    const rowTime = String(row.recordedAt || row.endedAt || "");
    const previousTime = String(previous?.recordedAt || previous?.endedAt || "");
    if (!previous || rowTime >= previousTime) durations.set(normalize(row.test), {durationMs, recordedAt: rowTime});
  }
  return new Map([...durations].map(([test, value]) => [test, value.durationMs]));
}

export function poolPriorityTests(tests, durations) {
  const recorded = [];
  for (const test of tests) {
    const duration = Number(durations instanceof Map ? durations.get(normalize(test)) ?? durations.get(test) : durations?.[normalize(test)] ?? durations?.[test]);
    if (Number.isFinite(duration) && duration >= 0) recorded.push({test, duration});
  }
  const max = Math.max(0, ...recorded.map(row => row.duration));
  return new Set(recorded.filter(row => row.duration >= max * 0.5 && row.duration >= 120_000)
    .sort((left, right) => right.duration - left.duration)
    .slice(0, 2)
    .map(row => normalize(row.test)));
}

export function orderSerialLaneTests(root, tests, {durations = null, changedTests = null} = {}) {
  const recorded = durations || recordedTestDurations(root);
  return [...tests].sort((left, right) => {
    if (changedTests) {
      const leftChanged = changedTests.has(normalize(left)), rightChanged = changedTests.has(normalize(right));
      if (leftChanged !== rightChanged) return leftChanged ? -1 : 1;
    }
    const leftDuration = Number(recorded.get(normalize(left))), rightDuration = Number(recorded.get(normalize(right)));
    const leftKnown = Number.isFinite(leftDuration) && leftDuration >= 0, rightKnown = Number.isFinite(rightDuration) && rightDuration >= 0;
    if (leftKnown !== rightKnown) return leftKnown ? -1 : 1;
    if (!leftKnown) return normalize(left).localeCompare(normalize(right));
    return rightDuration - leftDuration || normalize(left).localeCompare(normalize(right));
  });
}

export function poolLanePlan(root, tests, concurrency, options = {}) {
  const lanes = new Map();
  for (let index = 0; index < tests.length; index += 1) {
    const resource = hardeningTestResource(tests[index]), queue = lanes.get(resource) || [];
    queue.push(index); lanes.set(resource, queue);
  }
  const resourceQueues = Object.fromEntries([...lanes.entries()].filter(([resource]) => resource !== "general").map(([resource, queue]) => [resource, queue.length]));
  const generalQueueLength = lanes.get("general")?.length || 0;
  const budget = poolWorkerBudget({cpuCount: os.cpus().length, requestedGeneral: concurrency, resourceQueues,
    ...(options.machineGranted === undefined || options.machineGranted === null ? {} : {machineGranted: options.machineGranted, generalQueueLength})});
  console.error(`PRESHIP_WORKER_BUDGET total=${budget.total} general=${budget.general}${Object.entries(budget.resources).map(([resource, workers]) => ` ${resource}=${workers}`).join("")}`);
  const orderIndexes = indexes => {
    const remaining = [...indexes];
    return orderSerialLaneTests(root, indexes.map(index => tests[index]), options).map(test => {
      const position = remaining.findIndex(index => tests[index] === test);
      return remaining.splice(position, 1)[0];
    });
  };
  const planned = [...lanes.entries()].map(([resource, queue]) => ({resource, queue: orderIndexes(queue),
    workers: resource === "general" ? budget.general : budget.resources[resource]}));
  const unassigned = planned.filter(lane => lane.queue.length && lane.workers === 0);
  if (unassigned.length) {
    const recipient = planned.find(lane => lane.workers > 0 && lane.resource !== "general")
      || planned.find(lane => lane.workers > 0);
    if (!recipient) throw new Error("machine worker budget could not assign any test worker");
    recipient.queue = orderIndexes([...recipient.queue, ...unassigned.flatMap(lane => lane.queue)]);
    for (const lane of unassigned) lane.queue = [];
  }
  return planned.filter(lane => lane.queue.length && lane.workers > 0);
}

// Memory-gated admission. On the 17 GB / 15 W laptop the pool plus the live pipeline drove the page file to 9.9 GB and
// pooled tests ran 10-20x slower than alone (2026-10-23). Once the pool is running, the next test starts only while enough
// physical memory is free (a test with nothing else running always starts).
export const POOL_MIN_FREE_MEMORY_BYTES = 2 * 1024 ** 3;
export async function runPoolLanes(lanes, runOne, {freemem = os.freemem, minFreeBytes = POOL_MIN_FREE_MEMORY_BYTES,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), onWait = null} = {}) {
  let running = 0;
  const admit = async () => {
    for (let waited = false; running > 0 && freemem() < minFreeBytes; waited = true) {
      if (!waited && onWait) onWait(freemem());
      await sleep(500);
    }
    running += 1;
  };
  const runLane = async ({queue, workers}) => {
    let next = 0;
    await Promise.all(Array.from({length: workers}, async () => {
      while (next < queue.length) {
        const index = queue[next++];
        await admit();
        try { await runOne(index); } finally { running -= 1; }
      }
    }));
  };
  await Promise.all(lanes.map(runLane));
}

function fileURLToPathSafe(url) { return decodeURIComponent(new URL(url).pathname.replace(/^\/([A-Za-z]:)/, "$1")); }
async function poolMain(args) {
  const {spawn} = await import("node:child_process");
  const concurrency = Math.max(1, Number(args[args.indexOf("--pool-json") + 1]) || 1);
  const timeoutArg = args.indexOf("--timeout-ms") >= 0 ? Number(args[args.indexOf("--timeout-ms") + 1]) : null;
  const tests = args.slice(args.indexOf("--") + 1), root = process.cwd(), rows = new Array(tests.length);
  const priority = process.env.TQP_POOL_PRIORITY === "0" ? new Set() : poolPriorityTests(tests, recordedTestDurations(root));
  process.stderr.write(`POOL_PRIORITY normal=${priority.size ? [...priority].join(",") : "none"}\n`);
  const earlyTests = new Set(JSON.parse(process.env.TQP_EARLY_TESTS || "[]"));
  const runOne = index => new Promise(resolve => {
    const test = tests[index], chunks = [], startedAt = new Date(), startedClock = Date.now();
    const command = hardeningTestCommand(test, path.join(root, test));
    const launch = tracedTestLaunch(root, testChildEnvironment(), test);
    let child;
    try { child = spawn(command[0], command.slice(1), {cwd: root, env: launch.env, windowsHide: true, shell: false}); }
    catch (error) { launch.finish(); throw error; }
    launch.setChildPid(child.pid);
    if (priority.size > 0 && !priority.has(normalize(test))) {
      try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
    }
    const timer = setTimeout(() => terminateTestTree(child), timeoutArg || testTimeoutMs(test));
    child.stdout.on("data", chunk => chunks.push(chunk)); child.stderr.on("data", chunk => chunks.push(chunk));
    let childError = null;
    child.on("error", error => { childError = error; });
    child.on("close", code => {
      clearTimeout(timer);
      const passed = code === 0 && !childError, output = Buffer.concat(chunks), endedAt = new Date();
      try {
        const trace = collectTestTrace(root, test, {traceDir: launch.traceDir, pid: child.pid,
          allowNodeTestLauncher: normalize(test).endsWith(".test.mjs")});
        const cleanupError = finishTestLaunch(root, launch, trace);
        rows[index] = {test, status: passed ? "passed" : "failed", exitCode: code,
          error: cleanupError || childError?.message || (code === null ? "timed out or killed" : null),
          outputSha256: sha256(output), outputBytes: output.length, output: output.toString("utf8").slice(-6000),
          durationMs: Date.now() - startedClock, startedAt: startedAt.toISOString(), endedAt: endedAt.toISOString(),
          trace};
        if (cleanupError) rows[index].status = "failed";
      } catch (error) { const cleanupError = finishTestLaunch(root, launch, null); rows[index] = {test, status: "failed", exitCode: code, error: cleanupError || `TEMP_CLEANUP_FAILED ${error.message}`}; }
      const cleanPassed = rows[index].status === "passed";
      if (earlyTests.has(normalize(test))) process.stderr.write(`EARLY_${cleanPassed ? "PASS" : "FAIL"} ${test}${cleanPassed ? "" : " pool-attempt"}\n`);
      resolve();
    });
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
  let memoryWaits = 0;
  await runPoolLanes(poolLanePlan(root, tests, concurrency, {changedTests: earlyTests, machineGranted: concurrency}), runOne, {onWait: () => { memoryWaits += 1; }});
  process.stderr.write(`PRESHIP_MEMORY_WAITS ${memoryWaits}
`);
  console.log(JSON.stringify(rows));
}

function currentTestCandidateTreeHash(root, status = repositoryStatus) {
  if (process.env.TEST_PLAN_CANDIDATE_TREE_HASH) return process.env.TEST_PLAN_CANDIDATE_TREE_HASH;
  return status(root) === "" ? computeEngineTreeHash(root, "HEAD").hash : computeCurrentEngineTreeHash(root).hash;
}
export function runAffectedTests(root, tests, {timeoutMs = null, run = spawnSync, status = repositoryStatus, continueOnFailure = false, stdio = "inherit", concurrency = null, cache = true, allowBaselineCache = false, recordLedger = true, earlyTests = null} = {}) {
  const priorPassingTraces = previousPassingTraceRows(root, tests);
  if (cache && run === spawnSync && tests.length) {
    let candidateTreeHash = process.env.TEST_PLAN_CANDIDATE_TREE_HASH || null;
    try { candidateTreeHash ||= currentTestCandidateTreeHash(root, status); } catch { candidateTreeHash = null; }
    if (candidateTreeHash) {
      const verifyStarted = performance.now();
      const proof = createCanonicalProofContext(root);
      const lookups = proof.snapshot(() => tests.map(test => { proof.metrics.tests++; return [test, getCanonicalTestCache(root, test, {candidateTreeHash, allowBaseline: allowBaselineCache, proof})]; }));
      const hits = new Map(), fresh = [];
      for (const [test, hit] of lookups) {
        if (hit) { hits.set(test, hit); if (earlyTests?.has(normalize(test))) console.log(`EARLY_PASS ${test}`); }
        else fresh.push(test);
      }
      console.log(`PRESHIP_REUSE_VERIFY seconds=${((performance.now() - verifyStarted) / 1000).toFixed(3)} tests=${proof.metrics.tests} hashedFiles=${proof.metrics.hashedFiles}`);
      const freshResults = fresh.length
        ? runAffectedTests(root, fresh, {timeoutMs, run, status, continueOnFailure: true, stdio: "pipe", concurrency, cache: false, recordLedger: false, earlyTests})
        : [];
      // Parallel tests can observe a shared runtime input while another test
      // is still producing it. A single isolated retry after the pool drains
      // establishes stable input bytes; a second race stays non-reusable.
      for (let index = 0; index < freshResults.length; index++) if (freshResults[index].status === "passed" && retryableTraceInputRace(freshResults[index].trace)) {
        const test = freshResults[index].test;
        console.log(`TRACE_INPUT_RACE_RERUN ${test}`);
        freshResults[index] = runAffectedTests(root, [test], {timeoutMs, run, status, continueOnFailure: true, stdio: "pipe", concurrency: 1, cache: false, recordLedger: false, earlyTests})[0];
      }
      const freshByTest = new Map(freshResults.map(row => [row.test, row]));
      const headResult = spawnSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
      const sourceCommit = headResult.status === 0 ? String(headResult.stdout || "").trim() : null;
      const cacheResults = [];
      for (const row of freshResults) {
        const outputSha256 = row.outputSha256 || sha256(row.output || "");
        if (row.status === "passed") cacheResults.push({test: row.test, candidateTreeHash, sourceCommit, status: row.status, outputSha256, output: row.output || "", outputBytes: row.outputBytes || null, durationMs: row.durationMs || null, startedAt: row.startedAt || null, endedAt: row.endedAt || null, sourceIsolation: true, trace: row.trace || null});
      }
      const recorded = recordCanonicalTestResults(root, cacheResults), scopeByTest = new Map(recorded.map(record => [record.test, record.cacheScope]));
      const results = tests.map(test => {
        const hit = hits.get(test);
        if (hit) return {test, status: "passed", exitCode: 0, error: null, output: "", outputSha256: hit.outputSha256, reused: hit.reused, cacheScope: hit.cacheScope, sourceIsolation: true};
        const row = freshByTest.get(test);
        return {...row, cacheScope: scopeByTest.get(normalize(test)) || null};
      });
      if (recordLedger) recordTestReuse(root, tests, results, candidateTreeHash, priorPassingTraces, {proof});
      const failed = results.find(row => row?.status !== "passed");
      if (failed && !continueOnFailure) throw new Error(`affected test failed: ${failed?.test || "unknown"} (exit ${failed?.exitCode ?? "unknown"}${failed?.error ? `: ${failed.error}` : ""})`);
      return results;
    }
  }
  const poolSize = Math.min(tests.length || 1, releaseAwareConcurrency(root, concurrency ?? defaultTestConcurrency(os.cpus().length)));
  if (run === spawnSync && tests.length > 1) {
    const rows = runAffectedTestsPool(root, tests, {timeoutMs, status, continueOnFailure: true, concurrency: poolSize, earlyTests});
    let candidateTreeHash = process.env.TEST_PLAN_CANDIDATE_TREE_HASH || null;
    try { candidateTreeHash ||= currentTestCandidateTreeHash(root, status); } catch { candidateTreeHash = null; }
    if (recordLedger && candidateTreeHash) recordTestReuse(root, tests, rows, candidateTreeHash, priorPassingTraces);
    const failed = rows.find(row => row.status !== "passed");
    if (failed && !continueOnFailure) throw new Error(`affected test failed: ${failed.test} (exit ${failed.exitCode ?? "unknown"}${failed.error ? `: ${failed.error}` : ""})`);
    return rows;
  }
  const results = [];
  const serialLease = run === spawnSync && tests.length
    ? acquireMachineTestBudget({requested: poolSize, root}) : null;
  if (serialLease) lastMachineTestBudget = {requested: serialLease.requested, granted: serialLease.granted,
    others: serialLease.others, memCap: serialLease.memCap};
  try {
  for (const test of tests) {
    const before = status(root);
    const startedAt = new Date(), startedClock = Date.now();
    const command = hardeningTestCommand(test, path.join(root, test));
    const launch = tracedTestLaunch(root, testChildEnvironment(), test);
    let result, trace;
    try {
      result = run(command[0], command.slice(1), {
        cwd: root, env: launch.env, stdio, windowsHide: true, shell: false,
        timeout: timeoutMs ?? testTimeoutMs(test),
      });
    } finally {
      try { trace = run === spawnSync ? collectTestTrace(root, test, {traceDir: launch.traceDir, pid: result?.pid,
        allowNodeTestLauncher: normalize(test).endsWith(".test.mjs")}) : null; }
      finally { var cleanupError = finishTestLaunch(root, launch, trace); }
    }
    const after = status(root);
    if (before !== after) throw new Error(`affected test mutated repository state: ${test}`);
    const passed = !result.error && result.status === 0 && !cleanupError;
    const stdout = Buffer.isBuffer(result.stdout) ? result.stdout.toString("utf8") : String(result.stdout || "");
    const stderr = Buffer.isBuffer(result.stderr) ? result.stderr.toString("utf8") : String(result.stderr || "");
    const combinedOutput = `${stdout}${stderr}`;
    const row = {
      test,
      status: passed ? "passed" : "failed",
      exitCode: Number.isInteger(result.status) ? result.status : null,
      error: cleanupError || result.error?.message || null,
      outputSha256: sha256(combinedOutput),
      outputBytes: Buffer.byteLength(combinedOutput),
      output: combinedOutput.slice(-6000),
      durationMs: Date.now() - startedClock,
      startedAt: startedAt.toISOString(),
      endedAt: new Date().toISOString(),
      ...(launch ? {trace} : {}),
    };
    if (!passed && !continueOnFailure) {
      let candidateTreeHash = process.env.TEST_PLAN_CANDIDATE_TREE_HASH || null;
      try { candidateTreeHash ||= currentTestCandidateTreeHash(root, status); } catch { candidateTreeHash = null; }
      if (recordLedger && candidateTreeHash) recordTestReuse(root, [test], [row], candidateTreeHash, priorPassingTraces);
      throw new Error(`affected test failed: ${test} (exit ${result.status ?? "unknown"}${result.error ? `: ${result.error.message}` : ""})\n${combinedOutput}`);
    }
    results.push(row);
    if (earlyTests?.has(normalize(test))) console.log(`EARLY_${passed ? "PASS" : "FAIL"} ${test}`);
  }
  let candidateTreeHash = process.env.TEST_PLAN_CANDIDATE_TREE_HASH || null;
  try { candidateTreeHash ||= currentTestCandidateTreeHash(root, status); } catch { candidateTreeHash = null; }
  if (recordLedger && candidateTreeHash) recordTestReuse(root, tests, results, candidateTreeHash, priorPassingTraces);
  return results;
  } finally { serialLease?.release(); }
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
  // TQP_QUIET is an identity key: plan with the value the real run sets below, or every lookup misses.
  if (args.includes("--cache-plan")) process.env.TQP_QUIET = "1";
  if (args.includes("--cache-plan")) {
    const candidateTreeHash = currentTestCandidateTreeHash(root);
    const cacheTests = args.includes("--all") ? planHardeningSuite(root, "all").map(name => name.includes("/") ? normalize(name) : `build/tools/${name}`) : tests;
    console.log(JSON.stringify({status: "reuse-planned", suite: args.includes("--all") ? "all-hardening" : "selected", ...planCanonicalTestReuse(root, cacheTests, {candidateTreeHash})}, null, 2));
    return;
  }
  if (args.includes("--dry-run")) {
    console.log(JSON.stringify({status: "planned", ...plan}, null, 2));
    return;
  }
  process.env.TQP_QUIET = "1";
  // Preship: tests whose own file changed in the range run first and report at once (EARLY lines), then the rest run as before.
  // 2026-10-12: four ships failed only after 15-20 min on new/changed tests; an early report lets the fix start while the rest runs.
  let results;
  if (args.includes("--preship")) {
    const changedSet = new Set(plan.changedFiles.map(normalize));
    plan.tests = orderSerialLaneTests(root, plan.tests, {changedTests: changedSet});
    results = runAffectedTests(root, plan.tests, {continueOnFailure: true, earlyTests: changedSet});
    const earlyFailures = results.filter(row => changedSet.has(normalize(row.test)) && row.status !== "passed");
    if (earlyFailures.length) console.log(`PRESHIP_EARLY_FAILURES ${earlyFailures.map(row => row.test).join(" ")}`);
  } else results = runAffectedTests(root, plan.tests, {continueOnFailure: true});
  if (args.includes("--preship")) {
    assertNoUndeclaredCandidateScopes(results);
    const candidateTreeHash = currentTestCandidateTreeHash(root);
    console.log(`PRESHIP_SUITE_INPUTS affected-tests ${JSON.stringify(recordCanonicalSuiteReuse(root, "affected-tests", plan.tests, results, {candidateTreeHash}))}`);
  }
  if (process.env.TQP_QUIET === "1") {
    for (const row of results) {
      if (process.env.TQP_TEST_TRACE_REPORT === "1") process.stdout.write(`TRACE_RESULT ${row.test} classification=${row.trace?.complete === true ? "TRACEABLE" : row.trace?.complete === false ? "UNTRACEABLE" : "REUSED"} bodies=${row.trace?.traceBodies ?? "n/a"} inputs=${row.trace?.inputPaths?.length ?? "n/a"} durationMs=${row.durationMs ?? "n/a"}${row.trace?.reasons?.length ? ` reasons=${row.trace.reasons.join(",")}` : ""}\n`);
      if (process.env.TQP_TEST_TRACE_REPORT === "1" && row.trace?.complete === false && row.trace.commands?.length) process.stdout.write(`TRACE_COMMANDS ${row.test} ${row.trace.commands.join(" | ")}\n`);
      if (row.status !== "passed" && row.output) process.stderr.write(`${row.output}\n`);
      process.stdout.write(`${row.status === "passed" ? "PASS" : "FAIL"} ${row.test} outputBytes=${row.outputBytes ?? Buffer.byteLength(row.output || "")}${row.status === "passed" ? "" : ` exit=${row.exitCode ?? "null"}${row.error ? ` error=${row.error}` : ""}`}\n`);
    }
    console.log(`AFFECTED_TESTS_SUMMARY passed=${results.filter(row => row.status === "passed").length} failed=${results.filter(row => row.status !== "passed").length}`);
    if (lastMachineTestBudget) console.log(`AFFECTED_TESTS_BUDGET requested=${lastMachineTestBudget.requested} granted=${lastMachineTestBudget.granted} others=${lastMachineTestBudget.others} memCap=${lastMachineTestBudget.memCap}`);
    console.log(`AFFECTED_TESTS_CACHE_SCOPES ${summarizeTestCacheScopes(results)}`);
    const drift = environmentDriftKeys(root); if (drift.length) console.log(`CACHE_ENV_DRIFT keys=${drift.join(",")}`);
    if (results.some(row => row.status !== "passed")) throw new Error("one or more affected tests failed");
  } else console.log(JSON.stringify({status: "passed", ...plan, results}, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href && process.argv.includes("--pool-json")) {
  poolMain(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
} else if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { main(); }
  catch (error) { console.error(`test:affected: ${error.message}`); process.exitCode = 1; }
}
