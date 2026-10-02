# Work order W244B-W103-OVERLAY: shadow S13 on titanic-works fails at the W103 gate

Worker: gpt-6-luna. Work ONLY in `.worktrees/W244`, continuing your W244 changes. ORDER = W244B.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W250, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Evidence
Your W244 run: titanic-works S13 on a copy failed after 74 s with "The current engine tree differs from the tree validated by W103; republish the gate."

## Tasks
1. Find how W103 binds to the engine tree (ship_release.sh publishes it before preship; see its W103 step). In the shadow copy, carry the W103 publication that matches the overlaid engine tree, or republish W103 inside the copy the same way the ship does. Never touch the live channel's W103 state.
2. Re-run titanic-works S13 on a copy (stub network). Report the first real stage result. If S12 output is mid-rerun or missing in the live channel, report that and run against the latest archived batch under `build/runtime/history_sourcing_invalidations/EP001/*/` instead.
3. Tests for the W103 overlay.

## Rules
- Read the live channel only. No commits. Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`.
- End with exactly `W244B-READY-TO-SHIP: yes` or `W244B-READY-TO-SHIP: no`.
