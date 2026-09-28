import fs from "node:fs";
import path from "node:path";

const ENGINE_TEST_ROOTS = ["engine/tests", "engine-tests"];

export const CRITICAL_TESTS = Object.freeze([
  "test_provider_contracts.mjs", "test_source_query_contract.mjs", "test_architecture_regressions.mjs",
  "test_creative_routing.mjs", "test_hardening_harness.mjs", "test_execution_blueprint.mjs",
  "test_production_readiness_registry.mjs", "test_domain_portability.mjs", "test_channel_init_portability.mjs",
  "test_language_portability.mjs", "test_creative_director.mjs", "test_review_gateway_contracts.mjs",
  "test_review_gateway_qualification.mjs", "test_review_provider_pool.mjs", "test_worker_orchestration.mjs",
  "test_work_orders.mjs", "test_runtime_record_migrations.mjs", "test_worker_scheduler_failure.mjs", "test_review_scoring.mjs",
  "test_autopilot_supervisor.mjs", "test_autopilot_drain.mjs", "test_stage_input_fingerprint.mjs", "test_workflow_resume_cursor.mjs",
  "test_workflow_resume_preflight.mjs", "test_autopilot_workflow_resume_integration.mjs",
  "test_channel_neutral_engine_invariants.mjs", "test_semantic_frame_cache.mjs",
  "test_semantic_frame_cache_entrypoint.mjs", "test_recovery_resume.mjs", "test_render_bridge.mjs",
  "test_render_input.mjs", "test_render_output_contract.mjs", "test_zero_touch_delivery.mjs",
  "test_no_local_media_retention.mjs", "test_sfx_library.mjs",
  "test_local_vision.mjs", "test_local_vision_model_acquisition.mjs", "test_clip_use_decision.mjs",
  "test_clip_credit_binding.mjs", "test_clip_credits.mjs", "test_sot_phase_b.mjs",
]);

export const STRESS_TESTS = Object.freeze([
  "test_review_provider_pool.mjs", "test_worker_orchestration.mjs", "test_work_orders.mjs",
  "test_worker_scheduler_failure.mjs", "test_review_scoring.mjs", "test_autopilot_supervisor.mjs",
  "test_workflow_resume_cursor.mjs", "test_workflow_resume_preflight.mjs",
  "test_autopilot_workflow_resume_integration.mjs", "test_recovery_resume.mjs",
  "test_startup_reconcile.mjs", "test_lease_pid_reuse.mjs",
]);

export const HOTFIX_FRESH_TESTS = Object.freeze([
  "build/tools/test_execution_blueprint.mjs",
  "build/tools/test_architecture_regressions.mjs",
  "build/tools/test_schema_check.mjs",
  "build/tools/test_failure_policy.mjs",
]);

const RESOURCE_BY_TEST = Object.freeze({
  "test_engine_release_train.mjs": "git-heavy",
  "test_pipeline_e2e_fixture.mjs": "gpu",
  "test_treatment_fixture_render.mjs": "gpu",
});

export function hardeningTestArguments(name) {
  const basename = path.posix.basename(String(name).replaceAll("\\", "/"));
  if (basename === "test_execution_blueprint.mjs") return ["--temp-map-projection"];
  if (basename === "test_treatment_fixture_render.mjs") return ["--pixel-only", "--fast"];
  return [];
}

export function hardeningTestResource(name) {
  return RESOURCE_BY_TEST[path.posix.basename(String(name).replaceAll("\\", "/"))] || "general";
}

export function hardeningTestCommand(name, file) {
  const basename = path.posix.basename(String(name).replaceAll("\\", "/"));
  return [process.execPath, ...(basename.endsWith(".test.mjs") ? ["--test"] : []), file, ...hardeningTestArguments(name)];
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
  return [...new Set([...toolTests, ...engineTests])].sort((a, b) => a.localeCompare(b));
}

export function planHardeningSuite(root, suite, {includeLive = false} = {}) {
  if (suite === "critical") return [...CRITICAL_TESTS];
  if (suite === "stress") return [...STRESS_TESTS];
  if (suite !== "all") throw new Error(`unknown hardening suite: ${suite}`);
  const liveTest = name => /^test_live_.*\.mjs$/i.test(path.posix.basename(name)) || /^test_.*integration_live.*\.mjs$/i.test(path.posix.basename(name));
  const discovered = discoverHardeningTests(root);
  return includeLive ? discovered : discovered.filter(name => !liveTest(name));
}
