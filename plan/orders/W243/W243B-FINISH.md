# Work order W243B-FINISH: finish the S23-to-S24 chapter stream

Worker: gpt-6-luna. Work ONLY in `.worktrees/W243`, continuing your W243 changes. ORDER = W243B.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W243, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Tasks
1. `test_w07_e_s23_s26.mjs` fails because it pins the S23 producer to its HEAD blob. Find how this repo intends such pins to be updated when the producer legitimately changes (look for the pin source, a manifest or registry, and prior commits that changed pinned producers). Update the pin the sanctioned way; never delete or weaken the test.
2. Expected saving: read (read-only) the S23/S24 stage timings from `../channels/titanic-works` (stage journal, `build/runtime` timing ledgers, release timing records) or the engine's own timing fixtures. Estimate the 12-chapter overlap saving; if no real S23/S24 data exists, say so and give the formula.
3. Re-run all focused tests plus `node build/tools/verify_project_hardening.mjs --critical`.

## Rules
- Read the live channel only; never write it, `.worktrees/ENG-rel`, or another lane worktree. No commits.
- Acceptance: as W243.
- End with exactly `W243B-READY-TO-SHIP: yes` or `W243B-READY-TO-SHIP: no`.
