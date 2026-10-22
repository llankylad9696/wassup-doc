#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {spawn, spawnSync} from "node:child_process";
import os from "node:os";
import crypto from "node:crypto";
import {performance} from "node:perf_hooks";
import {discoverHardeningTests, hardeningTestCommand, hardeningTestResource, HOTFIX_FRESH_TESTS, planHardeningSuite, planPreshipPool, preshipCriticalPath, resourceLaneWorkers, STRESS_ROUND_PARALLEL_SAFE} from "./lib/hardening_test_catalog.mjs";
import {testTimeoutMs, defaultTestConcurrency} from "./lib/test_timeouts.mjs";
import {testChildEnvironment, collectTestTrace, finishTestLaunch, terminateTestTree, orderSerialLaneTests, environmentDriftKeys, canonicalTestInputIdentity, getCanonicalTestCache, readTraceSet, tracedTestIdentity, recordCanonicalTestResults, recordCanonicalSuiteReuse, recordTestReuse, createCanonicalProofContext, runAffectedTests, selectPreshipTests, summarizeTestCacheScopes, tracedTestLaunch, preshipFirstWave, preshipChangedPaths, writePreshipLastFailures} from "./affected_tests.mjs";
import {computeEngineTreeHash} from "./lib/engine_tree.mjs";
import {releaseAwareConcurrency, releaseMarkerStatus} from "./lib/release_marker.mjs";
import {isReleaseCandidateStatusLine} from "./lib/preship_untracked_guard.mjs";

const ROOT = process.cwd();
const TOOLS = path.join(ROOT, "build", "tools");
const args = process.argv.slice(2);
const mode = args.includes("--stress") ? "stress" : args.includes("--critical") ? "critical" : "all";
const includeLive = args.includes("--include-live");
const fastPreship = args.includes("--fast");
if (fastPreship && !args.includes("--preship-pool")) throw new Error("--fast is available only with --preship-pool");
const computedTreeHash = computeEngineTreeHash(ROOT, "HEAD").hash;
const CANDIDATE_TREE_HASH = process.env.TEST_PLAN_CANDIDATE_TREE_HASH || computedTreeHash;
if (CANDIDATE_TREE_HASH !== computedTreeHash) throw new Error("canonical test cache candidate tree hash does not match HEAD");
const sourceCommitResult = spawnSync("git", ["rev-parse", "HEAD"], {cwd: ROOT, encoding: "utf8", windowsHide: true, shell: false});
if (sourceCommitResult.status !== 0) throw new Error("canonical test runner could not resolve its source commit");
const SOURCE_COMMIT = String(sourceCommitResult.stdout || "").trim();
const ALLOW_BASELINE_CACHE = process.env.TEST_PLAN_ALLOW_BASELINE_CACHE === "1";
const HOTFIX_MODE = process.env.TEST_PLAN_HOTFIX_MODE === "1";
const pendingCanonicalResults = [];
const TEST_CHILD_ENV = testChildEnvironment();
const roundsArg = args.indexOf("--rounds");
const rounds = roundsArg >= 0 ? Number(args[roundsArg + 1]) : 5;
if (!Number.isInteger(rounds) || rounds < 1 || rounds > 50) throw new Error("--rounds must be an integer from 1 to 50");
const stressPassFile = path.join(ROOT, "build/runtime/stress_test_passes.json");
const stressHash = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const stressName = name => name.includes("/") ? name.replaceAll("\\", "/") : `build/tools/${name}`;
const stressProofBody = record => ({test: record.test, rounds: record.rounds, scope: record.scope, identitySha256: record.identitySha256,
  traceSetSha256: record.traceSetSha256, outputSha256s: record.outputSha256s, sourceEngineTreeHash: record.sourceEngineTreeHash,
  sourceCommit: record.sourceCommit, recordedAt: record.recordedAt});
function readStressPasses() {
  try { const body = JSON.parse(fs.readFileSync(stressPassFile, "utf8")); return body?.schemaVersion === 1 && Array.isArray(body.records) ? body.records : []; }
  catch { return []; }
}
function reusableStressPass(name, records) {
  const test = stressName(name);
  for (const record of [...records].reverse()) {
    if (record?.test !== test || record.rounds !== rounds || record.proofSha256 !== stressHash(stressProofBody(record))) continue;
    if (!Array.isArray(record.outputSha256s) || record.outputSha256s.length !== rounds || record.outputSha256s.some(value => !/^[a-f0-9]{64}$/.test(value))) continue;
    if (record.scope === "candidate") {
      const age = Date.now() - Date.parse(String(record.recordedAt || ""));
      if (record.sourceEngineTreeHash !== CANDIDATE_TREE_HASH || !Number.isFinite(age) || age < 0 || age > 86_400_000) continue;
      try { if (canonicalTestInputIdentity(ROOT, test, {candidateTreeHash: CANDIDATE_TREE_HASH, forceCandidate: true}).identitySha256 === record.identitySha256) return record; }
      catch {}
      continue;
    }
    if (record.scope !== "traced") continue;
    const paths = readTraceSet(ROOT, record.traceSetSha256);
    if (!paths) continue;
    try { if (tracedTestIdentity(ROOT, test, paths).identitySha256 === record.identitySha256) return record; }
    catch {}
  }
  return null;
}
function recordStressPasses(results, names) {
  if (!names.length || results.some(row => row.status !== 0) || repositoryStatus() !== startRepositoryStatus) return;
  const records = readStressPasses(), previousCount = records.length;
  for (const name of names) {
    const rows = results.filter(row => row.name === name).sort((a, b) => a.round - b.round), test = stressName(name);
    if (rows.length !== rounds || rows.some((row, index) => row.round !== index + 1)) continue;
    // The supervisor fixture reads the entire live engine tree for a creative
    // route revision. Its untraced root Git query makes the whole candidate
    // tree an input; only that exact tree may reuse its multi-round PASS.
    if (path.posix.basename(test) === "test_p_supervisor.mjs" && rows.every(row => row.trace?.complete === false && row.trace.reasons?.length === 1 && row.trace.reasons[0] === "tool-cwd-in-root:git")) {
      let identity;
      try { identity = canonicalTestInputIdentity(ROOT, test, {candidateTreeHash: CANDIDATE_TREE_HASH, forceCandidate: true}); }
      catch { continue; }
      const body = {test, rounds, scope: "candidate", identitySha256: identity.identitySha256, traceSetSha256: null,
        outputSha256s: rows.map(row => row.outputSha256), sourceEngineTreeHash: CANDIDATE_TREE_HASH, sourceCommit: SOURCE_COMMIT, recordedAt: new Date().toISOString()};
      records.push({...body, proofSha256: stressHash(body)});
      continue;
    }
    if (rows.some(row => !row.trace?.complete || !Array.isArray(row.trace.inputPaths))) continue;
    const inputPaths = rows[0].trace.inputPaths;
    if (rows.some(row => JSON.stringify(row.trace.inputPaths) !== JSON.stringify(inputPaths))) continue;
    let identity;
    try { identity = tracedTestIdentity(ROOT, test, inputPaths); } catch { continue; }
    if (rows.some(row => identity.fileHashes.some(input => row.trace.inputHashes?.[input.path] !== input.sha256))) continue;
    // The trace set is content-addressed by the canonical cache writer below.
    const cache = getCanonicalTestCache(ROOT, test, {candidateTreeHash: CANDIDATE_TREE_HASH, proof: hardeningProof()});
    if (!cache || cache.cacheScope !== "traced" || cache.identitySha256 !== identity.identitySha256 || !cache.traceSetSha256) continue;
    const body = {test, rounds, scope: "traced", identitySha256: identity.identitySha256, traceSetSha256: cache.traceSetSha256,
      outputSha256s: rows.map(row => row.outputSha256), sourceEngineTreeHash: CANDIDATE_TREE_HASH, sourceCommit: SOURCE_COMMIT, recordedAt: new Date().toISOString()};
    records.push({...body, proofSha256: stressHash(body)});
  }
  if (records.length === previousCount) return;
  const temp = `${stressPassFile}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(stressPassFile), {recursive: true});
    fs.writeFileSync(temp, JSON.stringify({schemaVersion: 1, records: records.slice(-500)}));
    fs.renameSync(temp, stressPassFile);
  } catch (error) {
    try { fs.rmSync(temp, {force: true}); } catch {}
    console.error(`STRESS_PASS_CACHE_UNAVAILABLE ${error.code || "write-failed"}`);
  }
}

// Offline regressions are expected to complete in seconds; the historical slowest test is well
// below a minute. Bound every child so one leaked handle/deadlock cannot park the hardening run for
// the job's full 45-60 minute timeout. Explicit live/provider opt-in gets a wider but still finite
// ceiling because remote services may legitimately take longer.

const LIVE_TEST_PATTERNS = [
  /^test_live_.*\.mjs$/i,
  /^test_.*integration_live.*\.mjs$/i,
];

function timeoutFor(name) {
  return testTimeoutMs(name, {includeLive});
}

// build/config/affected_tests.json excludedTests (each with a written reason) is the single exclusion list for every suite; the
// hardening pool ignored it, so a test whose fixture data was swept still failed preship (ship 137, 2026-10-16).
function excludedTestSet() {
  try { return new Set((JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/affected_tests.json"), "utf8")).excludedTests || []).filter(row => typeof row?.reason === "string" && row.reason.trim().length >= 20).map(row => String(row.test).split("build/tools/").join(""))); }
  catch { return new Set(); /* no map: nothing excluded */ }
}
const isExcluded = (name, excluded = excludedTestSet()) => { const short = String(name).replaceAll("\\", "/").split("build/tools/").join(""); return excluded.has(short); };
function discoverAll() {
  const excluded = excludedTestSet();
  return discoverHardeningTests(ROOT).filter(name => !isExcluded(name, excluded));
}

function isLiveTest(name) {
  return LIVE_TEST_PATTERNS.some(pattern => pattern.test(name));
}

function assertPresent(names) {
  for (const name of names) {
    const file = name.includes("/") ? path.join(ROOT, name) : path.join(TOOLS, name);
    if (!fs.existsSync(file)) throw new Error(`hardening test is missing: ${name}`);
  }
}

function repositoryStatus() {
  const result = spawnSync("git", ["status", "--porcelain=v1", "--untracked-files=all"], {
    cwd: ROOT,
    encoding: "utf8",
    windowsHide: true,
    shell: false,
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.status !== 0) throw new Error(`git status failed while enforcing test isolation: ${result.stderr || result.error?.message || result.status}`);
  // trimEnd, not trim: a leading " M" porcelain code is significant (isReleaseCandidateStatusLine).
  return String(result.stdout || "").replaceAll("\r\n", "\n").trimEnd();
}

// Evidence must describe committed code only: refuse a dirty start. Each child is also compared
// against its own pre-run status, so any tracked/untracked mutation a test makes fails that test.
// build/gate_manifest.json is pin state (verified separately by gate integrity), not source: gated
// wrappers auto-re-pin AUTO-tier files into it right before a release-adoption replay. It alone may
// be dirty at start; every other path must be clean, and per-test mutation checks still cover it.
// The untracked release-candidate projection (ship_release.sh writes it before preship) is exempt through the same list
// the preship untracked guard uses; only as untracked ("??"), never as a modified tracked file.
// Recording compares against this raw start status, not the exempt-filtered one: the projection stays untracked all run.
const startRepositoryStatus = repositoryStatus();
const initialRepositoryStatus = startRepositoryStatus.split("\n").filter(line => line && line.slice(3).trim() !== "build/gate_manifest.json" && !isReleaseCandidateStatusLine(line)).join("\n");
if (initialRepositoryStatus) throw new Error(`hardening suite requires a clean repository before execution:\n${initialRepositoryStatus}`);

// Child output is indented so only this runner's own column-0 PASS/FAIL rows form the protected
// output ledger; a test that runs a nested hardening suite must not add rows (fresh vs reused).
function indentChildOutput(output) {
  return String(output).replace(/^(?=.)/gm, "  ").replace(/([^\n])$/, "$1\n");
}
function runOne(name, round = null) {
  const canonicalName = name.includes("/") ? name.replaceAll("\\", "/") : "build/tools/" + name;
  const file = name.includes("/") ? path.join(ROOT, name) : path.join(TOOLS, name);
  const cached = mode === "stress" ? null : getCanonicalTestCache(ROOT, canonicalName, {candidateTreeHash: CANDIDATE_TREE_HASH, proof: hardeningProof(), allowBaseline: ALLOW_BASELINE_CACHE && !(HOTFIX_MODE && HOTFIX_FRESH_TESTS.includes(canonicalName)), allowCrossTree: !(HOTFIX_MODE && HOTFIX_FRESH_TESTS.includes(canonicalName))});
  if (cached) {
    console.log(`REUSED ${name} sourceTree=${cached.sourceEngineTreeHash}`);
    console.log(`PASS ${name}`);
    const row = {name, test: canonicalName, round, seconds: 0, status: 0, timedOut: false, signal: null, error: null, mutation: null, reused: cached.reused, outputSha256: cached.outputSha256, cacheRecord: cached};
    recordTestReuse(ROOT, [canonicalName], [{...row, status: "passed"}], CANDIDATE_TREE_HASH, undefined, {proof: hardeningProof()});
    return row;
  }
  const beforeStatus = repositoryStatus();
  const startedAt = new Date().toISOString();
  const started = performance.now();
  const command = hardeningTestCommand(name, file);
  const launch = tracedTestLaunch(ROOT, TEST_CHILD_ENV, canonicalName);
  let result;
  try { result = spawnSync(command[0], command.slice(1), {
    cwd: ROOT,
    env: launch.env,
    stdio: "pipe",
    timeout: timeoutFor(name),
    killSignal: "SIGTERM",
  }); } catch (error) { launch.finish(); throw error; }
  const seconds = (performance.now() - started) / 1000;
  const endedAt = new Date().toISOString();
  let trace;
  try { trace = collectTestTrace(ROOT, canonicalName, {traceDir: launch.traceDir, pid: result.pid}); }
  finally { var cleanupError = finishTestLaunch(ROOT, launch, trace); }
  const label = round == null ? name : `${name}#${round}`;
  const afterStatus = repositoryStatus();
  const mutation = afterStatus !== beforeStatus ? afterStatus : null;
  const status = mutation || cleanupError ? 1 : Number.isInteger(result.status) ? result.status : 1;
  const output = `${Buffer.isBuffer(result.stdout) ? result.stdout.toString("utf8") : String(result.stdout || "")}${Buffer.isBuffer(result.stderr) ? result.stderr.toString("utf8") : String(result.stderr || "")}`;
  if (output) process.stdout.write(indentChildOutput(output));
  const outputSha256 = crypto.createHash("sha256").update(output).digest("hex");
  const timedOut = result.error?.code === "ETIMEDOUT";
  if (mutation) console.error(`SOURCE_MUTATION ${label}\n${mutation}`);
  if (cleanupError) console.error(cleanupError);
  console.log(`${status === 0 ? "PASS" : "FAIL"} ${label} ${seconds.toFixed(2)}s${timedOut ? ` timeout=${timeoutFor(name)}ms` : ""}`);
  if (status === 0 && !mutation) pendingCanonicalResults.push({test: canonicalName, candidateTreeHash: CANDIDATE_TREE_HASH, sourceCommit: SOURCE_COMMIT,
    status: "passed", outputSha256, output: output.slice(-6000), outputBytes: Buffer.byteLength(output), durationMs: seconds * 1000, startedAt, endedAt, sourceIsolation: true, trace});
  recordTestReuse(ROOT, [canonicalName], [{test: canonicalName, status: status === 0 ? "passed" : "failed", error: cleanupError || result.error?.message || (timedOut ? "timeout" : null), trace}], CANDIDATE_TREE_HASH, undefined, {proof: hardeningProof()});
  return {
    name,
    round,
    seconds,
    status,
    timedOut,
    signal: result.signal || null,
    error: cleanupError || (mutation ? `test mutated repository source: ${mutation}` : result.error?.message || null),
    mutation,
    outputSha256,
    output: output.slice(-6000),
    outputBytes: Buffer.byteLength(output),
    startedAt,
    endedAt,
    trace,
  };
}

// The "all" suite ran strictly serially (~10 of a ~13 min release, 2026-09-26). It now runs in a bounded
// pool with the SAME coverage: each child's output is captured and printed on completion, the source-
// mutation check runs over the whole batch, and any mutation re-runs the suite serially so the mutating
// test is still attributed exactly. Tests with shared heavy state stay serial. HARDENING_CONCURRENCY=1
// restores the fully serial run.
const RELEASE_ACTIVE = releaseMarkerStatus(ROOT).active;
const ALL_CONCURRENCY = releaseAwareConcurrency(ROOT, Math.max(1, Math.min(8, Number(process.env.HARDENING_CONCURRENCY || defaultTestConcurrency(os.cpus().length)))));
// One proof context for the whole suite: a fresh one per cache lookup/record re-read the result cache and re-hashed every
// input (git listings included) for each test (2026-10-22: ~10 min of a release's protected suites).
let suiteProof = null;
const hardeningProof = () => suiteProof ??= createCanonicalProofContext(ROOT);
if (RELEASE_ACTIVE) console.log("HARDENING_RELEASE_MARKER active concurrency=1");
function runOneAsync(name) {
  const canonicalName = name.includes("/") ? name.replaceAll("\\", "/") : "build/tools/" + name;
  const file = name.includes("/") ? path.join(ROOT, name) : path.join(TOOLS, name);
  const started = performance.now();
  return new Promise(resolve => {
    const cached = mode === "stress" ? null : getCanonicalTestCache(ROOT, canonicalName, {candidateTreeHash: CANDIDATE_TREE_HASH, proof: hardeningProof(), allowBaseline: ALLOW_BASELINE_CACHE && !(HOTFIX_MODE && HOTFIX_FRESH_TESTS.includes(canonicalName)), allowCrossTree: !(HOTFIX_MODE && HOTFIX_FRESH_TESTS.includes(canonicalName))});
    if (cached) {
      process.stdout.write(`REUSED ${name} sourceTree=${cached.sourceEngineTreeHash}\nPASS ${name}\n`);
      recordTestReuse(ROOT, [canonicalName], [{test: canonicalName, status: "passed", reused: cached.reused}], CANDIDATE_TREE_HASH, undefined, {proof: hardeningProof()});
      resolve({name, round: null, seconds: 0, status: 0, timedOut: false, signal: null, error: null, mutation: null, reused: cached.reused, outputSha256: cached.outputSha256, cacheRecord: cached});
      return;
    }
    const command = hardeningTestCommand(name, file);
    const launch = tracedTestLaunch(ROOT, TEST_CHILD_ENV, canonicalName);
    const startedAt = new Date().toISOString();
    let child;
    try { child = spawn(command[0], command.slice(1), {cwd: ROOT, env: launch.env, windowsHide: true, shell: false}); }
    catch (error) { launch.finish(); throw error; }
    launch.setChildPid(child.pid);
    let output = "", timedOut = false, childError = null;
    child.stdout.on("data", chunk => { output += chunk; });
    child.stderr.on("data", chunk => { output += chunk; });
    const timer = setTimeout(() => { timedOut = true; terminateTestTree(child); }, timeoutFor(name));
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      let trace;
      try { trace = collectTestTrace(ROOT, canonicalName, {traceDir: launch.traceDir, pid: child.pid}); }
      finally { var cleanupError = finishTestLaunch(ROOT, launch, trace); }
      const seconds = (performance.now() - started) / 1000, status = timedOut || childError || cleanupError ? 1 : Number.isInteger(code) ? code : 1;
      const endedAt = new Date().toISOString();
      process.stdout.write(indentChildOutput(output));
      if (cleanupError) console.error(cleanupError);
      console.log(`${status === 0 ? "PASS" : "FAIL"} ${name} ${seconds.toFixed(2)}s${timedOut ? ` timeout=${timeoutFor(name)}ms` : ""}`);
      const outputSha256 = crypto.createHash("sha256").update(output).digest("hex");
      recordTestReuse(ROOT, [canonicalName], [{test: canonicalName, status: status === 0 ? "passed" : "failed", error: cleanupError || childError?.message || (timedOut ? "timeout" : null), trace}], CANDIDATE_TREE_HASH, undefined, {proof: hardeningProof()});
      resolve({name, round: null, seconds, status, timedOut, signal: signal || null, error: cleanupError || childError?.message || (timedOut ? "timeout" : null), mutation: null, outputSha256, output: output.slice(-6000), outputBytes: Buffer.byteLength(output), startedAt, endedAt, trace});
    });
    child.on("error", error => { childError = error; });
  });
}
async function runAllParallel(names) {
  const beforeStatus = repositoryStatus(), lanes = new Map();
  for (const name of names) {
    const resource = hardeningTestResource(name), rows = lanes.get(resource) || [];
    rows.push(name); lanes.set(resource, rows);
  }
  const general = orderSerialLaneTests(ROOT, lanes.get("general") || []);
  console.log(`HARDENING_PARALLEL concurrency=${ALL_CONCURRENCY} general=${general.length} gitHeavy=${(lanes.get("git-heavy") || []).length} gpu=${(lanes.get("gpu") || []).length}`);
  const rows = [];
  const runLane = async (queue, workers) => {
    let next = 0;
    await Promise.all(Array.from({length: Math.min(workers, queue.length)}, async () => {
      while (next < queue.length) rows.push(await runOneAsync(queue[next++]));
    }));
  };
  const dedicated = [...lanes.entries()].filter(([resource]) => resource !== "general").map(([resource, queue]) => runLane(orderSerialLaneTests(ROOT, queue), resourceLaneWorkers(resource)));
  await Promise.all([runLane(general, ALL_CONCURRENCY), ...dedicated]);
  const batchStatus = repositoryStatus();
  if (batchStatus !== beforeStatus) {
    console.error(`HARDENING_PARALLEL source mutation detected; re-running serially to attribute the mutating test
${batchStatus}`);
    const serialRows = [];
    for (const name of names) { const row = runOne(name); serialRows.push(row); if (row.mutation) break; }
    // Fail closed even when the serial re-run cannot reproduce the mutation (the tree is already dirty).
    if (!serialRows.some(row => row.mutation)) serialRows.push({name: "parallel-batch", round: null, seconds: 0, status: 1, timedOut: false, signal: null, error: `parallel batch mutated repository source: ${batchStatus}`, mutation: batchStatus});
    return serialRows;
  }
  // A timeout under parallel load is load, not a verdict (2026-10-09: tests 4-5x slower than alone timed out while
  // lanes ran). Re-run each timed-out test once, alone, with its full timeout; only a second failure counts.
  // Assertion failures get the same single solo rerun (preship 51: a deadline assertion failed only under load); a
  // solo pass is logged FLAKY_UNDER_LOAD for a test fix, a solo failure still fails.
  for (let index = 0; index < rows.length; index += 1) {
    if (rows[index].status === 0 || rows[index].mutation || String(rows[index].error || "").startsWith("TEMP_CLEANUP_FAILED")) continue;
    const timedOut = rows[index].timedOut;
    console.log(`${timedOut ? "HARDENING_TIMEOUT_RERUN" : "HARDENING_FAILURE_RERUN"} ${rows[index].name}`);
    const rerun = runOne(rows[index].name);
    rows[index] = {...rerun, ...(timedOut ? {timeoutRerun: true} : {failureRerun: true})};
    if (rerun.status === 0 && !timedOut) console.log(`FLAKY_UNDER_LOAD ${rows[index].name} failed in parallel and passed alone`);
    if (rerun.mutation) return rows;
  }
  // A passing isolated rerun after pool load is still a valid result. Preserve its
  // full output hash and bounded tail so the next validation consumes it instead of
  // repeating the expensive test (W474 truncated-output fix).
  for (const row of rows) if (row.status === 0 && !row.reused && row.outputSha256) {
    const canonicalName = row.name.includes("/") ? row.name.replaceAll("\\", "/") : "build/tools/" + row.name;
    pendingCanonicalResults.push({test: canonicalName, candidateTreeHash: CANDIDATE_TREE_HASH, sourceCommit: SOURCE_COMMIT, status: "passed",
      outputSha256: row.outputSha256, output: row.output || "", outputBytes: row.outputBytes || null, durationMs: row.seconds * 1000, startedAt: row.startedAt, endedAt: row.endedAt, sourceIsolation: true, trace: row.trace || null});
  }
  return rows;
}

if (args.includes("--preship-pool")) {
  (() => {
  if (args.includes("--stress") || args.includes("--critical") || includeLive) throw new Error("preship pool accepts only offline suites");
  if (fastPreship && process.env.PRESHIP_MODE !== "fast") throw new Error("--fast preship pool requires PRESHIP_MODE=fast");
  const baseIndex = args.indexOf("--base"), base = baseIndex < 0 ? "HEAD" : args[baseIndex + 1];
  if (!base || base.startsWith("--")) throw new Error("preship pool requires a valid --base");
  const excludedTests = excludedTestSet(), keep = name => !isExcluded(name, excludedTests);
  const protectedSuiteMode = fastPreship ? "critical" : "all";
  const planned = planPreshipPool(selectPreshipTests(ROOT, {base, head: "HEAD"}), planHardeningSuite(ROOT, protectedSuiteMode));
  const suites = {affectedTests: planned.affectedTests.filter(keep), allTests: planned.allTests.filter(keep), poolTests: planned.poolTests.filter(keep)};
  assertPresent(suites.poolTests);
  process.env.TQP_QUIET = "1";
  const poolStarted = performance.now();
  const options = {continueOnFailure: true, stdio: "pipe", concurrency: ALL_CONCURRENCY};
  const wave1 = preshipFirstWave(ROOT, suites.poolTests, preshipChangedPaths(ROOT, base, "HEAD"));
  console.log(`PRESHIP_WAVE1 count=${wave1.length}`);
  const wave1Results = wave1.length ? runAffectedTests(ROOT, wave1, options) : [];
  const wave1Failures = wave1Results.filter(row => row.status !== "passed");
  if (wave1Failures.length) {
    for (const row of wave1Failures) {
      console.error(`FAIL ${row.test} exit=${row.exitCode ?? "null"}${row.error ? ` error=${row.error}` : ""}`);
      if (row.output) process.stderr.write(`${row.output}\n`);
    }
    const failedTests = wave1Failures.map(row => row.test);
    console.log(`PRESHIP_WAVE1_FAILED tests=${failedTests.join(",")}`);
    writePreshipLastFailures(ROOT, failedTests);
    process.exitCode = 1;
  }
  if (wave1Failures.length && process.env.PRESHIP_FAIL_FAST !== "0") return;
  const wave1Set = new Set(wave1);
  const wave2Tests = suites.poolTests.filter(test => !wave1Set.has(test));
  const wave2Results = wave2Tests.length ? runAffectedTests(ROOT, wave2Tests, options) : [];
  const resultMap = new Map([...wave1Results, ...wave2Results].map(row => [row.test, row]));
  const results = suites.poolTests.map(test => resultMap.get(test)).filter(Boolean);
  const poolSeconds = (performance.now() - poolStarted) / 1000;
  const byTest = new Map(results.map(row => [row.test, row]));
  const evidence = (unitId, names) => {
    const rows = names.map(test => { const row = byTest.get(test); if (!row) throw new Error(`preship pool omitted ${test}`); return row; });
    console.log(`PRESHIP_SUITE_INPUTS ${unitId} ${JSON.stringify(recordCanonicalSuiteReuse(ROOT, unitId, names, rows, {candidateTreeHash: CANDIDATE_TREE_HASH}))}`);
    return rows;
  };
  const failures = results.filter(row => row.status !== "passed");
  for (const row of failures) {
    console.error(`FAIL ${row.test} exit=${row.exitCode ?? "null"}${row.error ? ` error=${row.error}` : ""}`);
    if (row.output) process.stderr.write(`${row.output}\n`);
  }
  const affectedRows = evidence("affected-tests", suites.affectedTests);
  const allRows = evidence(fastPreship ? "critical-tests" : "full-hardening", suites.allTests);
  for (const row of results.filter(row => row.status === "passed")) console.log(`${row.reused ? "REUSED " : ""}PASS ${row.test} outputBytes=${row.outputBytes ?? 0}`);
  const countFresh = rows => rows.filter(row => !row.reused).length;
  console.log(`AFFECTED_TESTS_SUMMARY passed=${affectedRows.filter(row => row.status === "passed").length} failed=${affectedRows.filter(row => row.status !== "passed").length}`);
  console.log(`HARDENING_SUMMARY mode=${fastPreship ? "fast-critical" : "all"} executions=${countFresh(allRows)} reused=${allRows.length - countFresh(allRows)} total=${allRows.length} passed=${allRows.filter(row => row.status === "passed").length} failed=${allRows.filter(row => row.status !== "passed").length}`);
  for (const row of [...results].sort((left, right) => (Number(right.durationMs) || 0) - (Number(left.durationMs) || 0) || Number(Boolean(left.reused)) - Number(Boolean(right.reused)) || left.test.localeCompare(right.test)).slice(0, 25)) {
    console.log(`PRESHIP_SLOWEST ${(Number(row.durationMs) / 1000).toFixed(2)} ${row.test} ${row.reused ? "reused" : "fresh"}`);
  }
  const critical = preshipCriticalPath(results, resource => resource === "general" ? ALL_CONCURRENCY : resourceLaneWorkers(resource));
  console.log(`PRESHIP_CRITICAL_PATH seconds=${critical.seconds} wallSeconds=${critical.wallSeconds || 0} utilisation=${critical.utilisation}% executions=${critical.executions} chain=${critical.chain.join(",") || "none"} poolSeconds=${poolSeconds.toFixed(2)}`);
  writePreshipLastFailures(ROOT, failures.map(row => row.test));
  if (failures.length) { console.error(`FAILED_TESTS=${failures.map(row => row.test).join(",")}`); process.exitCode = 1; }
  })();
} else {
let plan;
let skippedLive = [];
if (mode === "all") {
  const discovered = discoverAll();
  skippedLive = includeLive ? [] : discovered.filter(isLiveTest);
  plan = includeLive ? discovered : discovered.filter(name => !isLiveTest(name));
  if (!plan.length) throw new Error("no offline build/tools/test_*.mjs entrypoints were discovered");
  if (skippedLive.length) console.log(`HARDENING_SKIPPED_LIVE count=${skippedLive.length} tests=${skippedLive.join(",")}`);
} else if (mode === "critical") {
  plan = planHardeningSuite(ROOT, "critical");
} else {
  plan = planHardeningSuite(ROOT, "stress");
}
assertPresent(plan);

const results = [];
let freshStressNames = [];
if (mode === "stress") {
  const proofs = readStressPasses(), reused = new Map(plan.map(name => [name, reusableStressPass(name, proofs)]).filter(([, proof]) => proof));
  freshStressNames = plan.filter(name => !reused.has(name));
  const safe = freshStressNames.filter(name => STRESS_ROUND_PARALLEL_SAFE.includes(path.posix.basename(name)));
  const serial = freshStressNames.filter(name => !safe.includes(name));
  const safeRounds = safe.length ? Promise.all(Array.from({length: rounds}, async (_, index) =>
    (await runAllParallel(safe)).map(row => ({...row, round: index + 1})))) : Promise.resolve([]);
  for (let round = 1; round <= rounds; round++) {
    console.log(`STRESS_ROUND=${round}/${rounds}`);
    for (const [name, proof] of reused) {
      console.log(`REUSED_STRESS ${name} sourceTree=${proof.sourceEngineTreeHash}`);
      console.log(`PASS ${name}`);
      results.push({name, round, seconds: 0, status: 0, reused: "stress-inputs", outputSha256: proof.outputSha256s[round - 1]});
    }
    if (serial.length) results.push(...(await runAllParallel(serial)).map(row => ({...row, round})));
    if (results.at(-1)?.mutation) break;
  }
  results.push(...(await safeRounds).flat());
} else if (mode === "all" && ALL_CONCURRENCY > 1) {
  results.push(...await runAllParallel(plan));
} else {
  for (const name of plan) {
    const row = runOne(name);
    results.push(row);
    if (row.mutation) break;
  }
}

const failures = results.filter(row => row.status !== 0);
const sorted = [...results].sort((a, b) => b.seconds - a.seconds);
const totalSeconds = results.reduce((sum, row) => sum + row.seconds, 0);
console.log("\nHARDENING_TIMINGS_SLOWEST_FIRST");
for (const row of sorted.slice(0, Math.min(15, sorted.length))) {
  console.log(`${row.seconds.toFixed(2)}s ${row.name}${row.round == null ? "" : `#${row.round}`}`);
}
console.log(`HARDENING_SUMMARY mode=${mode} executions=${results.filter(row => !row.reused).length} reused=${results.filter(row => row.reused).length} total=${results.length} passed=${results.length - failures.length} failed=${failures.length} timedOut=${results.filter(row => row.timedOut).length} skippedLive=${skippedLive.length} totalSeconds=${totalSeconds.toFixed(2)}`);
{ const drift = environmentDriftKeys(ROOT); if (drift.length) console.log(`CACHE_ENV_DRIFT keys=${drift.join(",")}`); }
const recordedRows = repositoryStatus() === startRepositoryStatus ? recordCanonicalTestResults(ROOT, pendingCanonicalResults) : [];
if (mode === "stress" && failures.length === 0) recordStressPasses(results, freshStressNames);
{ const scope = new Map(recordedRows.map(row => [row.test, row.cacheScope])); console.log(`HARDENING_CACHE_SCOPES ${summarizeTestCacheScopes(results.map(row => { const name = row.name.includes("/") ? row.name.replaceAll("\\", "/") : "build/tools/" + row.name; return {cacheScope: row.cacheRecord?.cacheScope || scope.get(name) || null, reused: row.reused || null}; }))}`); }
if (mode !== "stress") {
  const names = plan.map(name => name.includes("/") ? name.replaceAll("\\", "/") : "build/tools/" + name);
  const byName = new Map(results.map(row => [row.name, row]));
  const rows = plan.map((name, index) => { const row = byName.get(name); return {test: names[index], status: row?.status === 0 ? "passed" : "failed", reused: row?.reused}; });
  console.log(`PRESHIP_SUITE_INPUTS ${mode === "all" ? "full-hardening" : mode} ${JSON.stringify(recordCanonicalSuiteReuse(ROOT, mode === "all" ? "full-hardening" : mode, names, rows, {candidateTreeHash: CANDIDATE_TREE_HASH}))}`);
}
if (failures.length) {
  console.error(`FAILED_TESTS=${failures.map(row => `${row.name}${row.round == null ? "" : `#${row.round}`}${row.timedOut ? ":TIMEOUT" : ""}${row.mutation ? ":SOURCE_MUTATION" : ""}`).join(",")}`);
  process.exit(1);
}
}
