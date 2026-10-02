# Work order W242-FAST-SHIP-3: finish the 20-minute ship (third pass)

Worker: gpt-6-luna. Work ONLY in `.worktrees/W242` (fresh at HEAD). ORDER = W242.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W237, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Context
- Read `plan/orders/W235/W235.report.md` and `plan/orders/W237/W237.report.md` (both not ready). Apply their diffs from `.worktrees/W235` and `.worktrees/W237` first if they apply.
- Measured today: preship 15 min, engine:release 14.5 min, stop/sync/adopt 3-4 min.
## Tasks
1. Close the remaining gaps listed in the W237 report. Preferred: preship and engine:release share one hash-bound test pass for the same tree (no test executed twice per ship), stress results reusable when the hash-bound evidence matches.
2. Same coverage, evidence and re-pin rules. Tests that pin the reuse.
3. Report a per-step before/after estimate from a dry run on the worktree.

## Rules
- Never write the live channel (`../channels/*`), `.worktrees/ENG-rel`, or another lane worktree. No commits.
- Acceptance: focused tests, `node --check` on changed files, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`.
- End with exactly `W242-READY-TO-SHIP: yes` or `W242-READY-TO-SHIP: no`.
