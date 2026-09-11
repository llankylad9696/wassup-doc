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

// Offline regressions are expected to complete in seconds; the historical slowest test is well
// below a minute. Bound every child so one leaked handle/deadlock cannot park the hardening run for
// the job's full 45-60 minute timeout. Explicit live/provider opt-in gets a wider but still finite
// ceiling because remote services may legitimately take longer.
const TEST_TIMEOUT_MS = includeLive ? 600_000 : 180_000;
const QUALIFICATION_ENV_KEYS = Object.freeze([
  "BUILD1_QUALIFICATION_CAMPAIGN_ID",
  "BUILD1_QUALIFICATION_EPISODE_ID",
  "BUILD1_QUALIFICATION_CANONICAL_EPISODE",
]);

// The protected regression baseline must be hermetic. A surrounding qualification
// process may set fixture identity for the later canonical runner, but ordinary tests
// must not inherit that identity before the isolated workspace has been seeded.
function isolatedTestEnv() {
  const env = {
    ...process.env,
    CI: process.env.CI || "1",
    PRODUCTION_AGENT: process.env.PRODUCTION_AGENT || "agent",
    NODE_NO_WARNINGS: "1",
  };
  for (const key of QUALIFICATION_ENV_KEYS) delete env[key];
  return env;
}

const CRITICAL = [
  "test_provider_contracts.mjs",
  "test_secret_redaction.mjs",
  "test_source_query_contract.mjs",
  "test_architecture_regressions.mjs",
  "test_hardening_harness.mjs",
  "test_execution_blueprint.mjs",
  "test_production_readiness_registry.mjs",
  "test_domain_portability.mjs",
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
  "test_fresh_production_job_bootstrap.mjs",
  "test_supervisor_lease_fencing.mjs",
  "test_windows_autopilot_startup.mjs",
  "test_host_start_continuity.mjs",
  "test_hosted_exact_head_acceptance.mjs",
  "test_workflow_resume_cursor.mjs",
  "test_episode_resume_discovery.mjs",
  "test_episode_intake.mjs",
  "test_briefing_ack.mjs",
  "test_transcript_integrity.mjs",
  "test_music_review_integrity.mjs",
  "test_media_qa_metrics.mjs",
  "test_real_media_integration_qualification.mjs",
  "test_build1_qualification_campaign.mjs",
  "test_build1_qualification_review_evidence.mjs",
  "test_build1_qualification_orchestrator.mjs",
  "test_build1_qualification_fixture_reasoning.mjs",
  "test_agent_identity.mjs",
  "test_supervisor_policy.mjs",
  "test_atomic_output.mjs",
  "test_library_review_integrity.mjs",
  "test_render_fingerprint.mjs",
  "test_gen_media_tool_resolution.mjs",
  "test_codex_image_defer.mjs",
  "test_workflow_resume_preflight.mjs",
  "test_autopilot_workflow_resume_integration.mjs",
  "test_s15_restored_residual_continuation.mjs",
  "test_s15_restored_residual_supervisor_handoff.mjs",
  "test_s15_restored_residual_autopilot_preflight.mjs",
  "qualify_s15_s30_release_candidate.mjs",
  "test_semantic_frame_cache.mjs",
  "test_semantic_frame_cache_entrypoint.mjs",
  "test_recovery_resume.mjs",
  "test_render_bridge.mjs",
  "test_render_input.mjs",
  "test_render_output_contract.mjs",
  "test_transition_accent_audit.mjs",
  "test_transition_policy.mjs",
  "test_platform_tool_resolver.mjs",
  "test_media_preflight_schema_contract.mjs",
  "test_zero_touch_delivery.mjs",
  "test_local_vision.mjs",
  "test_local_vision_model_acquisition.mjs",
];

const STRESS = [
  "test_review_provider_pool.mjs",
  "test_worker_orchestration.mjs",
  "test_work_orders.mjs",
  "test_worker_scheduler_failure.mjs",
  "test_review_scoring.mjs",
  "test_autopilot_supervisor.mjs",
  "test_fresh_production_job_bootstrap.mjs",
  "test_supervisor_lease_fencing.mjs",
  "test_workflow_resume_cursor.mjs",
  "test_workflow_resume_preflight.mjs",
  "test_autopilot_workflow_resume_integration.mjs",
  "test_recovery_resume.mjs",
  "test_startup_reconcile.mjs",
  "test_lease_pid_reuse.mjs",
  "test_windows_autopilot_startup.mjs",
  "test_host_start_continuity.mjs",
  "test_hosted_exact_head_acceptance.mjs",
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

function repositoryStatus() {
  const result = spawnSync("git", ["status", "--porcelain=v1", "--untracked-files=all"], {
    cwd: ROOT,
    encoding: "utf8",
    windowsHide: true,
    shell: false,
  });
  if (result.status !== 0) throw new Error(`git status failed while enforcing test isolation: ${result.stderr || result.error?.message || result.status}`);
  return String(result.stdout || "").replaceAll("\r\n", "\n").trim();
}

const initialRepositoryStatus = repositoryStatus();
if (initialRepositoryStatus) throw new Error(`hardening suite requires a clean repository before execution:\n${initialRepositoryStatus}`);

function runOne(name, round = null) {
  const file = path.join(TOOLS, name);
  const beforeStatus = repositoryStatus();
  const started = performance.now();
  const result = spawnSync(process.execPath, [file, ...testArgs(name)], {
    cwd: ROOT,
    env: isolatedTestEnv(),
    stdio: "inherit",
    timeout: TEST_TIMEOUT_MS,
    killSignal: "SIGTERM",
  });
  const seconds = (performance.now() - started) / 1000;
  const label = round == null ? name : `${name}#${round}`;
  const afterStatus = repositoryStatus();
  const mutation = afterStatus !== beforeStatus ? afterStatus : null;
  const status = mutation ? 1 : Number.isInteger(result.status) ? result.status : 1;
  const timedOut = result.error?.code === "ETIMEDOUT";
  if (mutation) console.error(`SOURCE_MUTATION ${label}\n${mutation}`);
  console.log(`${status === 0 ? "PASS" : "FAIL"} ${label} ${seconds.toFixed(2)}s${timedOut ? ` timeout=${TEST_TIMEOUT_MS}ms` : ""}`);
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
