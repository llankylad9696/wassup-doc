# W471 preship serial tail: cut the single-lane tail of the hardening pool (director, 2026-10-10)

Kind: diagnosis

Problem: preship takes 40-60 min (ships 40, 42, 43, 44). Observed during ship 44 preship (2026-10-10 20:04-20:49): the
general pool had drained and only ONE test ran at a time (test_engine_release_train.mjs, started 20:04 and again 20:48),
CPU 24% on 12 cores. Cause candidates: build/tools/lib/hardening_test_catalog.mjs RESOURCE_BY_TEST puts 12 tests in one
"git-heavy" lane and test_p_recovery_memo in "fs-heavy"; build/tools/affected_tests.mjs poolMain (~l.710-740) runs each
non-general lane at concurrency 1 and the general lane at full concurrency, so the git-heavy lane becomes a long serial
tail; pool-timeout reruns (~l.697-702) rerun serially after the pool; test_engine_release_train itself may be slow.
Do NOT touch the running ship: no edits in the main checkout or .worktrees/ENG-rel; work only in .worktrees/W471.

Do:
1. Measure: per-test wall time for the git-heavy and fs-heavy lanes plus the slowest 15 general tests (run them in
   your worktree; the reuse ledger is .git/reuse_ledger.jsonl). Report the critical path: total preship wall time vs.
   the longest single lane.
2. Fix at the root, with the smallest safe change, picking from (justify the choice with the measurements):
   a. schedule the longest serial-lane tests FIRST (longest-processing-time order) so they overlap the general pool
      instead of trailing it; start serial lanes at t=0 alongside general;
   b. let git-heavy run at concurrency 2-3 if the timeouts that originally serialised it (W200, "timed out in the
      shared release pool") no longer reproduce, proven by running the lane at that concurrency 3 times clean;
   c. remove tests from git-heavy that no longer hash the engine tree via git ls-files (prove per test);
   d. speed up test_engine_release_train itself if it dominates (e.g. share one fixture repo, fewer git spawns), with
      no loss of assertions.
   Never drop a test, weaken an assertion, or raise a timeout to hide slowness.
3. Keep the pool-timeout rerun semantics and the mutation fallback intact.
Files: build/tools/affected_tests.mjs, build/tools/lib/hardening_test_catalog.mjs, build/tools/test_affected_tests_pool.mjs,
build/tools/test_engine_release_train.mjs (only for 2d), build/tools/test_w471_pool_tail.mjs (new: asserts serial-lane
tests start at pool start and are ordered longest-first using recorded durations).
Acceptance:
- node build/tools/test_w471_pool_tail.mjs
- node build/tools/test_affected_tests_pool.mjs
- node build/tools/test_engine_release_train.mjs
- node build/tools/test_canonical_test_reuse.mjs
- Report: measured before/after wall time of the git-heavy lane and the projected preship critical path.
No commits.
