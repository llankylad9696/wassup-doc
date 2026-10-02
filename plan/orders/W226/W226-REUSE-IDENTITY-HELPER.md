# Work order W226-REUSE-IDENTITY-HELPER

Worker: gpt-6-luna. Work ONLY in `.worktrees/W226` (fresh at HEAD). ORDER = W226.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W223, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Problem (backlog item 14; memory: reuse identity HARD RULE)
W197 died before finishing; partial work may exist in `.worktrees/W197`, if present (read only). Rule: every reuse path must be bound to engine, route, config and inputs through one helper.

## Tasks
- Inventory the reuse/caching paths in `build/tools` (checkpoints, cached plans, stage reuse, S12 completed-job reuse, slice outcome reuse, task_cache).
- Provide one shared identity helper in `build/tools/lib/` and migrate the paths that still use ad-hoc identities.
- Add a rule registry entry and a static test that fails when a new reuse path skips the helper.
- Do not change the identity values of existing completed work unless it is unsafe (report any case).

## Rules
- Never write the live channel `../channels/titanic-works` (read or copy only). No network unless stated. No commits. Never print or persist secret values.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, and `node build/tools/affected_tests.mjs --base HEAD`.
- No hardcoded episode ids.

End with exactly `W226-READY-TO-SHIP: yes` or `W226-READY-TO-SHIP: no`.
