# W539 Preship in one scheduling pass: affected + full-suite run as one pool, wall clock = critical path

Kind: complex

START FROM: current HEAD (ship 97 adopted 4e68e70). HISTORY (do not redo): W530A (5dc665d, plan/orders/W530A/W530A.report.md)
already made the AFFECTED phase one longest-first pool (changed tests first, EARLY_PASS/EARLY_FAIL, per-phase timing, cache keeps
newest PASS per test) and W533 split the slow units/recovery-memo tests; a release-train test split was rejected twice (W533B:
every part rebuilt the ~240 s fixture). What remains is the second, sequential FULL-suite phase and its separate idle tail.
Read first: plan/tools/preship_check.sh, build/tools/verify_project_hardening.mjs,
the selection/scheduler exports of build/tools/affected_tests.mjs, build/tools/lib/hardening_test_catalog.mjs, and the
ship 97 preship log plan/orders/W538/ship97_preship.log (PRESHIP_PHASE lines: bootstrap 9 s, affected_tests 1047 s for 125
executed / 208 reused, full_hardening 654 s for 21 executed / 455 reused; the 21 were tests the affected phase did not select).

User rule W538 (2026-10-13, DECISIONS): ship wall clock must be at its lowest; reuse everything that passed; only changed or
failed work re-runs; after a failed ship the next ship re-runs only what failed or changed. Today preship runs two pools in
sequence (affected, then full), so the second pool starts only after the slowest affected test ends, and each pool has its
own idle tail.

Do:
1. Preship computes ONE execution set = affected-selected tests ∪ full-suite tests with no reusable canonical record, and
   runs it in ONE resource-scheduled pool (longest-expected-first using recorded durations), then records the same
   per-suite evidence (affected-tests, full-hardening, VALIDATION_RECORDED for critical and all) that engine:release reuses
   today. Output contract consumed by engine:release, ship_validation_record.mjs and the W530 ship review must not change
   (or update every consumer in the same change).
2. Fail-fast with keep-the-rest: when a test fails, keep running the others to completion (their passes are recorded and
   reused next ship), print the failures first; the next preship re-runs only the failed + changed tests (verify with a
   test: fail one of N, re-run, exactly 1 executes).
3. Print a PRESHIP_CRITICAL_PATH line: the longest test chain and pool utilisation, so the W530 review sees the floor.
4. Report: measured wall clock of a dry/fixture run before vs after, and the predicted ship-97 wall clock from its log.
Ownership: plan/tools/preship_check.sh, build/tools/verify_project_hardening.mjs, build/tools/lib/hardening_test_catalog.mjs,
new tests. You MAY call affected_tests.mjs exports but do NOT edit build/tools/affected_tests.mjs,
build/tools/lib/test_input_trace.mjs or canonical_test_cache_inputs.mjs (W538 owns those); if you need an export that does
not exist, write the exact signature in the report. No network. Do NOT run a ship or a full preship.
Acceptance (run all, report each): node --check / bash -n on changed files; new tests; test_preship_test_requirement.mjs;
test_engine_release_train.mjs; test_canonical_test_reuse.mjs; test_affected_tests_pool.mjs; test_ship_wallclock* (whatever
covers W530); test_rule_registry.mjs. Report header lists exact files changed.
