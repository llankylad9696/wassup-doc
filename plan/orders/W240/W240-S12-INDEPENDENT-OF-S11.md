# Work order W240-S12-INDEPENDENT-OF-S11: S12 remote search waits for S11 for no reason

Worker: gpt-6-luna. Work ONLY in `.worktrees/W240` (fresh at HEAD). ORDER = W240.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W237, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Evidence
- Backlog items 1 and 25: S12 needs only the S09 media plan, config and provider health, but the blueprint orders it after S11. Remote search is network-bound and could overlap S10/S11 local work.
## Tasks
1. Read `PRODUCTION_EXECUTION_BLUEPRINT.md`, `production/EXECUTION_MAP.json` and the supervisor scheduling code. List the true inputs of S12 and of S10/S11.
2. Implement the dependency change through the blueprint resolver (no duplicated literals): S12 may start once its real inputs are valid, concurrently with S10/S11, with correct reuse/invalidation (an S11 change that does not affect S12 inputs must not invalidate S12).
3. Tests: execution blueprint, supervisor scheduling, resume audit with S12 complete before S11.

## Rules
- Never write the live channel (`../channels/*`), `.worktrees/ENG-rel`, or another lane worktree. No commits.
- Acceptance: focused tests, `node --check` on changed files, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`.
- End with exactly `W240-READY-TO-SHIP: yes` or `W240-READY-TO-SHIP: no`.
