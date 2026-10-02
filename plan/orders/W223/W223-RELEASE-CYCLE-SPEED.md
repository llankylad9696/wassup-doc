# Work order W223-RELEASE-CYCLE-SPEED

Worker: gpt-6-luna. Work ONLY in `.worktrees/W223` (fresh at HEAD). ORDER = W223.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W219, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Problem (backlog items 5, 28 and 29)
Each ship takes 25-40 min: preship about 7, `engine:release` about 12-20 (the protected "all" hardening suite, about 1,800 s of test time), and sync/adopt about 6. Several ships failed on checks the director had already run by hand.

## Tasks
1. Profile the protected suites with the timing reports in `build/runtime/engine_release_reports/` and the HARDENING_SUMMARY lines. List the 20 slowest tests and propose safe speedups: parallelism, shared fixtures, splitting serial git-heavy tests. Implement only the safe ones.
2. In `plan/tools/ship_release.sh`, `if (... | tail -1)` hides adopt failures because the exit status is from tail. Fix it with pipefail or by checking the output.
3. Have preship run the exact protected suites the release runs (or a provably equal subset), so a release never fails on something preship passed.
4. Report: before and after estimated ship time.

## Rules
- Never write the live channel `../channels/titanic-works`; read it only, or copy it into a temp directory. No network unless stated. No commits.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, and `node build/tools/affected_tests.mjs --base HEAD` (report pre-existing failures separately; `engine/tests/youtube_excerpt_pool_pipeline.test.mjs` is known pre-existing).
- No hardcoded episode ids. Ready-to-ship work must not change any production behaviour beyond the order scope.

End with exactly `W223-READY-TO-SHIP: yes` or `W223-READY-TO-SHIP: no`.
