# W591 close-out: run the full acceptance for real (sandbox now allows node/git) and fix what fails

Kind: complex

START FROM: the existing .worktrees/W591 worktree state (your uncommitted W591 tracer-journal edits on HEAD 6a2fbc4 or later).
HISTORY: (read, do not redo) plan/orders/W591/W591-ORDER.md and your report plan/orders/W591/report.md: the edits are done but
test_w579_trace_journal.mjs, `npm run test:affected` and the traced test_engine_release_train run all failed with EPERM because
the lane sandbox could not spawn node/git. Lanes now run in the ELEVATED Windows sandbox (W595, provisioned on every Codex home):
spawning node, git and ffmpeg works; writes outside the worktree and network stay blocked. Ship 130 preship (2026-10-15) again
reported test_engine_release_train UNTRACEABLE (3366 s) - that is the number this order must bring down.

Do: run every acceptance command of W591-ORDER.md for real; fix anything inside the W591 ownership that fails; in particular prove
the three fixture tests (test_canonical_test_reuse, test_affected_tests_pool, test_preship_single_pool) keep their trace counts
when run UNDER `npm run test:affected`, and that a traced test_engine_release_train now yields a complete (traceable) trace.
Ownership: unchanged from W591-ORDER.md. No network, no ship, no live channel.
Acceptance (run all, report each with its PASS/FAIL line): exactly the Acceptance list of W591-ORDER.md, plus the trace
classification of test_engine_release_train before/after and its wall clock.
