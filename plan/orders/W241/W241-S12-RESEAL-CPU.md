# Work order W241-S12-RESEAL-CPU: S12 slice re-seal costs about 5 s of CPU per slice

Worker: gpt-6-luna. Work ONLY in `.worktrees/W241` (fresh at HEAD). ORDER = W241.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W237, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Evidence
- Backlog item 27: sealing/delivering a pool slice is CPU-bound at about 5 s per slice (hundreds of slices per run). Code: `build/tools/lib/media_pool_adapter.mjs` (createPoolSlices, seal/re-seal, computePoolHash, hashCanonical).
## Tasks
1. Build a synthetic large fixture (about 100 entities, 400 slots, 30k candidates) and profile with `node --cpu-prof`. Report top self-time functions.
2. Remove the dominant costs without changing any hash, identity or proof output (byte-identical batch and slices on the fixture before/after; add that as a test).
3. Report before/after per-slice time; add a budget test.

## Rules
- Never write the live channel (`../channels/*`), `.worktrees/ENG-rel`, or another lane worktree. No commits.
- Acceptance: focused tests, `node --check` on changed files, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`.
- End with exactly `W241-READY-TO-SHIP: yes` or `W241-READY-TO-SHIP: no`.
