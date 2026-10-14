# W570 Adoption critical-suite replay: keep the failing output and give a load-flaky test its isolated rerun

Kind: implementation

START FROM: current HEAD (7dcee62 or later).
HISTORY: (read, do not redo) ship 122 (plan/orders/W449/ship122_runner.out lines 29-33): adopt-release replayed the whole
protected critical suite (32 min) and refused with "failing: test_p_supervisor.mjs"; the output was not kept. test_p_supervisor
passes alone 5/5 and 4x concurrently; `npm run test:affected` (build/tools/affected_tests.mjs) classifies it
FLAKY_UNDER_LOAD ("failed in the pool and passed alone"). Code: build/tools/protected_validation_evidence.mjs
verifyProtectedCriticalSuite (spawnSync verify_project_hardening.mjs, reuse via reuseRecordedProtectedCriticalSuite and its
missReason), build/tools/verify_project_hardening.mjs (how the critical suite runs: pool/concurrency), affected_tests.mjs
(existing FLAKY_UNDER_LOAD logic - reuse it, do not write a second copy), plan/tools/ship_release.sh adopt output filter
(awk keeps SHIP_SUBSTEP lines + last line, so "adopt: ..." diagnostics are hidden).

Do:
1. On a failed adoption replay, write the full stdout+stderr to build/runtime/engine_release_reports/adopt-replay-<UTC>.log
   (redacted with the existing secret redaction helper) and include that path in the thrown error.
2. A test that fails inside the replay's pool is rerun alone once using the same classification affected_tests uses; pass
   alone => recorded as FLAKY_UNDER_LOAD in the adoption evidence and not a refusal; fail alone => refusal as today. The
   output digest comparison against release evidence must still hold for the passing run (explain how you keep it sound).
3. Find and report why ship 122's replay did not reuse the release record (missReason) from code + the release evidence on
   disk (build/releases/*.json for engine 6ffd1fca...); fix it if it is a defect in the reuse identity, else report.
4. ship_release.sh: the adopt output filter also passes lines starting with "adopt:" (both prints). Never edit it while a ship
   runs (none is running now; check for a running ship_release before editing and stop if one is).
Ownership: protected_validation_evidence.mjs, verify_project_hardening.mjs only if the rerun hook belongs there, a shared
helper exported from affected_tests.mjs (or lib/) for the flaky classification, plan/tools/ship_release.sh (filter only),
tests (test_engine_release_train.mjs or a new test_adopt_replay_flaky.mjs). No network, do NOT run a ship, do NOT write to the
live channel.
Acceptance (run all, report each): node --check changed files; bash -n plan/tools/ship_release.sh; new/updated tests;
test_rule_registry.mjs; test_architecture_regressions.mjs; `npm run test:affected -- --base HEAD` summary (say if git EPERM).
Report: ship 122 missReason root cause; rerun-alone design; what the adoption evidence records.
