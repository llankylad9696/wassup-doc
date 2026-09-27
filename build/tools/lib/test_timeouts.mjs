// One per-test timeout policy for every test runner (hardening suites and release affected-tests). Two copies
// drifted on 2026-09-26: the release-train exception existed in one runner only and the release blocked on
// a 180 s timeout of a passing test.
const DEFAULT_TEST_TIMEOUT_MS = 180_000;
const LIVE_TEST_TIMEOUT_MS = 600_000;
// This GPU fixture renders two synthetic compositions: bounded 15-minute ceiling on slower workstations.
const TREATMENT_FIXTURE_TIMEOUT_MS = 900_000;
// The release-train test builds temporary git repos/worktrees and replays sync/adopt: ~130 s unloaded and
// 220 s under concurrent lane load. Bounded at 8 minutes.
const RELEASE_TRAIN_TIMEOUT_MS = 480_000;
const PIPELINE_E2E_FIXTURE_TIMEOUT_MS = 360_000;

export function testTimeoutMs(name, {includeLive = false} = {}) {
  const base = String(name || "").replaceAll("\\", "/").split("/").pop();
  const fallback = includeLive ? LIVE_TEST_TIMEOUT_MS : DEFAULT_TEST_TIMEOUT_MS;
  if (base === "test_treatment_fixture_render.mjs") return TREATMENT_FIXTURE_TIMEOUT_MS;
  if (base === "test_pipeline_e2e_fixture.mjs") return PIPELINE_E2E_FIXTURE_TIMEOUT_MS;
  if (base === "test_engine_release_train.mjs") return Math.max(RELEASE_TRAIN_TIMEOUT_MS, fallback);
  return fallback;
}

// Tests that must never share the machine with a parallel pool (they build git worktrees / render GPU fixtures).
// One list for every runner: the hardening harness and the release's affected-tests phase.
export const SERIAL_ONLY_TESTS = Object.freeze(["test_engine_release_train.mjs", "test_treatment_fixture_render.mjs", "test_pipeline_e2e_fixture.mjs"]);
export const isSerialOnlyTest = name => SERIAL_ONLY_TESTS.includes(String(name || "").replaceAll("\\", "/").split("/").pop());
// Default parallelism for test pools: leave headroom for lanes and the live autopilot (12-thread host -> 8).
export const defaultTestConcurrency = cpus => Math.max(1, Math.min(8, Number(cpus || 1) - 4));
