# W474 validate once across preship -> engine:release -> adopt: no test executes twice for one identity (director, 2026-10-10)

Kind: architecture

START FROM: W463 (memo/release-train speedups), W464 (content-bound traces, cross-tree reuse; 6f16271), W470
(externalInputs; 3b31a2a) — all merged. W471 (.worktrees/W471, NOT merged) adds longest-first ordering of serial lanes in
build/tools/affected_tests.mjs: copy its diff into your worktree first and keep it (its report: plan/orders/W471/W471.report.md:
git-heavy lane 21.3 min serial; test_engine_release_train 748 s alone). Ship 44 evidence: preship 62 min, engine:release >45 min.

Facts from .git/reuse_ledger.jsonl (last 3000 rows, director analysis 2026-10-10 21:50):
- outcomes: ran 677, hit 813. 137 "ran" rows had the SAME identitySha256 as that unit's previous row (pure waste). Top:
  test_affected_tests_pool 8, test_engine_release_train 6, test_architecture_regressions 5, test_autopilot_drain 5,
  test_p_supervisor 5, and ~10 more at 4.
- test_engine_release_train misses with missReason "truncated-output" -> never cacheable -> ran twice in ship 44 preship
  (20:04, 20:48: pool kill at its timeout, then serial rerun) and again in engine:release (21:33). ~37 min of one test.
- allowedEnvironment digest differs between contexts (4 values: 6da570d1, f72379d7, 4783f5c3, ed87e534); preship vs release
  appear to use different environment digests, defeating reuse of identical work across steps.
Do:
1. Explain each of the 137 same-identity reruns by code path (why a hit was not taken: uncacheable trace, record not
   published, step-scoped cache, ledger written but cache not, etc.). Fix each class at the root.
2. truncated-output: make large-output tests cacheable (store a bounded tail + full-output hash, or have the test print less).
   Never cache a failure as a pass.
3. Environment identity: hash only variables that can change behaviour, normalised identically in preship, engine:release
   and adopt; document the allowlist. Same tree + same inputs => same identity in all three steps.
4. Release: when preship passed on the exact engineTreeHash being released (VALIDATION_RECORDED preship identity), engine:release
   and adopt reuse those results (critical/all suites included) instead of re-executing. Keep fail-closed: any identity
   difference reruns.
5. test_engine_release_train (748 s): profile and cut (shared fixture repo, fewer git spawns/worktrees) without losing assertions;
   target < 300 s. Set its timeout from measured p95 so the pool never kills a passing run.
Files: build/tools/affected_tests.mjs, build/tools/lib/canonical_test_cache_inputs.mjs, build/tools/lib/test_input_trace.mjs,
build/tools/engine_release.mjs, build/tools/protected_validation_evidence.mjs, build/tools/lib/test_timeouts.mjs,
build/tools/lib/hardening_test_catalog.mjs, build/tools/lib/reuse_ledger.mjs, build/tools/test_engine_release_train.mjs,
build/tools/test_w471_pool_tail.mjs (from W471), build/tools/test_canonical_test_reuse.mjs, build/tools/test_w474_validate_once.mjs (new),
plan/tools/preship_check.sh ONLY if step 4 needs it (no other plan/ edits).
Acceptance (lane EPERM on git: if blocked, say so; the director runs them on host):
- node build/tools/test_w474_validate_once.mjs (same identity twice => second is a hit in every step; env normalisation; truncated output cacheable)
- node build/tools/test_w471_pool_tail.mjs
- node build/tools/test_canonical_test_reuse.mjs
- node build/tools/test_affected_tests_pool.mjs
- node build/tools/test_engine_release_train.mjs (report wall time before/after)
- node build/tools/test_w470_plan_inputs.mjs
Report: the 137-rerun classification table, fixes, projected preship/release wall time.
No commits. Work only in .worktrees/W474. Do not touch .worktrees/ENG-rel or the main checkout (ships 44/45 running).
