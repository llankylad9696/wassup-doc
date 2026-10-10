# W464 preship: reuse candidate-scoped tests and preship-suite steps across release trees (director, 2026-10-10)

Kind: architecture

User hard rule: everything that has not changed must be reused; minimise wall clock. Ship 40 preship (passed) still took
40 min: AFFECTED_TESTS_CACHE_SCOPES traced=206 candidate=55 reused=traced-inputs:203; HARDENING_SUMMARY mode=all
executions=400 totalSeconds=4324.75 with HARDENING_CACHE_SCOPES traced=326 candidate=74 reused=traced-inputs:203,
same-candidate:57; PRESHIP_REUSE_SUMMARY preship-suite hit 0 / ran 12 / miss 6. W463 (in .worktrees/W463, uncommitted,
merges after ship 40) found candidate-scoped tests cannot reuse across trees and fixed the traced limit=3.

You are architect + implementer (Astra). Build on the W463 worktree changes (copy its three changed files first).
1. From the code (build/tools/affected_tests.mjs, verify_project_hardening.mjs, canonical test cache libs,
   plan/tools/ship_validation_record.mjs), explain why candidate-scoped tests and preship-suite steps never reuse across
   release trees, then make them reuse safely: identity = exact content hashes of their real inputs (trace them, or a
   declared input closure), so any real input change still forces a run. No stale reuse; keep CACHE_ENV_DRIFT diagnostics.
2. Report the expected executed-test count for an engine change touching one lib file.
DO NOT run heavy suites while a ship_release.sh / preship / engine:release process is running (check first; wait).
Files: build/tools/affected_tests.mjs, build/tools/verify_project_hardening.mjs, build/tools/lib/canonical_test_cache*.mjs
(if present), build/tools/lib/test_input_trace.mjs, plan/tools/ship_validation_record.mjs, build/tools/test_affected_tests_pool.mjs,
build/tools/test_canonical_test_reuse.mjs, build/tools/lib/p_recovery_resolver.mjs + build/tools/test_engine_release_train.mjs
(W463 carry-over only). Do not touch plan/tools/ship_release.sh or preship_check.sh.
Acceptance:
- node build/tools/test_affected_tests_pool.mjs
- node build/tools/test_canonical_test_reuse.mjs
- node build/tools/test_p_recovery_memo.mjs
No commits.
