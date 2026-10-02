# Work order W243-S23-S24-CHAPTER-STREAM: S24 waits for every S23 chapter before starting

Worker: gpt-6-luna. Work ONLY in `.worktrees/W243` (fresh at HEAD). ORDER = W243.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W242, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Context
- Backlog item 23 (W211 rank 4): after the S22 lock, S23 produces per-chapter outputs and S24 consumes them, but S24 starts only when every chapter is done. Read `PRODUCTION_EXECUTION_BLUEPRINT.md`, `production/EXECUTION_MAP.json` and the S23/S24 tools to confirm the exact units.
- Renders use the GPU; keep the GPU semaphore narrow (one GPU render at a time unless config says otherwise). HyperFrames renders always pass `--gpu`.

## Tasks
1. Stream per chapter: when chapter N's S23 output is sealed and valid, S24 work for chapter N may start while S23 continues on chapter N+1, within resource-class limits (GPU vs CPU vs network).
2. Reuse/resume: a sealed chapter is reused by identity; a crash mid-stream resumes without redoing sealed chapters. Final S24 output is identical to the batch path.
3. Tests: streaming order, resume after a mid-stream kill, identical final artifacts on a fixture, GPU semaphore never exceeded.
4. Report the expected wall-clock saving for a 12-chapter video from existing timing data.

## Rules
- Never write the live channel (`../channels/*`), `.worktrees/ENG-rel`, or another lane worktree. No commits.
- Acceptance: focused tests, `node --check` on changed files, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`.
- End with exactly `W243-READY-TO-SHIP: yes` or `W243-READY-TO-SHIP: no`.
