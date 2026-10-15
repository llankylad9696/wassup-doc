# W592 close-out: update test_w578 for the p05_pair.mjs split, then run the full acceptance yourself (sandbox now allows node/git)

Kind: complex

START FROM: the existing .worktrees/W592 worktree state (W592 + follow-up edits, uncommitted).
HISTORY: (read, do not redo) plan/orders/W592/report.md and report2.md. Pair production moved to build/tools/lib/p05_pair.mjs;
build/tools/test_w578_p05_judge_route.mjs still asserts pair code inside p05_checks.mjs and fails. Lanes now run in the ELEVATED
Windows sandbox (W595): spawning node, git and ffmpeg works; writes outside the worktree and network stay blocked. The EPERM
failures in your earlier reports are therefore gone - every acceptance command must now actually run.

Do:
1. Update test_w578_p05_judge_route.mjs so its source assertions read lib/p05_pair.mjs (same intent: production pair verdicts
   must come from the Haiku judge route; route drift throws ROUTE_DRIFT).
2. Run every acceptance command below for real and fix anything in your W592 ownership that fails.
Ownership: your W592 files + build/tools/test_w578_p05_judge_route.mjs. No network, no ship, no live channel.
Acceptance (run all, report each with its PASS/FAIL line): node --check every changed file; test_w578_p05_judge_route.mjs;
test_autopilot_drain.mjs; test_p05_demand.mjs; test_perf_invariants.mjs; test_p05_claude_judge.mjs; test_p05_batch_relevance.mjs;
plan/tools/test_director_watch.mjs; test_rule_registry.mjs; test_architecture_regressions.mjs; `npm run test:affected -- --base HEAD`
(paste its summary line).
