# Work order W227-OMNIROUTE-AUTOSTART

Worker: gpt-6-luna. Work ONLY in `.worktrees/W227` (fresh at HEAD). ORDER = W227.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W223, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Problem (backlog item 12; the user requested it 2026-10-01: "make sure it is always started automatically when a video is running")
OmniRoute (local LLM routing gateway) must auto-start and pass a health check whenever a video runs.

## Tasks
- Find how OmniRoute is installed and started on this machine (read config and docs; do not change credentials or `.env`).
- Add an idempotent ensure-running plus health-check step to the autopilot watcher start, and to the stages that use OmniRoute routes. Use free-tier routes only, and never send production traffic beyond existing routes.
- Report what was found. If OmniRoute cannot be located, report exactly what is missing and change nothing.

## Rules
- Never write the live channel `../channels/titanic-works` (read or copy only). No network unless stated. No commits. Never print or persist secret values.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, and `node build/tools/affected_tests.mjs --base HEAD`.
- No hardcoded episode ids.

End with exactly `W227-READY-TO-SHIP: yes` or `W227-READY-TO-SHIP: no`.
