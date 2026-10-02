# Work order W229-W198-WALLCLOCK-BUDGETS

Worker: gpt-6-luna. Work ONLY in `.worktrees/W229` (fresh at HEAD). ORDER = W229.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W227, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Problem (backlog item 7)
W198 implemented S09-S30 wall-clock budgets (90 min total) and overrun timing alerts in `.worktrees/W198`, but they were never integrated. That worktree may be stale; read only.

## Tasks
- Port the useful parts onto current HEAD: per-stage budgets in config and overrun alerts in the supervisor and journal. Alerts must never fail a stage; they are signals only.
- Set realistic budgets from the actual Video 1 stage timings in `../channels/titanic-works/build/stage_journal.json` (read only).
- Report the budget table.

## Rules
- Never write the live channel `../channels/titanic-works` (read or copy only). No network unless stated. No commits. Never print or persist secret values.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, and `node build/tools/affected_tests.mjs --base HEAD`.
- No hardcoded episode ids.

End with exactly `W229-READY-TO-SHIP: yes` or `W229-READY-TO-SHIP: no`.
