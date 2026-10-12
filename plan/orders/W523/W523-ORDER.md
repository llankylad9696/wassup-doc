# W523 Wall clock: ship pipeline (preship 36 min, engine:release 20 min, adopt-release 21 min on ship 69)

Kind: diagnosis

START FROM: current HEAD. User standing rule: always reduce wall clock for the build AND for running many episodes; reuse every pass whose
input identity is unchanged (DECISIONS.md: reuse everywhere, validate once). Ship 69 (plan/orders/W449/ship69_runner.out) timings:
preship 15:12->15:48 (affected tests vs base = previous release), engine:release 15:49->16:09, adopt-release 16:11->16:31 (adopt replays
`verify_project_hardening.mjs --critical` in a temp replay copy, adopt-replay-*; see build/tools/protected_validation_evidence.mjs ~line 97
and lib/provider_qualification_release.mjs adopt-replay reuse ledger). Ship 70 timings will be in plan/orders/W449/ship70_runner.out.
build/tools/CLAUDE.md says adoption "reuses release suites without rerunning them" - verify whether that holds.

Do:
1. Measure (report section "Where the time goes"): per phase, which suites/tests run, which are reused (hit/miss with named reason from the
   reuse ledgers), and the top 15 slowest units with seconds. Use the existing logs/reports (build/runtime/engine_release_reports/, preship.log,
   reuse ledgers) before re-running anything.
2. Fix the largest avoidable costs, e.g. (only where the evidence shows a miss on unchanged identity): adopt replaying critical hardening that
   release already ran for the same engine tree hash; preship and release running the same suites back to back for the same tree; tests that are
   slow because of uncached git/tree-hash work (W520 added a persistent verified-release cache - reuse it); serial work that can run in parallel.
   No check may be weakened or skipped; reuse requires identical input identity (fail closed to re-run).
Ownership: plan/tools/ship_release.sh, plan/tools/preship_check.sh, build/tools/engine_release.mjs, build/tools/production_mode.mjs
(adopt-release path only), build/tools/protected_validation_evidence.mjs (replay path only), build/tools/affected_tests.mjs,
build/tools/verify_project_hardening.mjs (scheduling/parallelism only), lib/gate_integrity.mjs, tests. Do NOT run a ship or release.
Acceptance (run all, report each): node --check / bash -n on changed files; your tests; test_ship_release.mjs (plan/tools),
test_preship_reuse_ledger.mjs, test_ship_validate_once.mjs, test_adopt_replay_reuse.mjs, test_engine_release*.mjs (all matching),
test_architecture_regressions.mjs. Report expected before/after minutes per phase with the evidence.
Report header lists exact files changed. Commit naming W523 (if the sandbox blocks git, leave the diff and say so).
