# W463 cut preship wall clock: slow tests + low cache reuse (director, 2026-10-10)

Kind: diagnosis

User hard rule: minimise wall clock; reuse cached results; never redo unchanged work. Evidence: ship 35 preship took
45 min and failed only on load timeouts. build/tools/test_p_recovery_memo.mjs takes ~287 s alone (96 s on 2026-10-09;
build/tools/lib/test_timeouts.mjs calls it fs-heavy, "census whole source trees per call") and failed exit=1 with 64 bytes
when pooled; build/tools/test_engine_release_train.mjs hit spawnSync ETIMEDOUT at its 900 s bound (476 s alone on
2026-10-09). Only 45/147 affected tests were reused (AFFECTED_TESTS_CACHE_SCOPES traced=114 input-closure=0 candidate=33
reused=traced-inputs:45) when the range changed essentially build/tools/lib/p_stage_runtime.mjs plus tests.

You are architect + implementer (Astra). Before running heavy tests, confirm no ship_release.sh / preship process is
running (ps / Get-CimInstance); if one is, wait for it rather than adding load.
1. Profile both tests (node --cpu-prof) and cut runtime without weakening any assertion (e.g. memoise per-process source
   census, share fixture repos/worktrees across cases, avoid repeated git spawns). Report before/after seconds.
2. Explain from the code why reuse was only 45/147 (traced input closures too wide? env drift? candidate scope?) and fix
   the cause in build/tools/affected_tests.mjs / its libs if it is over-invalidation; never accept stale results
   (identity must still change when real inputs change).
Files: build/tools/test_p_recovery_memo.mjs, build/tools/test_engine_release_train.mjs, build/tools/lib/p_recovery_resolver.mjs
(perf only), build/tools/affected_tests.mjs, build/tools/lib/test_timeouts.mjs, build/tools/test_affected_tests_pool.mjs,
build/tools/test_canonical_test_reuse.mjs. Do not touch plan/tools/ship_release.sh or plan/tools/preship_check.sh.
Acceptance:
- node build/tools/test_p_recovery_memo.mjs
- node build/tools/test_engine_release_train.mjs
- node build/tools/test_affected_tests_pool.mjs
- node build/tools/test_canonical_test_reuse.mjs
No commits; report timings and the reuse root cause.
