# Work order W237-FAST-SHIP-2: finish W235 to reach a 20-minute ship

Worker: gpt-6-luna. Work ONLY in `.worktrees/W237` (fresh at HEAD). First apply the W235 changes from `.worktrees/W235` (`git -C .worktrees/W235 diff --binary HEAD`) and read `plan/orders/W235/W235.report.md`. Never touch the live channel or `.worktrees/ENG-rel`. No commits.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W235, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Tasks
1. Close the gaps W235's report lists as keeping the estimate above 20 minutes (stress suite, post-release phase, release startup/change-set 2 min, canonical-plan 2 min). Same coverage and evidence; less repetition and waiting.
2. Measure with a dry run on the worktree (engine:release in a temp clone is fine; no real ship). Report per-step before/after.
3. Tests pinning each reuse.

## Rules
- Do not weaken any suite, coverage, evidence or re-pin rule.
- Acceptance: as W235, plus the W235 tests.
- End with exactly `W237-READY-TO-SHIP: yes` or `W237-READY-TO-SHIP: no`.
