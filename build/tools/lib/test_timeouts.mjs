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

export function testTimeoutMs(name, {includeLive = false} = {}) {
  const base = String(name || "").replaceAll("\\", "/").split("/").pop();
  const fallback = includeLive ? LIVE_TEST_TIMEOUT_MS : DEFAULT_TEST_TIMEOUT_MS;
  if (base === "test_treatment_fixture_render.mjs") return TREATMENT_FIXTURE_TIMEOUT_MS;
  if (base === "test_engine_release_train.mjs") return Math.max(RELEASE_TRAIN_TIMEOUT_MS, fallback);
  return fallback;
}
