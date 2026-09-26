#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {spawn, spawnSync} from "node:child_process";
import os from "node:os";
import {performance} from "node:perf_hooks";
import {discoverHardeningTests} from "./lib/hardening_test_catalog.mjs";

const ROOT = process.cwd();
const TOOLS = path.join(ROOT, "build", "tools");
const args = process.argv.slice(2);
const mode = args.includes("--stress") ? "stress" : args.includes("--critical") ? "critical" : "all";
const includeLive = args.includes("--include-live");
const roundsArg = args.indexOf("--rounds");
const rounds = roundsArg >= 0 ? Number(args[roundsArg + 1]) : 5;
if (!Number.isInteger(rounds) || rounds < 1 || rounds > 50) throw new Error("--rounds must be an integer from 1 to 50");

// Offline regressions are expected to complete in seconds; the historical slowest test is well
// below a minute. Bound every child so one leaked handle/deadlock cannot park the hardening run for
// the job's full 45-60 minute timeout. Explicit live/provider opt-in gets a wider but still finite
// ceiling because remote services may legitimately take longer.
const DEFAULT_TEST_TIMEOUT_MS = includeLive ? 600_000 : 180_000;
// This GPU fixture renders two synthetic compositions. Hardening uses 18 representative beats at
// 5 fps, skips provider review, and has a bounded 15-minute ceiling on slower workstations.
const TREATMENT_FIXTURE_TIMEOUT_MS = 900_000;

const CRITICAL = [
  "test_provider_contracts.mjs",
  "test_source_query_contract.mjs",
  "test_architecture_regressions.mjs",
  "test_creative_routing.mjs",
  "test_hardening_harness.mjs",
  "test_execution_blueprint.mjs",
  "test_production_readiness_registry.mjs",
  "test_domain_portability.mjs",
  "test_channel_init_portability.mjs",
  "test_language_portability.mjs",
  "test_creative_director.mjs",
  "test_review_gateway_contracts.mjs",
  "test_review_gateway_qualification.mjs",
  "test_review_provider_pool.mjs",
  "test_worker_orchestration.mjs",
  "test_work_orders.mjs",
  "test_worker_scheduler_failure.mjs",
  "test_review_scoring.mjs",
  "test_autopilot_supervisor.mjs",
  "test_stage_input_fingerprint.mjs",
  "test_workflow_resume_cursor.mjs",
  "test_workflow_resume_preflight.mjs",
  "test_autopilot_workflow_resume_integration.mjs",
  "test_channel_neutral_engine_invariants.mjs",
  "test_semantic_frame_cache.mjs",
  "test_semantic_frame_cache_entrypoint.mjs",
  "test_recovery_resume.mjs",
  "test_render_bridge.mjs",
  "test_render_input.mjs",
  "test_render_output_contract.mjs",
  "test_zero_touch_delivery.mjs",
  "test_local_vision.mjs",
  "test_local_vision_model_acquisition.mjs",
  "test_clip_use_decision.mjs",
  "test_clip_credit_binding.mjs",
  "test_clip_credits.mjs",
  "test_sot_phase_b.mjs",
];

const STRESS = [
  "test_review_provider_pool.mjs",
  "test_worker_orchestration.mjs",
  "test_work_orders.mjs",
  "test_worker_scheduler_failure.mjs",
  "test_review_scoring.mjs",
  "test_autopilot_supervisor.mjs",
  "test_workflow_resume_cursor.mjs",
  "test_workflow_resume_preflight.mjs",
  "test_autopilot_workflow_resume_integration.mjs",
  "test_recovery_resume.mjs",
  "test_startup_reconcile.mjs",
  "test_lease_pid_reuse.mjs",
];

const LIVE_TEST_PATTERNS = [
  /^test_live_.*\.mjs$/i,
  /^test_.*integration_live.*\.mjs$/i,
];

function testArgs(name) {
  const basename = path.posix.basename(name.replaceAll("\\", "/"));
  if (basename === "test_execution_blueprint.mjs") return ["--temp-map-projection"];
  if (basename === "test_treatment_fixture_render.mjs") return ["--pixel-only", "--fast"];
  return [];
}

// The release-train test builds temporary git repos/worktrees and replays sync/adopt: ~130 s unloaded, so
// the default 180 s bound timed it out whenever lanes ran tests concurrently (2026-09-26). Bounded at 8 min.
const RELEASE_TRAIN_TIMEOUT_MS = 480_000;
function timeoutFor(name) {
  if (name === "test_treatment_fixture_render.mjs") return TREATMENT_FIXTURE_TIMEOUT_MS;
  if (name === "test_engine_release_train.mjs") return Math.max(RELEASE_TRAIN_TIMEOUT_MS, DEFAULT_TEST_TIMEOUT_MS);
  return DEFAULT_TEST_TIMEOUT_MS;
}

function discoverAll() {
  return discoverHardeningTests(ROOT);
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
  return String(result.stdout || "").replaceAll("\r\n", "\n").trim();
}

// Evidence must describe committed code only: refuse a dirty start. Each child is also compared
// against its own pre-run status, so any tracked/untracked mutation a test makes fails that test.
// build/gate_manifest.json is pin state (verified separately by gate integrity), not source: gated
// wrappers auto-re-pin AUTO-tier files into it right before a release-adoption replay. It alone may
// be dirty at start; every other path must be clean, and per-test mutation checks still cover it.
const initialRepositoryStatus = repositoryStatus().split("\n").filter(line => line && line.slice(3).trim() !== "build/gate_manifest.json").join("\n");
if (initialRepositoryStatus) throw new Error(`hardening suite requires a clean repository before execution:\n${initialRepositoryStatus}`);

function runOne(name, round = null) {
  const file = name.includes("/") ? path.join(ROOT, name) : path.join(TOOLS, name);
  const beforeStatus = repositoryStatus();
  const started = performance.now();
  const result = spawnSync(process.execPath, [file, ...testArgs(name)], {
    cwd: ROOT,
    env: {
      ...process.env,
      CI: process.env.CI || "1",
      PRODUCTION_AGENT: process.env.PRODUCTION_AGENT || "agent",
      NODE_NO_WARNINGS: "1",
    },
    stdio: "inherit",
    timeout: timeoutFor(name),
    killSignal: "SIGTERM",
  });
  const seconds = (performance.now() - started) / 1000;
  const label = round == null ? name : `${name}#${round}`;
  const afterStatus = repositoryStatus();
  const mutation = afterStatus !== beforeStatus ? afterStatus : null;
  const status = mutation ? 1 : Number.isInteger(result.status) ? result.status : 1;
  const timedOut = result.error?.code === "ETIMEDOUT";
  if (mutation) console.error(`SOURCE_MUTATION ${label}\n${mutation}`);
  console.log(`${status === 0 ? "PASS" : "FAIL"} ${label} ${seconds.toFixed(2)}s${timedOut ? ` timeout=${timeoutFor(name)}ms` : ""}`);
  return {
    name,
    round,
    seconds,
    status,
    timedOut,
    signal: result.signal || null,
    error: mutation ? `test mutated repository source: ${mutation}` : result.error?.message || null,
    mutation,
  };
}

// The "all" suite ran strictly serially (~10 of a ~13 min release, 2026-09-26). It now runs in a bounded
// pool with the SAME coverage: each child's output is captured and printed on completion, the source-
// mutation check runs over the whole batch, and any mutation re-runs the suite serially so the mutating
// test is still attributed exactly. Tests with shared heavy state stay serial. HARDENING_CONCURRENCY=1
// restores the fully serial run.
const ALL_CONCURRENCY = Math.max(1, Math.min(8, Number(process.env.HARDENING_CONCURRENCY || Math.max(1, Math.min(4, os.cpus().length - 2)))));
const SERIAL_ONLY = new Set(["test_engine_release_train.mjs", "test_treatment_fixture_render.mjs"]);
function runOneAsync(name) {
  const file = name.includes("/") ? path.join(ROOT, name) : path.join(TOOLS, name);
  const started = performance.now();
  return new Promise(resolve => {
    const child = spawn(process.execPath, [file, ...testArgs(name)], {cwd: ROOT, env: {...process.env, CI: process.env.CI || "1", PRODUCTION_AGENT: process.env.PRODUCTION_AGENT || "agent", NODE_NO_WARNINGS: "1"}, windowsHide: true, shell: false});
    let output = "", timedOut = false;
    child.stdout.on("data", chunk => { output += chunk; });
    child.stderr.on("data", chunk => { output += chunk; });
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGTERM"); }, timeoutFor(name));
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      const seconds = (performance.now() - started) / 1000, status = timedOut ? 1 : Number.isInteger(code) ? code : 1;
      process.stdout.write(output);
      console.log(`${status === 0 ? "PASS" : "FAIL"} ${name} ${seconds.toFixed(2)}s${timedOut ? ` timeout=${timeoutFor(name)}ms` : ""}`);
      resolve({name, round: null, seconds, status, timedOut, signal: signal || null, error: timedOut ? "timeout" : null, mutation: null});
    });
    child.on("error", error => { clearTimeout(timer); resolve({name, round: null, seconds: (performance.now() - started) / 1000, status: 1, timedOut: false, signal: null, error: error.message, mutation: null}); });
  });
}
async function runAllParallel(names) {
  const beforeStatus = repositoryStatus(), parallel = names.filter(name => !SERIAL_ONLY.has(path.basename(name))), serial = names.filter(name => SERIAL_ONLY.has(path.basename(name)));
  console.log(`HARDENING_PARALLEL concurrency=${ALL_CONCURRENCY} parallel=${parallel.length} serial=${serial.length}`);
  const rows = [];
  let next = 0;
  // Serial-only tests (shared heavy state) run one after another in their own lane, concurrently with the
  // pool, instead of after it (they were ~250 s of tail time).
  const serialLane = (async () => { for (const name of serial) rows.push(await runOneAsync(name)); })();
  await Promise.all([serialLane, ...Array.from({length: Math.max(1, Math.min(ALL_CONCURRENCY - (serial.length ? 1 : 0), parallel.length))}, async () => { while (next < parallel.length) rows.push(await runOneAsync(parallel[next++])); })]);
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
  return rows;
}

let plan;
let skippedLive = [];
if (mode === "all") {
  const discovered = discoverAll();
  skippedLive = includeLive ? [] : discovered.filter(isLiveTest);
  plan = includeLive ? discovered : discovered.filter(name => !isLiveTest(name));
  if (!plan.length) throw new Error("no offline build/tools/test_*.mjs entrypoints were discovered");
  if (skippedLive.length) console.log(`HARDENING_SKIPPED_LIVE count=${skippedLive.length} tests=${skippedLive.join(",")}`);
} else if (mode === "critical") {
  plan = CRITICAL;
} else {
  plan = STRESS;
}
assertPresent(plan);

const results = [];
if (mode === "stress") {
  for (let round = 1; round <= rounds; round++) {
    console.log(`STRESS_ROUND=${round}/${rounds}`);
    for (const name of plan) {
      const row = runOne(name, round);
      results.push(row);
      if (row.mutation) break;
    }
    if (results.at(-1)?.mutation) break;
  }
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
console.log(`HARDENING_SUMMARY mode=${mode} executions=${results.length} passed=${results.length - failures.length} failed=${failures.length} timedOut=${results.filter(row => row.timedOut).length} skippedLive=${skippedLive.length} totalSeconds=${totalSeconds.toFixed(2)}`);
if (failures.length) {
  console.error(`FAILED_TESTS=${failures.map(row => `${row.name}${row.round == null ? "" : `#${row.round}`}${row.timedOut ? ":TIMEOUT" : ""}${row.mutation ? ":SOURCE_MUTATION" : ""}`).join(",")}`);
  process.exit(1);
}
