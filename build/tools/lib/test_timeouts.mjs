// One per-test timeout policy for every test runner (hardening suites and release affected-tests). Two copies
// drifted on 2026-09-26: the release-train exception existed in one runner only and the release blocked on
// a 180 s timeout of a passing test.
import {hardeningTestResource} from "./hardening_test_catalog.mjs";

const DEFAULT_TEST_TIMEOUT_MS = 180_000;
const LIVE_TEST_TIMEOUT_MS = 600_000;
// This GPU fixture renders two synthetic compositions: bounded 15-minute ceiling on slower workstations.
const TREATMENT_FIXTURE_TIMEOUT_MS = 900_000;
// The release-train test builds temporary git repos/worktrees and replays sync/adopt: ~130 s unloaded and
// 220 s under concurrent lane load. Bounded at 8 minutes.
const RELEASE_TRAIN_TIMEOUT_MS = 480_000;
// Measured p95 on the ship-44 host was 748 s (the prior pool killed a passing run at
// its shorter bound). Keep a twenty percent headroom over that p95 and round up so
// the pool's first pass and its isolated timeout rerun share one bound.
export const RELEASE_TRAIN_P95_MS = 748_000;
// 932 s alone in ENG-rel on 2026-10-11 (preship 51 timed out at 900 s); 22 min (40% headroom, half the adoption replay bound) until the test is made faster.
const RELEASE_TRAIN_TEST_TIMEOUT_MS = 1_320_000;
const PIPELINE_E2E_FIXTURE_TIMEOUT_MS = 360_000;

export function testTimeoutMs(name, {includeLive = false} = {}) {
  const base = String(name || "").replaceAll("\\", "/").split("/").pop();
  const fallback = includeLive ? LIVE_TEST_TIMEOUT_MS : DEFAULT_TEST_TIMEOUT_MS;
  if (base === "test_treatment_fixture_render.mjs") return TREATMENT_FIXTURE_TIMEOUT_MS;
  if (base === "test_pipeline_e2e_fixture.mjs") return PIPELINE_E2E_FIXTURE_TIMEOUT_MS;
  if (["test_engine_release_train.mjs", "test_engine_release_train_units.mjs"].includes(base)) return Math.max(RELEASE_TRAIN_TEST_TIMEOUT_MS, fallback);
  // test_p_recovery_memo re-runs itself in a child bounded by this timeout; 287 s alone, >470 s pooled on 2026-10-10, and
  // the killed child surfaced as exit 1 (not a timeout), so the pool never re-ran it alone (ships 35 and 37).
  if (base === "test_p_recovery_memo.mjs") return Math.max(RELEASE_TRAIN_TEST_TIMEOUT_MS, fallback);
  // 118 s in an otherwise idle preship (2026-10-11); its solo rerun hit the 180 s default under host load (preship 53).
  // test_affected_tests_pool_runner: 195 s alone on 2026-10-13, so the 180 s default killed it in ships 100 and 101 (solo rerun too).
  if (["test_affected_tests_pool.mjs", "test_affected_tests_pool_runner.mjs"].includes(base)) return Math.max(RELEASE_TRAIN_TIMEOUT_MS, fallback);
  // Git-heavy tests build channels/worktrees (test_channel_init_portability: 94 s alone, >180 s under lane load,
  // 2026-09-28); they share the release-train bound instead of the 3-minute default.
  // fs-heavy tests census whole source trees per call (test_p_recovery_memo: 96 s alone, 183 s pooled, 2026-10-09).
  if (["git-heavy", "fs-heavy"].includes(hardeningTestResource(base))) return Math.max(RELEASE_TRAIN_TIMEOUT_MS, fallback);
  return fallback;
}

// Compatibility export. Resource placement is owned by the canonical test catalog.
export const SERIAL_ONLY_TESTS = Object.freeze(["test_engine_release_train.mjs", "test_treatment_fixture_render.mjs", "test_pipeline_e2e_fixture.mjs"]);
export const isSerialOnlyTest = name => hardeningTestResource(name) !== "general";
// Default parallelism for test pools: leave headroom for lanes and the live autopilot (12-thread host -> 8).
export const defaultTestConcurrency = cpus => Math.max(1, Math.min(8, Number(cpus || 1) - 4));
