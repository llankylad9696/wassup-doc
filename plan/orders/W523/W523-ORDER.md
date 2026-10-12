# W523 Wall clock: ship pipeline (ship 69 = 80 min: preship 36, engine:release 20, adopt-release 21). Target: a one-file fix ships in <= 12 min.

Kind: implementation (pre-diagnosed by the director; run 1 was stopped and its partial diff is saved)

START FROM: current HEAD, then `git apply plan/orders/W523/W523.partial.patch` (your own run-1 work: engine_release.mjs recordedSuiteResult
accepts cross-tree reused PASS rows bound by reusedResult.resultSha256; protected_validation_evidence.mjs reuse miss reasons + replay checkout
at the release sourceCommit). Keep it if your tests agree; run-1 log is plan/orders/W523/W523.run1.log.
User standing HARD RULE (2026-10-12): nothing that did not change is ever redone; only the changed/failed unit re-runs; every phase must be
the fastest possible with caches that persist across processes, ships and episodes. No check may be weakened; reuse requires identical input
identity, fail closed to re-run.

Measured facts (director, 2026-10-12):
1. Ship 69 release report (.worktrees/ENG-rel/build/runtime/engine_release_reports/7be1ce18....json, suites[].startedAt/durationMs):
   release start 13:49:12Z -> first suite 13:54:30Z (5.3 min of pre-suite work, unexplained: find it);
   critical 81 s with executions=0 reused=43; all 466 s (7.8 min) with executions=0 reused=438; stress 346 s, executions=50 reused=0.
   So ~9 min of release is spent PROVING reuse, not running tests.
2. Cause of (1): canonicalTestInputIdentity (build/tools/affected_tests.mjs ~line 181) costs 1.6-3 s PER TEST on this machine
   (first call 45 s), measured by calling it for 25 tests in the main checkout. Per test it: re-walks build/config, build/schemas,
   build/contracts, build/fixtures (addInputFiles, no memo); re-runs the literal-path regex over every closure file; re-reads every visited
   file with uncached fs.readFileSync for sourceText; statSyncs every input file again. With 438 tests that is 8-15 min, and it is paid
   again in preship (VALIDATION_RECORDED step recomputes canonicalTestEvidence for critical+all after running them), in release, and in adopt.
   Fix: per-process memo of the directory listings and per-file literal-path targets and source text (the function already assumes a clean
   committed tree, see the comment above isFileMemo); compute the shared input set (config/schemas/contracts/fixtures + TEST_HARNESS_INPUTS)
   and its file hashes ONCE per process; consider `git ls-files -s` blob oids for tracked-clean files as the file-content key to skip
   re-hashing (only if identities stay byte-for-byte equivalent or you migrate cache records safely). Persist the per-tree identity table
   (keyed by engine tree hash + identity-code digest) under build/runtime so preship, release and adopt in different processes reuse it.
   Target: identity for all 438 tests < 30 s cold, < 3 s warm.
3. Stress (5 serial rounds x 10 tests, round wall ~= slowest test test_p_supervisor ~65 s) re-runs every release even when none of the 10
   stress tests' input identities changed. Reuse stress per test by input identity (a stress PASS for identical identity is reused; any
   changed test re-stresses all its rounds); run rounds concurrently where the tests are isolation-safe. Also the slowest unit
   test_p_supervisor.mjs is CACHE_TRACE_INCOMPLETE (reasons=tool-cwd-in-root:git) so it can never reuse - fix its trace or scope.
4. Adopt-release 21 min = critical replay in adopt-replay-* (your run-1 found why). After your fix adopt must reuse when the release record
   proves the same engine tree + input bytes; measure it.
5. Preship 36 min: affected tests + `verify_project_hardening.mjs --all` + evidence recompute. Find which part dominates (the --all run
   should be nearly all reuse) and remove repeated identity work (point 2). Release then re-verifies the same identities: pass the
   preship-computed identity table forward instead of recomputing when the tree hash is identical.

Do: implement 2 (largest), 3, 4, 5 and find the 5.3 min pre-suite cost in engine_release (report it, fix if it is repeated work).
Report section "Where the time goes" with before/after seconds per phase measured by you (time the identity table for all 438 tests
before and after; time recordedSuiteResult for critical/all with a populated cache if available in your worktree, else explain).
Ownership: plan/tools/ship_release.sh, plan/tools/preship_check.sh, build/tools/engine_release.mjs, build/tools/production_mode.mjs
(adopt-release path only), build/tools/protected_validation_evidence.mjs, build/tools/affected_tests.mjs, build/tools/verify_project_hardening.mjs
(scheduling/parallelism/stress reuse), build/tools/lib/hardening_test_catalog.mjs, build/tools/test_p_supervisor.mjs (trace only),
lib/gate_integrity.mjs, tests. Do NOT run a ship or release.
Acceptance (run all, report each): node --check / bash -n on changed files; your tests (include a test proving identities are byte-identical
before/after the memo for a sample of tests, and one proving a changed input file still changes the identity); test_ship_release.mjs (plan/tools),
test_preship_reuse_ledger.mjs, test_ship_validate_once.mjs, test_adopt_replay_reuse.mjs, test_engine_release*.mjs (all matching),
test_affected_tests*.mjs (all matching), test_architecture_regressions.mjs.
Report header lists exact files changed. Commit naming W523 (if the sandbox blocks git, leave the diff and say so).
