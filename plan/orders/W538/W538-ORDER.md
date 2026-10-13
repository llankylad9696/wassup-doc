# W538 Test reuse: make the 68 "trace-incomplete" tests reusable when their inputs are unchanged

Kind: complex

START FROM: current HEAD (ship 97 adopted 4e68e70). HISTORY (do not redo or repeat): W454A (0be962f) built the tracer and
cross-tree test reuse; W523 (3f8453c) made identity proof fast (575 s -> 17 s) and stress/adopt reuse; W530A (5dc665d) proposed
skipping trace-missing-test-process when a node --test child exists - the director REJECTED that hunk (handoff UPDATE 290)
because the runner process's own reads were then unbound. The sound fix (item 5) records the runner's and children's reads;
never mark a trace complete by ignoring a process. The same tracer feeds P-stage code identity (build/tools/lib/p_engine_rebind.mjs
identityUnsafeReasons treats tool-cwd-in-root:git as commit-sensitive), so git completeness also helps production reuse; keep
that consumer's tests passing. Read first: plan/orders/W538/ship97_preship.log (the ship 97 preship
log: CACHE_TRACE_INCOMPLETE lines, RERUN_REASON lines, HARDENING_TIMINGS_SLOWEST_FIRST), build/tools/lib/test_input_trace.mjs
(prepare(): the tool-cwd-in-root / tool-root-arg / nested-trace reasons), build/tools/lib/canonical_test_cache_inputs.mjs
(isTraceableGitQuery, encodeTraceInput, testInputDigest), and the trace evaluation in build/tools/affected_tests.mjs (~lines
420-460: trace-missing-test-process, trace-missing-child, input-changed-during-test, outside-read).

User rule W538 (2026-10-13, DECISIONS): never redo finished work whose inputs did not change; after a fix only the changed or
failed part re-runs. Today 68 tests can NEVER be reused because their trace is marked incomplete, so every ship re-runs them
(ship 97: astra_recovery_policy 450 s, control_plane_writer 383 s, w07_a 240 s, w07_d 195 s, temporal_frame_packet 155 s,
w07_e 147+122 s, vo_master 103 s, ...; ~11 min of preship wall clock plus most of the affected phase). Reason tally in ship 97:
tool-cwd-in-root 46 (git, ffmpeg, ffprobe, python/py, chrome-headless-shell), nested-trace 12, input-changed-during-test 7,
trace-missing-child 5, trace-missing-test-process 4, tool-root-arg 4, input-changed-before-publication 4, outside-read 2.

Do (soundness first: a test may be reused only when every file it could have read is bound into its identity):
1. tool-cwd-in-root for media tools (ffmpeg, ffprobe, chrome-headless-shell): a working directory inside the root is not
   itself an input; the inputs are the resolved argument paths (already noted). Make it complete when every input the tool
   can read is bound: file args, plus file references inside filter / concat / lut / subtitles / movie arguments and
   concat list files (parse them and note the referenced paths; if a reference cannot be resolved, stay incomplete with a
   named reason). Chrome: bind the served/opened URL or file args the same way.
2. tool-cwd-in-root:git: find which git commands these tests actually run (instrument once, record argv per test in the
   report). Extend isTraceableGitQuery + the @git input digest to cover the read-only queries they use (rev-parse,
   ls-files, status --porcelain, diff --name-only, log -1, show HEAD:path, cat-file) with the digest bound to exactly what the
   query reads (HEAD commit, index, the listed paths). Mutating git commands stay incomplete.
3. python/py: a script argument binds the script plus its local imports (the directory of the script's package as a
   tree input); -c / -m stay incomplete.
4. nested-trace (tests of the test runner/release train): merge the inner trace into the outer one instead of giving up,
   or give the inner run its own dir and fold its inputs into the parent; the parent is complete when every child trace is.
5. trace-missing-test-process / trace-missing-child / trace-missing-test-runner-child (*.test.mjs under node --test):
   make the preload reach the node:test child processes so their reads are recorded.
6. input-changed-during-test: name which file changed per test in the report; if it is a file the test itself writes in
   the repo, that is a test hygiene bug — list them, do not mask them.
Never widen reuse by ignoring a read. Every new completeness path needs a negative test (changing a bound input forces a
re-run).
Ownership: build/tools/lib/test_input_trace.mjs, build/tools/lib/canonical_test_cache_inputs.mjs, the trace-evaluation part
of build/tools/affected_tests.mjs, new tests. Do NOT edit plan/tools/preship_check.sh or build/tools/verify_project_hardening.mjs
(W539 owns those). No network. Do NOT run a ship.
Acceptance (run all, report each): node --check on changed files; new tests; test_canonical_test_reuse.mjs;
test_reuse_guard_hardening.mjs; test_reuse_identity.mjs; test_reuse_ledger.mjs; test_affected_tests_pool.mjs;
test_affected_tests_pool_runner.mjs; test_preship_test_requirement.mjs; test_rule_registry.mjs; then run
`node build/tools/affected_tests.mjs --list-trace-status` (or the nearest existing way) over the 68 tests named in
ship97_preship.log and report, per test, complete yes/no and the remaining reason. Report header lists exact files changed.
