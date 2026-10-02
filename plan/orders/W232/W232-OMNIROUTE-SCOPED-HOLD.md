# Work order W232-OMNIROUTE-SCOPED-HOLD

Worker: gpt-6-luna. Work ONLY in `.worktrees/W232` (fresh at HEAD). ORDER = W232.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W231, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Task
Apply the director-held patch `../../.tmp/held/W227.patch` (OmniRoute auto-start plus health check in `build/tools/autopilot.mjs`) in your worktree, then change one behaviour. A failed OmniRoute health check must hold ONLY a pass whose next stage actually uses an OmniRoute route; resolve that from the route config, not a hardcoded stage list. Every other pass proceeds, with a warning in the status output. Keep the auto-start and its tests, and add a test for the scoped hold.

## Rules
- Never write the live channel `../channels/titanic-works` (read or copy only). No commits. Never print or persist secret values. Never change `.env`.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, and `node build/tools/test_execution_blueprint.mjs`. `affected_tests` may fail only on `test_pipeline_e2e_fixture.mjs`, if the pinned HyperFrames package is missing in the worktree; report it.
- No hardcoded episode ids.

End with exactly `W232-READY-TO-SHIP: yes` or `W232-READY-TO-SHIP: no`.
