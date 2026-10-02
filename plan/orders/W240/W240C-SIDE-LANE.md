# Work order W240C-SIDE-LANE: one side slot for a network-bound stage alongside the main sequence

Worker: gpt-6-luna. Work ONLY in `.worktrees/W240`, keeping the W240 dependency changes. ORDER = W240C.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W246, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Narrow design (do this, not a general scheduler)
W240B found a general concurrent supervisor too large. Implement only this:
- Config `build/config/supervisor_side_lane.json`: `{schemaVersion:1, enabled:false, stages:["S12"]}` (list of network-bound stages allowed in the side slot).
- Each supervisor tick: the main boundary runs exactly as today. Additionally, if the side slot is free and a listed stage is NOT the main boundary, its blueprint dependencies are valid, and it is not complete/valid, start it in the side slot as its own stage-runner child with its own lease, heartbeat and journal record (reuse the existing per-stage machinery; the journal already supports multiple stage records).
- The main boundary never starts a stage that is running in the side slot; when the main sequence reaches it, it waits for (or adopts) the side result.
- Drain/stop stops both children. Crash/stale recovery of the side child uses the existing per-stage recovery path. The resume cursor reports both.
- Assert at startup that the side stage's evidence paths (execution map) do not overlap the main stages it can run beside.

## Tasks
1. Implement the above. Default `enabled:false`; set true in the test fixture only.
2. Tests: side S12 runs while main runs S10/S11; main waits/adopts at S12; drain stops both; side crash recovers without touching main; resume audit/cursor with two active stages; overlap assertion fails on an overlapping config.
3. For the stress suite: commit nothing, but run `node build/tools/test_autopilot_supervisor.mjs` five times in a loop and report results.
4. Report whether it is safe to set `enabled:true` for the next episode, with evidence.

## Rules
- Never write the live channel (`../channels/*`), `.worktrees/ENG-rel`, or another lane worktree. No commits.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, `node build/tools/test_autopilot_supervisor.mjs`, `node build/tools/test_resume_anytime.mjs`.
- End with exactly `W240C-READY-TO-SHIP: yes` or `W240C-READY-TO-SHIP: no`.
