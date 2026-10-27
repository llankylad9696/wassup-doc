import fs from "node:fs";
import path from "node:path";

const ENGINE_TEST_ROOTS = ["engine/tests", "engine-tests"];

export const CRITICAL_TESTS = Object.freeze([
  "test_provider_contracts.mjs", "test_source_query_contract.mjs", "test_architecture_regressions.mjs", "test_director_tooling_scope.mjs", "test_undefined_identifiers.mjs", "test_w753c_wiring_census.mjs", "test_workspace_hygiene.mjs", "test_hardening_harness.mjs", "test_execution_blueprint.mjs",
  "test_production_readiness_registry.mjs", "test_domain_portability.mjs", "test_channel_init_portability.mjs", "test_creative_director.mjs", "test_review_gateway_contracts.mjs",
  "test_engine_release_train.mjs",
  "test_engine_release_train_units.mjs", "test_engine_release_train_units_discovery.mjs", "test_engine_release_train_units_failures.mjs", "test_engine_release_train_units_new_failure.mjs", "test_engine_release_train_units_protected_failures.mjs",
  "test_review_gateway_qualification.mjs", "test_review_provider_pool.mjs", "test_worker_orchestration.mjs", "test_runtime_record_migrations.mjs", "test_worker_scheduler_failure.mjs", "test_review_scoring.mjs",
  "test_p_supervisor.mjs", "test_p_readiness_ahead_gaps.mjs", "test_autopilot_drain.mjs", "test_stage_input_fingerprint.mjs", "test_workflow_resume_cursor.mjs",
  "test_workflow_resume_preflight.mjs", "test_autopilot_workflow_resume_integration.mjs",
  "test_channel_neutral_engine_invariants.mjs", "test_semantic_frame_cache.mjs", "test_recovery_resume.mjs", "test_render_bridge.mjs",
  "test_render_input.mjs", "test_render_output_contract.mjs", "test_zero_touch_delivery.mjs",
  "test_no_local_media_retention.mjs", "test_sfx_library.mjs",
  "test_local_vision.mjs", "test_local_vision_model_acquisition.mjs", "test_clip_use_decision.mjs",
  "test_clip_credit_binding.mjs", "test_clip_credits.mjs", "test_sot_phase_b.mjs",
]);

export const STRESS_TESTS = Object.freeze([
  "test_review_provider_pool.mjs", "test_worker_orchestration.mjs",
  "test_worker_scheduler_failure.mjs", "test_review_scoring.mjs", "test_p_supervisor.mjs",
  "test_workflow_resume_cursor.mjs", "test_workflow_resume_preflight.mjs",
  "test_autopilot_workflow_resume_integration.mjs", "test_recovery_resume.mjs", "test_lease_pid_reuse.mjs",
]);

// This test writes only to unique contained fixture directories. Its five
// stress invocations can run together without sharing a test-owned resource.
export const STRESS_ROUND_PARALLEL_SAFE = Object.freeze(["test_p_supervisor.mjs"]);

export const HOTFIX_FRESH_TESTS = Object.freeze([
  "build/tools/test_execution_blueprint.mjs",
  "build/tools/test_architecture_regressions.mjs",
  "build/tools/test_schema_check.mjs",
]);

// These tests deliberately exercise a child tracer whose own observations
// are incomplete. Their PASS remains same-tree only; each exception is named
// and timed so a new untraceable test cannot silently become a ship tax.
export const DECLARED_UNTRACEABLE_TESTS = Object.freeze({
  "test_p_stage_trace_paths_only.mjs": {reason: "The fixture intentionally runs a paths-only child tracer, which omits byte observations.", measuredSeconds: 8.0},
  "test_w538_trace_tools.mjs": {reason: "The fixture intentionally invokes an unknown filter and untraceable fake Python and Chrome tools.", measuredSeconds: 4.2},
  "test_resume_anytime.mjs": {reason: "The fixture probes an external Codex executable whose bytes are unreadable in the lane sandbox.", measuredSeconds: 17.1},
});
export const declaredUntraceableTest = name => DECLARED_UNTRACEABLE_TESTS[path.posix.basename(String(name).replaceAll("\\", "/"))] || null;

// git-heavy = builds git worktrees/channels (channel_init or `worktree add`); these time out in the shared pool
// under lane load (test_channel_init_portability: 94 s alone, >180 s pooled, 2026-09-28). The pool guard in
// test_affected_tests_pool.mjs scans every test source and fails if one of those is left "general".
// fixtures/adopted_provider_channel.mjs clones the engine repo twice and commits/tags in both (54-190 s per test, 2026-10-09).
export const GIT_HEAVY_SOURCE_PATTERN = /channel_init\.mjs|["']worktree["']\s*,\s*["']add["']|worktree add|adopted_provider_channel\.mjs/u;
const RESOURCE_BY_TEST = Object.freeze({ // hashes the engine tree via git ls-files per creative-reuse identity (W200); timed out in the shared release pool
  "test_auto_repair_runner.mjs": "git-heavy",
  "test_channel_init_portability.mjs": "git-heavy",
  "test_channel_projects.mjs": "git-heavy",
  "test_engine_release_train.mjs": "git-heavy",
  "test_engine_release_train_units.mjs": "git-heavy",
  "test_engine_release_train_units_discovery.mjs": "git-heavy",
  "test_engine_release_train_units_failures.mjs": "git-heavy",
  "test_engine_release_train_units_new_failure.mjs": "git-heavy",
  "test_engine_release_train_units_protected_failures.mjs": "git-heavy",
  "test_affected_tests_pool_shared.mjs": "git-heavy",
  "test_hyperframes_catalog.mjs": "git-heavy",
  "test_niche_presets.mjs": "git-heavy",
  "test_provider_qualification_genesis.mjs": "git-heavy",
  "test_provider_qualification_migration_root.mjs": "git-heavy",
  "test_provider_qualification_release.mjs": "git-heavy",
  "test_provider_revalidation.mjs": "git-heavy",
  "test_w593_lineage_incremental.mjs": "git-heavy",
  "test_release_marker.mjs": "git-heavy",
  "test_w358_p04_p06_real.mjs": "git-heavy",
  "test_w761_auto_adopt.mjs": "git-heavy", // builds an auto-adopt candidate worktree (`git worktree add`, 2026-10-27)
  "test_upstream_conformance.mjs": "fs-heavy", // reads every integration source; its uncited list names channel_init.mjs, which the git-heavy source pattern matches (2026-10-27)
  // fs-heavy = own serial lane + release-train bound; each recovery resolve censuses build/tools + build/schemas.
  "test_p_recovery_memo.mjs": "fs-heavy",
  "test_p_recovery_memo_inputs.mjs": "fs-heavy",
  "test_p_recovery_memo_currency.mjs": "fs-heavy",
  "test_p_recovery_memo_closed.mjs": "fs-heavy",
});

export function hardeningTestArguments(name) {
  const basename = path.posix.basename(String(name).replaceAll("\\", "/"));
  if (basename === "test_execution_blueprint.mjs") return ["--temp-map-projection"];
  return [];
}

// Workers per dedicated resource lane. git-heavy tests each build their own temp repos; they were serialized for load
// timeouts, not conflicts, and one serial lane (~30 min: release-train 955 s + genesis 272 s + ...) set every preship's
// wall clock (2026-10-11). Generous timeouts plus the solo rerun of any pooled failure cover the load. Longest-first.
const RESOURCE_LANE_WORKERS = Object.freeze({"git-heavy": 3, "fs-heavy": 2});
export const resourceLaneWorkers = resource => RESOURCE_LANE_WORKERS[resource] || 1;

export function poolWorkerBudget({cpuCount, requestedGeneral, resourceQueues, machineGranted = null, generalQueueLength = null}) {
  if (!Number.isInteger(cpuCount) || cpuCount <= 0) throw new TypeError("cpuCount must be a positive integer");
  if (!Number.isInteger(requestedGeneral) || requestedGeneral <= 0) throw new TypeError("requestedGeneral must be a positive integer");
  if (machineGranted !== null && (!Number.isInteger(machineGranted) || machineGranted <= 0)) throw new TypeError("machineGranted must be a positive integer");
  if (generalQueueLength !== null && (!Number.isInteger(generalQueueLength) || generalQueueLength < 0)) throw new TypeError("generalQueueLength must be a nonnegative integer");
  const machineTotal = Math.max(2, cpuCount - 1);
  if (machineGranted === null) {
    const resources = Object.fromEntries(Object.entries(resourceQueues).map(([resource, queueLength]) => [
      resource,
      Math.min(resourceLaneWorkers(resource), queueLength),
    ]));
    const general = Math.max(2, Math.min(requestedGeneral, machineTotal - Object.values(resources).reduce((sum, workers) => sum + workers, 0)));
    return {total: machineTotal, general, resources};
  }
  const total = Math.min(machineTotal, machineGranted);
  const hasGeneral = generalQueueLength === null || generalQueueLength > 0;
  const generalTarget = hasGeneral ? Math.min(requestedGeneral, generalQueueLength ?? requestedGeneral) : 0;
  const resources = Object.fromEntries(Object.entries(resourceQueues).map(([resource, queueLength]) => [
    resource,
    Math.max(0, Math.min(resourceLaneWorkers(resource), queueLength)),
  ]));
  const activeResources = Object.keys(resources).filter(resource => resourceQueues[resource] > 0);
  const activeCount = activeResources.length + (generalTarget > 0 ? 1 : 0);
  let general = 0;
  for (const resource of Object.keys(resources)) resources[resource] = 0;
  let remaining = total;
  if (activeCount <= total) {
    for (const resource of activeResources) { resources[resource] = 1; remaining -= 1; }
    if (generalTarget > 0) { general = 1; remaining -= 1; }
    // Keep the established resource lane caps, then give leftover workers to general tests.
    for (const resource of activeResources) {
      const extra = Math.min(remaining, Math.max(0, Math.min(resourceLaneWorkers(resource), resourceQueues[resource]) - resources[resource]));
      resources[resource] += extra; remaining -= extra;
    }
    if (generalTarget > 0 && remaining > 0) {
      const extra = Math.min(remaining, generalTarget - general);
      general += extra; remaining -= extra;
    }
  } else {
    // When the grant is narrower than the lane count, poolLanePlan folds unassigned queues
    // into a one-worker lane so no test is skipped and the global cap remains exact.
    if (generalTarget > 0) { general = 1; remaining -= 1; }
    for (const resource of activeResources) {
      if (remaining <= 0) break;
      resources[resource] = 1; remaining -= 1;
    }
  }
  return {total, general, resources};
}

export function hardeningTestResource(name) {
  return RESOURCE_BY_TEST[path.posix.basename(String(name).replaceAll("\\", "/"))] || "general";
}

export function hardeningTestCommand(name, file) {
  const basename = path.posix.basename(String(name).replaceAll("\\", "/"));
  return [process.execPath, ...(basename.endsWith(".test.mjs") ? ["--test"] : []), file, ...hardeningTestArguments(name)];
}

export function quietTestEnvironment(environment = process.env, runtime = null) {
  return {...(runtime ? runtime.environment(environment) : environment), TQP_QUIET: "1"};
}

export function discoverHardeningTests(root) {
  const toolsRoot = path.join(root, "build/tools");
  const toolTests = fs.existsSync(toolsRoot)
    ? fs.readdirSync(toolsRoot).filter(name => /^test_.*\.mjs$/i.test(name))
    : [];
  const engineTests = [];
  for (const relativeRoot of ENGINE_TEST_ROOTS) {
    const visit = relative => {
      const absolute = path.join(root, relative);
      if (!fs.existsSync(absolute)) return;
      for (const entry of fs.readdirSync(absolute, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
        if (entry.isDirectory() && entry.name === "legacy") continue;
        const child = path.posix.join(relative.replaceAll("\\", "/"), entry.name);
        if (entry.isDirectory()) visit(child);
        else if (/^test_.*\.mjs$/i.test(entry.name)) engineTests.push(child);
      }
    };
    visit(relativeRoot);
  }
  const nestedTestsRoot = path.join(root, "build/tools/tests");
  if (fs.existsSync(nestedTestsRoot)) {
    for (const name of fs.readdirSync(nestedTestsRoot).filter(value => /^.+\.test\.mjs$/i.test(value)).sort((a, b) => a.localeCompare(b))) {
      engineTests.push(path.posix.join("build/tools/tests", name));
    }
  }
  // build/config/affected_tests.json excludedTests (each with a written reason) is the single exclusion list: discovery is the
  // shared root of the preship pool, validation evidence and release suites, so all of them agree (ship 138c, 2026-10-16).
  let excluded = new Set();
  try {
    excluded = new Set((JSON.parse(fs.readFileSync(path.join(root, "build/config/affected_tests.json"), "utf8")).excludedTests || [])
      .filter(row => typeof row?.test === "string" && typeof row?.reason === "string" && row.reason.trim().length >= 20)
      .map(row => row.test.replaceAll("\\", "/").split("build/tools/").join("")));
  } catch { /* no map in this root: nothing excluded */ }
  return [...new Set([...toolTests, ...engineTests])].filter(name => !excluded.has(name)).sort((a, b) => a.localeCompare(b));
}

export function planHardeningSuite(root, suite, {includeLive = false} = {}) {
  if (suite === "critical") return [...CRITICAL_TESTS];
  if (suite === "stress") return [...STRESS_TESTS];
  if (suite !== "all") throw new Error(`unknown hardening suite: ${suite}`);
  const liveTest = name => /^test_live_.*\.mjs$/i.test(path.posix.basename(name)) || /^test_.*integration_live.*\.mjs$/i.test(path.posix.basename(name));
  const discovered = discoverHardeningTests(root);
  return includeLive ? discovered : discovered.filter(name => !liveTest(name));
}

// Preship executes this union once. Keep each suite's original order for the
// hash-bound receipts, even though the resource pool schedules the union.
export function planPreshipPool(affected, all) {
  const canonical = name => String(name).replaceAll("\\", "/").includes("/")
    ? String(name).replaceAll("\\", "/") : `build/tools/${name}`;
  const affectedTests = [...new Set(affected.map(canonical))];
  const allTests = [...new Set(all.map(canonical))];
  if (!affectedTests.length || !allTests.length) throw new Error("preship suites must be nonempty");
  return {affectedTests, allTests, poolTests: [...new Set([...affectedTests, ...allTests])]};
}

// Reconstruct worker chains from start/end timestamps. A chain is the sequence
// handled by one worker; the longest chain is the observed pool floor.
export function preshipCriticalPath(rows, workersByResource) {
  const executed = rows.filter(row => !row.reused && Number.isFinite(Date.parse(row.startedAt)) && Number.isFinite(Date.parse(row.endedAt)))
    .map(row => ({...row, start: Date.parse(row.startedAt), end: Date.parse(row.endedAt), resource: hardeningTestResource(row.test)}));
  if (!executed.length) return {seconds: 0, chain: [], utilisation: 0, executions: 0};
  const start = Math.min(...executed.map(row => row.start)), end = Math.max(...executed.map(row => row.end));
  const byResource = Map.groupBy ? Map.groupBy(executed, row => row.resource) : new Map([...new Set(executed.map(row => row.resource))].map(resource => [resource, executed.filter(row => row.resource === resource)]));
  let longest = {duration: 0, tests: []}, capacityMs = 0, busyMs = 0;
  for (const [resource, tests] of byResource) {
    const count = Math.min(workersByResource(resource), tests.length);
    capacityMs += count * (end - start);
    const chains = Array.from({length: count}, () => ({end: -Infinity, duration: 0, tests: []}));
    for (const row of [...tests].sort((a, b) => a.start - b.start || a.end - b.end)) {
      const available = chains.filter(chain => chain.end <= row.start + 2);
      const chain = (available.length ? available : chains).sort((a, b) => b.end - a.end)[0];
      const duration = Math.max(0, row.end - row.start);
      chain.end = row.end; chain.duration += duration; chain.tests.push(row.test); busyMs += duration;
    }
    for (const chain of chains) if (chain.duration > longest.duration) longest = chain;
  }
  return {seconds: Math.round(longest.duration / 1000 * 100) / 100, chain: longest.tests,
    utilisation: capacityMs ? Math.round(busyMs / capacityMs * 1000) / 10 : 0, executions: executed.length,
    wallSeconds: Math.round((end - start) / 1000 * 100) / 100};
}
