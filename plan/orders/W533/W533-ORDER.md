# W533 Ship preship critical path: split the slowest tests so the parallel pool runs them side by side (user HARD RULE W530)

Kind: complex

START FROM: current HEAD. DECISIONS row "Ship wall-clock review after every ship (W530)". Ships 80-84 preship = 16-20 min; the
SHIP_WALLCLOCK_REVIEW top test every time is build/tools/test_engine_release_train.mjs (207-520 s, one file, serial internally).
Other long single files: test_p_recovery_memo.mjs (246 s), test_affected_tests_pool.mjs (219 s),
test_engine_release_train_units.mjs (200 s). Pool concurrency is 8; longest-first ordering already exists (W530A).

Do:
1. For each listed file, read it and identify independent cases or phases (a phase that needs the previous phase's repo state stays
   together). Split into separate test files (e.g. test_engine_release_train_adopt.mjs, ..._tamper.mjs) that each build their own
   fixture, so the pool runs them in parallel. Shared fixture builders go in an existing fixtures/ helper, never duplicated.
   Keep every assertion (count assertions before/after in the report; the totals must match).
2. Register new files wherever tests are listed (hardening catalog/suites in build/config/engine_release_policy.json or
   lib/hardening_test_catalog.mjs, build/config/affected_tests.json mappings that named the old file, gate_integrity), so
   critical/all suites and affected selection still include every case.
3. Target: no single file over 120 s on this machine. Report the expected critical path.
Ownership: the four listed test files, new split files, build/tools/fixtures/* helpers they use, lib/hardening_test_catalog.mjs and
build/config/engine_release_policy.json / affected_tests.json (test lists only), lib/gate_integrity.mjs.
Do NOT change production code. Do NOT run a ship. Note: this sandbox blocks git child processes (spawnSync git EPERM), so you may
be unable to run these tests; the director runs them. Report which ones you could and could not run.
Acceptance (run what the sandbox allows, report each): node --check on every changed file; test_architecture_regressions.mjs;
test_hardening_harness.mjs; the split files.
Report header lists exact files changed. Commit naming W533 (if the sandbox blocks git, leave the diff).
