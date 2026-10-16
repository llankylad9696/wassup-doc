# W604 Ship test reuse: no test may re-run on a ship unless its own real inputs changed (zero "candidate"-scope tests; slow tests cut)

Kind: complex

START FROM: current HEAD (e3e7f85 or later; W591 tracer journal is integrated as ed9007e - read plan/orders/W591/report2.md first).
HISTORY: (read, do not redo) User 2026-10-15 (verbatim): "why are pre relesase test taking 40 minutes according to your message
above that is unacceptable. We setup a system where it should only be redoing new tests all old test should be loaded from cache
and that goes for every single step ship, test etc in this agent why is it redoing the whoel prerelease test or preflight tests?"
Decisions rows "Validate once" (W450), "Reuse everywhere" (W454/W456), "Engine must not slow down with history (W593/W594)".
Measured, ship 131 preship 16:07-16:45 (38 min wall), from .git/canonical_test_results.json records in that window:
- 365 test runs, 157 test-minutes. 67 runs were cacheScope "candidate" (= UNTRACEABLE: identity bound to the whole engine tree,
  so they re-run on EVERY ship whatever changed) = 96 test-minutes, and they are the slowest tests:
  test_engine_release_train 1087 s (the critical path), test_provider_qualification_release 457 s,
  test_affected_tests_pool_runner 406 s, test_p_recovery_memo_currency 398 s / _closed 301 s / _inputs 266 s / base 254 s,
  test_provider_revalidation 258 s, test_w593_lineage_incremental 258 s, test_w358_p04_p06_real 234 s,
  test_affected_tests_pool 185 s, test_pool_slice_stream 144 s, test_provider_qualification_genesis 131 s (453 s alone under
  load), test_engine_release_train_units_* 67-108 s, test_reuse_guard_hardening 107 s, pool_first_w103_offline 100 s, ...
- trace-incomplete reasons seen in the ship-131 preship log: tool-cwd-in-root:git (17), trace-missing-child (20),
  tool-unrecognized-option:ffmpeg (10), input-changed-during-test (8), tool-unresolved-filter:ebur128 (6) / anoisesrc (5).
- 298 traced tests re-ran because a file in their traced closure changed (ship 131 changed core libs) - correct behaviour; out of
  scope here except where a test's closure is wider than what it exercises (report the top 10 widest closures, do not fix).

Do:
1. Make every candidate-scope test traceable or explicitly declared. For each trace-incomplete class, fix the tracer/parser so
   the input set is complete and sound (e.g. git invoked with cwd inside the root: record the git objects/paths it reads as
   @git inputs; ffmpeg/ffprobe options and lavfi filters (ebur128, anoisesrc, ...) recognised so their file inputs are known;
   a child that exits before flushing uses the W591 journal; input-changed-during-test: find which test mutates its own input
   and make it write to its temp dir). A test that genuinely cannot be traced goes on an explicit allowlist in
   lib/hardening_test_catalog.mjs with a one-line reason and its measured duration; the allowlist must be tiny (target <= 3).
2. Cut the slow tests that remain on every ship: test_engine_release_train (1087 s) and the p_recovery_memo family first.
   Same assertions, smaller fixtures/fewer git round-trips/shared setup; no assertion may be weakened or removed.
3. Prove it: a fixture engine change touching ONE library (e.g. a comment in build/tools/lib/llm_client.mjs) must re-run only
   tests whose traced closure contains that file, and zero candidate-scope tests. Report the count.
Ownership: build/tools/lib/test_input_trace.mjs and the tool-trace parsers it uses, build/tools/affected_tests.mjs (identity /
scope only), build/tools/lib/hardening_test_catalog.mjs, the slow test files listed above and their fixtures,
lib/gate_file_tiers.mjs + build/config/affected_tests.json for new files (keep their existing line endings),
build/config/rule_registry.json (one row: "ship-test-reuse-no-candidate-scope"). Do NOT touch production stage code
(p05_*, p0x stages, llm_client.mjs except as a read-only fixture target). No live channel, no ship.
Acceptance (run all, report each PASS/FAIL): node --check every changed file; every changed test alone; test_rule_registry;
test_architecture_regressions; test_canonical_test_reuse / test_affected_tests_pool / test_preship_single_pool UNDER
`npm run test:affected` (not standalone); `npm run test:affected -- --base HEAD` summary; then the exact preship selection twice
in a row (`node build/tools/affected_tests.mjs --preship --base <last released source commit> --head HEAD`): the second run must
reuse everything (report reused/ran counts and wall clock for both). Report: per-class fix, allowlist (name, reason, seconds),
before/after seconds for each slow test, candidate-scope count before/after, and item 3's re-run count.

RESUME (director 2026-10-15 23:40): the first run stopped at the Codex usage limit. This worktree already holds your partial diff - read `git diff` and `git status` first, keep what is correct, finish the remaining Do items, then run every Acceptance line. Do not restart from scratch.

RESUME 2 (director 2026-10-16 12:45): worktree rebased onto 32fec63 (W615-W620 + W618 + preship fixes); your partial diff is the
working-tree diff again - keep what is correct, finish the remaining Do items. Measured on the 12:09 ship preship: 74 candidate-scope runs
= 41.8 test-min; test_engine_release_train 658 s traced (flagged REUSE_DEFECT 1454 s). test_pool_slice_stream changed upstream in 32fec63
(per-tier slice expectation) - keep that. Skip the `npm run test:affected -- --base HEAD` summary line (the ship preship runs it); the
twice-in-a-row preship selection proof stays. Closure fan-out (archival_sources.mjs in 287 closures) is W622, not yours.
