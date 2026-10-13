# W549 Preship reuse: every unchanged test is reused; the 15-minute critical-path test is split so it can be reused too

Kind: complex

START FROM: current HEAD (02c4367 or later).
HISTORY: (read, do not redo) W454 reuse-everywhere rule; W530/W530A affected pool (W530A's relaxation of trace completeness
stays REJECTED - an incomplete trace is never reusable); W538 (bc87a93) made tool-calling tests traceable: git query
allowlist, ffmpeg argument/filter/concat parsing, nested traces written to parent dirs, python/chrome left incomplete;
W539 single preship pool; W541 reuse audit (build/tools/lib/reuse_audit.mjs) classifies every rerun and prints
SHIP_REUSE_DEFECT; W547 (f8160ae, not yet on main) moves test temp under a runner-owned root .tmp/t/<run>/<test>.
User 2026-10-13: "why aren't preship tests reused just like the preflight and if there is a new ship or flight they should
only do those new ones and use the old results cached reuse should be everywhere where reuse can benefit our wall clock and
efficiency". DECISIONS W538 (never redo finished work) and W541 (no silent alternate paths).

Evidence (ship 99, plan/orders/W449/ship99_runner.out): 485 tests, 146 reused, 339 executed; SHIP_REUSE_AUDIT executed=343
explained=276 defects=67 (66 UNTRACEABLE, 1 OVERBROAD_IDENTITY). Wall 1118 s, critical path 914 s = ONE test,
build/tools/test_engine_release_train.mjs (utilisation 49%). UNTRACEABLE reason counts across the 66: tool-unresolved-filter 45
(ffmpeg filtergraph labels like [_bed_ducked__sfx_0_amix], ebur128), input-changed-during-test 29 (mostly the test's own
.tmp/t or engine/tests/.tmp scratch dirs listed/probed while it writes them), tool-cwd-in-root:git 22, trace-missing-child 19,
trace-foreign 14, tool-unrecognized-option 10 (ffmpeg), trace-missing-test-process 6, tool-root-arg 4, python untraced 2.

Do:
1. Tracer completeness for the classes above, never by relaxing: (a) ffmpeg filtergraph parser resolves internal link labels
   ([x]...[y]) as non-file tokens and knows ebur128/amix/sidechaincompress/etc. options; unknown options stay incomplete;
   (b) a test's own scratch (its runner-owned temp root, its mkdtemp dirs the tracer recorded as generated) is excluded from
   input-changed-during-test - a read of a dir the test itself created is not an input; (c) git invoked with cwd inside the
   repo for allowlisted read-only queries (rev-parse, status --porcelain of a fixture repo it created, log of fixture) is traced
   like the existing allowlist; (d) trace-missing-child / trace-missing-test-process / trace-foreign: find why children lose the
   trace env (spawn with explicit env objects that drop TQP_TEST_TRACE_*, detached children, workers) and propagate it; a
   child that still cannot be traced keeps the test non-reusable.
2. Critical path: test_engine_release_train.mjs (914 s) - split into independent unit files with their own traced inputs (the
   _units_* files show the pattern) so a change reruns only the affected unit; no unit above 120 s where splitting is possible.
   Report each unit's time and inputs.
3. Every test still non-reusable after this is listed in the report with its exact reason and the change that would make it
   reusable; nothing silently stays non-reusable.
4. Tests: one per tracer class fixed (fixture proves reuse now happens AND a real input change still reruns it); the split
   train units reproduce every assertion of the original.
Ownership: build/tools/lib/test_input_trace.mjs, build/tools/lib/canonical_test_cache_inputs.mjs, build/tools/affected_tests.mjs
(trace env propagation only), test_engine_release_train*.mjs, tests that spawn children without the trace env (env pass-through
only, no assertion changes), new tests. If W547 is on main when you start, build on it. No network. Do NOT run a ship.
Acceptance (run all, report each): node --check on changed files; new tests; test_w538_trace_tools.mjs;
test_canonical_test_reuse.mjs; test_affected_tests_pool.mjs; test_preship_single_pool.mjs; the split train units and the
original train assertions; test_rule_registry.mjs; test_architecture_regressions.mjs. Report header: files changed, projected
reusable count on ship-99's input set, and the new critical path.
