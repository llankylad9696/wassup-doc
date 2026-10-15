# W591 Redo W579: a killed traced child still leaves a complete input trace, without breaking tests that run under the outer preship tracer

Kind: complex

START FROM: current HEAD (6a2fbc4 or later).
HISTORY: (read, do not redo) W579 commit a945d7a ("traced processes journal each new input before the operation runs; readers
materialize orphan journals, so a killed child still leaves a complete trace") was REVERTED in 6005aa3 after ship 126 preship
failed. Handoff plan/HANDOFF_CODEX_20261004.md UPDATE 322 records the failure verbatim: "W579 tracer journal breaks tests that run
under the outer preship tracer (journal reads/deletes become changed @external inputs; parent-dir journals add trace bodies).
Redo W579 later: materializeTraceJournals must use untraced fs captured before install(); parent-dir journals must not change
fixture trace counts; validate by running test_canonical_test_reuse / test_affected_tests_pool / test_preship_single_pool UNDER
`npm run test:affected`, not standalone." Why it matters (UPDATE 326 item 7): about 19 tests incl. test_engine_release_train
(~29 min) are UNTRACEABLE (a child killed before its exit flush leaves no trace), so they re-run on every ship; ship 129 preship
took 42 min. build/tools/lib/test_input_trace.mjs is the tracer (W454A preload; pathsOnly mode is also used by
lib/p_engine_rebind.mjs for P-stage code identity - keep that mode's behaviour and cost unchanged).

Do:
1. Re-apply the intent of a945d7a (read its diff: `git show a945d7a`) with the two defects fixed:
   a. Every fs call the tracer itself makes to write, read, list, materialize or delete journals uses the ORIGINAL fs functions
      captured before install() wraps them, so a test traced by an outer tracer never records the inner tracer's journal I/O as
      an input (no @external / probe / read entries for journal files, no input-changed-during-test reasons).
   b. Journal files live where an outer tracer never classifies them as test inputs or adds trace bodies (e.g. inside the
      TQP_TEST_TRACE_DIR the runner already owns, never a parent of the traced cwd); fixture trace counts in
      test_canonical_test_reuse / test_affected_tests_pool / test_preship_single_pool stay exactly as at HEAD.
2. Prove the original goal: a traced child killed by SIGKILL/taskkill after reading inputs still yields a complete trace that the
   runner accepts as traceable, and test_engine_release_train is no longer classified UNTRACEABLE by affected_tests.
3. Restore test_w579_trace_journal.mjs (from a945d7a) updated for the fixes; register it in lib/gate_file_tiers.mjs and
   build/config/affected_tests.json as a945d7a did (keep that file's CRLF line endings); restore its rule_registry.json row.
Ownership: build/tools/lib/test_input_trace.mjs, build/tools/affected_tests.mjs, build/tools/lib/p_engine_rebind.mjs (only if
a945d7a's change there is still needed), build/tools/test_w579_trace_journal.mjs, build/tools/lib/gate_file_tiers.mjs,
build/config/affected_tests.json, build/config/rule_registry.json. No network, do NOT run a ship, do NOT touch the live channel
(../channels/*).
Acceptance (run all, report each with its PASS/FAIL line):
- node --check every changed file
- node build/tools/test_w579_trace_journal.mjs
- node build/tools/test_rule_registry.mjs
- node build/tools/test_architecture_regressions.mjs
- `npm run test:affected -- --base HEAD -- build/tools/test_canonical_test_reuse.mjs build/tools/test_affected_tests_pool.mjs build/tools/test_preship_single_pool.mjs build/tools/test_w579_trace_journal.mjs`
  (these MUST run under the outer tracer, not standalone; say if git EPERM blocks it)
- a measured before/after: run test_engine_release_train.mjs once traced and show it now records a complete trace
  (traceComplete / not UNTRACEABLE), with its wall clock.
Report: the root cause of each ship-126 failure, the fix, the trace counts before/after for the three fixture tests, and the
test_engine_release_train trace classification before/after.
