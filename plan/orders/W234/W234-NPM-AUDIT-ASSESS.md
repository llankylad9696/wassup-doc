# Work order W234-NPM-AUDIT-ASSESS

Worker: gpt-6-luna. Work ONLY in `.worktrees/W234` (fresh at HEAD). ORDER = W234.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W231, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Task (backlog item 16; REPORT ONLY, no dependency changes)
Run `npm audit --json` (network allowed for the audit only). Assess each advisory: adm-zip and hono via HyperFrames, and direct undici. For each one, report reachability from our code paths, severity in our context, whether a non-forced upgrade exists, and the recommended action. No installs, no `npm audit fix`.

## Rules
- Never write the live channel `../channels/titanic-works` (read or copy only). No commits. Never print or persist secret values. Never change `.env`.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, and `node build/tools/test_execution_blueprint.mjs`. `affected_tests` may fail only on `test_pipeline_e2e_fixture.mjs`, if the pinned HyperFrames package is missing in the worktree; report it.
- No hardcoded episode ids.

End with exactly `W234-READY-TO-SHIP: yes` or `W234-READY-TO-SHIP: no`.
