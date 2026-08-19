#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {performance} from "node:perf_hooks";

const ROOT = process.cwd();
const TOOLS = path.join(ROOT, "build", "tools");
const args = process.argv.slice(2);
const mode = args.includes("--stress") ? "stress" : args.includes("--critical") ? "critical" : "all";
const includeLive = args.includes("--include-live");
const roundsArg = args.indexOf("--rounds");
const rounds = roundsArg >= 0 ? Number(args[roundsArg + 1]) : 5;
if (!Number.isInteger(rounds) || rounds < 1 || rounds > 50) throw new Error("--rounds must be an integer from 1 to 50");

const CRITICAL = [
  "test_provider_contracts.mjs",
  "test_architecture_regressions.mjs",
  "test_hardening_harness.mjs",
  "test_execution_blueprint.mjs",
  "test_worker_orchestration.mjs",
  "test_worker_scheduler_failure.mjs",
  "test_review_scoring.mjs",
  "test_autopilot_supervisor.mjs",
  "test_recovery_resume.mjs",
  "test_render_bridge.mjs",
  "test_render_input.mjs",
  "test_zero_touch_delivery.mjs",
];

const STRESS = [
  "test_worker_orchestration.mjs",
  "test_worker_scheduler_failure.mjs",
  "test_review_scoring.mjs",
  "test_autopilot_supervisor.mjs",
  "test_recovery_resume.mjs",
  "test_startup_reconcile.mjs",
  "test_lease_pid_reuse.mjs",
];

const LIVE_TEST_PATTERNS = [
  /^test_live_.*\.mjs$/i,
  /^test_.*integration_live.*\.mjs$/i,
];

function testArgs(name) {
  return name === "test_execution_blueprint.mjs" ? ["--temp-map-projection"] : [];
}

function discoverAll() {
  return fs.readdirSync(TOOLS)
    .filter(name => /^test_.*\.mjs$/i.test(name))
    .sort((a, b) => a.localeCompare(b));
}

function isLiveTest(name) {
  return LIVE_TEST_PATTERNS.some(pattern => pattern.test(name));
}

function assertPresent(names) {
  for (const name of names) {
    if (!fs.existsSync(path.join(TOOLS, name))) throw new Error(`hardening test is missing: ${name}`);
  }
}

function runOne(name, round = null) {
  const file = path.join(TOOLS, name);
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
  });
  const seconds = (performance.now() - started) / 1000;
  const status = Number.isInteger(result.status) ? result.status : 1;
  const label = round == null ? name : `${name}#${round}`;
  console.log(`${status === 0 ? "PASS" : "FAIL"} ${label} ${seconds.toFixed(2)}s`);
  return {name, round, seconds, status, signal: result.signal || null, error: result.error?.message || null};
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
    for (const name of plan) results.push(runOne(name, round));
  }
} else {
  for (const name of plan) results.push(runOne(name));
}

const failures = results.filter(row => row.status !== 0);
const sorted = [...results].sort((a, b) => b.seconds - a.seconds);
const totalSeconds = results.reduce((sum, row) => sum + row.seconds, 0);
console.log("\nHARDENING_TIMINGS_SLOWEST_FIRST");
for (const row of sorted.slice(0, Math.min(15, sorted.length))) {
  console.log(`${row.seconds.toFixed(2)}s ${row.name}${row.round == null ? "" : `#${row.round}`}`);
}
console.log(`HARDENING_SUMMARY mode=${mode} executions=${results.length} passed=${results.length - failures.length} failed=${failures.length} skippedLive=${skippedLive.length} totalSeconds=${totalSeconds.toFixed(2)}`);
if (failures.length) {
  console.error(`FAILED_TESTS=${failures.map(row => `${row.name}${row.round == null ? "" : `#${row.round}`}`).join(",")}`);
  process.exit(1);
}
