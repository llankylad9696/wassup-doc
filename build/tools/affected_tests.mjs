#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {spawnSync} from "node:child_process";
import os from "node:os";
import {defaultTestConcurrency, isSerialOnlyTest, testTimeoutMs} from "./lib/test_timeouts.mjs";
import {globPathMatches} from "./lib/engine_tree.mjs";


function git(root, args) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 32 * 1024 * 1024});
  if (result.error || result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.error?.message || String(result.stderr || result.stdout || result.status).trim()}`);
  return result.stdout;
}

function normalize(relative) { return String(relative).replaceAll("\\", "/").replace(/^\.\//, ""); }

export function affectedTestArguments(test) {
  const name = path.posix.basename(normalize(test));
  if (name === "test_execution_blueprint.mjs") return ["--temp-map-projection"];
  if (name === "test_treatment_fixture_render.mjs") return ["--pixel-only", "--fast"];
  return [];
}

export function repositoryStatus(root = process.cwd()) {
  return String(git(root, ["status", "--porcelain=v1", "--untracked-files=all"])).replaceAll("\r\n", "\n").trim();
}

function walkTests(root) {
  const found = [];
  const visit = relative => {
    const directory = path.join(root, relative);
    if (!fs.existsSync(directory)) return;
    for (const entry of fs.readdirSync(directory, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      const child = normalize(path.join(relative, entry.name));
      if (entry.isDirectory()) {
        if (["node_modules", ".git", ".worktrees", "runtime", "releases"].includes(entry.name)) continue;
        visit(child);
      } else if (/^test_.*\.mjs$/i.test(entry.name) && (
        child.startsWith("build/tools/")
        || child.startsWith("engine/tests/")
        || child.startsWith("engine-tests/")
      )) {
        found.push(child);
      }
    }
  };
  for (const base of ["build/tools", "engine/tests", "engine-tests"]) visit(base);
  return found.sort((a, b) => a.localeCompare(b));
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

function resolveImport(root, from, specifier) {
  const base = path.resolve(root, path.dirname(from), specifier);
  const candidates = [base, `${base}.mjs`, `${base}.js`, `${base}.json`, path.join(base, "index.mjs")];
  return candidates.map(candidate => path.relative(root, candidate)).find(relative => {
    const absolute = path.resolve(root, relative);
    return absolute.startsWith(`${path.resolve(root)}${path.sep}`) && fs.existsSync(absolute) && fs.statSync(absolute).isFile();
  }) || null;
}

function dependencyClosure(root, entry, cache = new Map()) {
  if (cache.has(entry)) return cache.get(entry);
  const visited = new Set();
  const pending = [entry];
  while (pending.length) {
    const current = normalize(pending.pop());
    if (visited.has(current)) continue;
    visited.add(current);
    const file = path.join(root, current);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
    const source = fs.readFileSync(file, "utf8");
    for (const specifier of localImports(source)) {
      const resolved = resolveImport(root, current, specifier);
      if (resolved && !visited.has(resolved)) pending.push(resolved);
    }
  }
  cache.set(entry, visited);
  return visited;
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

// Parallel pool for the real runner. The release ran its affected tests one at a time (64 tests, 6 minutes,
// 2026-09-26); the pool runs them at defaultTestConcurrency with serial-only tests afterwards. Repository
// mutation is checked for the whole batch; on a mutation the batch is re-run serially for exact attribution.
function runAffectedTestsPool(root, tests, {timeoutMs, status, continueOnFailure, concurrency}) {
  const before = status(root);
  const child = spawnSync(process.execPath, [fileURLToPathSafe(import.meta.url), "--pool-json", String(concurrency), ...(timeoutMs ? ["--timeout-ms", String(timeoutMs)] : []), "--", ...tests], {
    cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 256 * 1024 * 1024,
    env: {...process.env, CI: process.env.CI || "1", NODE_NO_WARNINGS: "1"},
  });
  let rows;
  try { rows = JSON.parse(String(child.stdout || "").trim().split(/\r?\n/).at(-1)); } catch { rows = null; }
  if (!Array.isArray(rows) || rows.length !== tests.length) throw new Error(`parallel affected-test pool failed: ${String(child.stderr || child.error?.message || child.status).slice(-600)}`);
  if (status(root) !== before) return runAffectedTests(root, tests, {timeoutMs, status, continueOnFailure, stdio: "pipe", concurrency: 1});
  const failed = rows.find(row => row.status !== "passed");
  if (failed && !continueOnFailure) throw new Error(`affected test failed: ${failed.test} (exit ${failed.exitCode ?? "unknown"}${failed.error ? `: ${failed.error}` : ""})`);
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
    const child = spawn(process.execPath, [path.join(root, test), ...affectedTestArguments(test)], {cwd: root, env: process.env, windowsHide: true, shell: false});
    const timer = setTimeout(() => child.kill(), timeoutArg || testTimeoutMs(test));
    child.stdout.on("data", chunk => chunks.push(chunk)); child.stderr.on("data", chunk => chunks.push(chunk));
    child.on("close", code => { clearTimeout(timer); rows[index] = {test, status: code === 0 ? "passed" : "failed", exitCode: code, error: code === null ? "timed out or killed" : null, output: Buffer.concat(chunks).toString("utf8").slice(-6000)}; resolve(); });
    child.on("error", error => { clearTimeout(timer); rows[index] = {test, status: "failed", exitCode: null, error: error.message, output: ""}; resolve(); });
  });
  const parallel = tests.map((test, index) => index).filter(index => !isSerialOnlyTest(tests[index])), serial = tests.map((test, index) => index).filter(index => isSerialOnlyTest(tests[index]));
  let next = 0;
  await Promise.all(Array.from({length: Math.min(concurrency, parallel.length)}, async () => { while (next < parallel.length) await runOne(parallel[next++]); }));
  for (const index of serial) await runOne(index);
  console.log(JSON.stringify(rows));
}

export function runAffectedTests(root, tests, {timeoutMs = null, run = spawnSync, status = repositoryStatus, continueOnFailure = false, stdio = "inherit", concurrency = null} = {}) {
  const poolSize = concurrency ?? defaultTestConcurrency(os.cpus().length);
  if (run === spawnSync && poolSize > 1 && tests.length > 1) return runAffectedTestsPool(root, tests, {timeoutMs, status, continueOnFailure, concurrency: poolSize});
  const results = [];
  for (const test of tests) {
    const before = status(root);
    const result = run(process.execPath, [path.join(root, test), ...affectedTestArguments(test)], {
      cwd: root,
      env: {...process.env, CI: process.env.CI || "1", NODE_NO_WARNINGS: "1"},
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
    const row = {
      test,
      status: passed ? "passed" : "failed",
      exitCode: Number.isInteger(result.status) ? result.status : null,
      error: result.error?.message || null,
      output: `${stdout}${stderr}`.slice(-6000),
    };
    if (!passed && !continueOnFailure) throw new Error(`affected test failed: ${test} (exit ${result.status ?? "unknown"}${result.error ? `: ${result.error.message}` : ""})`);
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
  let changed = explicit.length ? explicit : changedFilesFromGit(root, base);
  if (args.includes("--all")) changed = walkTests(root);
  const plan = selectAffectedTests(root, changed);
  if (args.includes("--dry-run")) {
    console.log(JSON.stringify({status: "planned", ...plan}, null, 2));
    return;
  }
  const results = runAffectedTests(root, plan.tests);
  console.log(JSON.stringify({status: "passed", ...plan, results}, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href && process.argv.includes("--pool-json")) {
  poolMain(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
} else if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { main(); }
  catch (error) { console.error(`test:affected: ${error.message}`); process.exitCode = 1; }
}
