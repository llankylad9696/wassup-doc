# Work order W244-SHADOW-RUN-TOOL: one command to dry-run upcoming stages on a faithful copy of the live channel

Worker: gpt-6-luna. Work ONLY in `.worktrees/W244` (fresh at HEAD). ORDER = W244.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W243, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Why
Today Video 1 lost hours to defects that a dry run of the next stage on a copy would have shown in minutes (S13 rejected two inconsistent S12 batches; adopt overflowed). Backlog item 8: earlier shadow runs (W204) hit false gate failures and a stale S12 because the copy did not carry the matching engine and gate state.

## Tasks
1. `plan/tools/shadow_run.mjs --channel <dir> --from S13 --to S16 [--network stub|live-readonly]`:
   - copies the channel's inputs/state needed for those stages to a temp dir (hardlink or copy-on-write where possible; skip media that can be re-fetched; the 300+ MB candidates.json is fine to copy);
   - overlays the engine tree the channel has adopted (from its release record), plus its gate manifest and gate_evidence, so gates validate exactly as live;
   - runs the stages through the normal stage runner in the copy with providers stubbed or read-only, never writing the live channel, never touching live leases/autopilot;
   - prints per-stage pass/fail with the first error line and wall time.
2. Prove it on a synthetic channel fixture in tests, and (read-only) on a copy of `../channels/titanic-works` for S13 only; report what happened.
3. Clean up the temp copy at exit (inside the scratch area only).

## Rules
- Never write the live channel (`../channels/*`), `.worktrees/ENG-rel`, or another lane worktree. No commits.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`.
- End with exactly `W244-READY-TO-SHIP: yes` or `W244-READY-TO-SHIP: no`.
