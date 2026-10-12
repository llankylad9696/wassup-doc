# W530A Ship wall clock: re-run only what changed, longest tests first, review after every ship (user HARD RULE 2026-10-12)

Kind: complex

START FROM: current HEAD (includes 189ff60 preship early report and 832a227 release evidence refresh / staleCanonicalTests).
DECISIONS.md row "Ship wall-clock review after every ship (W530)" (user verbatim, read it). Evidence from 2026-10-12:
- 9 ships (69-77): 2 succeeded (80 and 54 min), 7 failed after 14-26 min each. Per-step history: channel
  ../channels/titanic-works build/runtime/stage_timing/EP001.jsonl (event "release-step").
- Every ship executed 265-390 tests (85-156 test-minutes) even when one file changed: ship 76 (engine tree e71f1db9) -> ship 77
  (ec728eeb) changed only build/tools/test_pending_adoption.mjs, yet 265 tests executed. Canonical records: git common dir
  canonical_test_results.json (+ canonical_test_traces/); per-test reuse rows: .worktrees/ENG-rel/build/runtime/reuse_ledger.jsonl
  (step selected-test, componentDigests, missReason); preship log: .worktrees/ENG-rel/.tmp/preship.log (REUSE_IDENTITY lines).
- Ship 78 preship affected phase: 62 executed, 838 s wall at pool concurrency 8; critical path was one test
  (test_engine_release_train.mjs 520 s) that started 2.5 min late because the early (changed-tests) batch ran first as a separate pool.

Do (report "Where ship time goes" with numbers first, then implement):
1. Reuse misses: for e71f1db9 -> ec728eeb and two other consecutive ship pairs, list why each executed test did not reuse (identity
   component that changed, cache scope candidate vs traced, trace incomplete reasons, record evicted by the 5000-record cap,
   hardening phase never reached in the failed ship). Fix every miss that is not a real input change (over-wide harness/identity
   components, eviction of current records, passes from a failed ship's completed phases not recorded/reusable). Fail closed:
   a real input change must still re-run.
2. Scheduling: one pool per phase; order = tests changed in the ship range first, then longest recorded durationMs first (critical
   path starts at t=0); keep the EARLY_PASS/EARLY_FAIL lines (print as each changed test finishes) and PRESHIP_EARLY_FAILURES.
   Apply the same longest-first ordering to verify_project_hardening.mjs parallel rounds.
3. Ship wall-clock review (mirror W528 lib/stage_wallclock_review.mjs): at ship end (success AND failure, incl. preship fail),
   write a ShipWallclockReviewV1 record (per-step ms incl. preship phases, executed vs reused counts, top re-run reasons, top 10
   critical-path tests with seconds, comparison with ship history median/best and build/config/duration_budgets.json releaseSteps)
   with verdict OK / SLOWER_THAN_HISTORY / OVER_TARGET / REUSE_MISS (executed tests whose inputs did not change) and queue a
   deduplicated speed-up item under plan/orders/auto/; print one line SHIP_WALLCLOCK_REVIEW <verdict> <total> <slowest step> <top test>.
   Hook it into plan/tools/ship_release.sh exit paths (trap) without changing any other ship behaviour.
4. Tests: reuse across a one-file change re-runs only the dependent tests; longest-first order; early lines still printed; review
   record on success and failure; verdict + dedupe; no secrets (paths only).
Ownership: build/tools/affected_tests.mjs, build/tools/verify_project_hardening.mjs (ordering only), build/tools/lib/test_input_trace.mjs
(only if a miss cause is there), plan/tools/ship_release.sh (review hook only), plan/tools/preship_check.sh (only if needed),
new build/tools/lib/ship_wallclock_review.mjs + build/schemas/ShipWallclockReviewV1.schema.json, lib/gate_integrity.mjs, tests.
Do NOT run a ship or engine:release. Do NOT touch production_mode / adoption code or the slow test files (W530B owns them).
Acceptance (run all, report each): node --check on changed files; your tests; test_canonical_test_reuse.mjs;
test_affected_tests_pool.mjs; test_w470_plan_inputs.mjs; test_w474_validate_once.mjs; test_hardening_harness.mjs;
test_reuse_guard_hardening.mjs; test_pending_adoption.mjs; test_architecture_regressions.mjs. Report header lists exact files
changed. Commit naming W530A (if the sandbox blocks git, leave the diff).
