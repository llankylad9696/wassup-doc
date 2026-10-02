# Work order W240B-SUPERVISOR-READY-STAGES: the supervisor only advances the earliest incomplete stage

Worker: gpt-6-luna. Work ONLY in `.worktrees/W240`, continuing your W240 changes (keep them). ORDER = W240B.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W243, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Context
Your W240 report: S12 now depends on S09 and a fresh S08, but "the supervisor still advances from the earliest incomplete stage, so it cannot actually dispatch S12 alongside S10/S11".

## Tasks
1. Supervisor dispatches every stage whose blueprint dependencies are satisfied, up to per-resource-class limits read from config (network, local CPU, GPU, creative-model quota; GPU = 1). Minimum target: S12 (network) runs concurrently with S10/S11 (local).
2. Each concurrent stage has its own lease, heartbeat and journal entry; stop/drain, crash recovery, stale-lease recovery and the resume cursor all handle more than one active stage. No two stages write the same file (assert from the execution map's evidence paths).
3. Tests: concurrent dispatch of S12 with S10/S11; drain stops both; crash of one recovers without killing the other; resume cursor with two active stages; stress run (the supervisor/lease suites) passes.
4. Keep it behind a config flag defaulting to ON only if all of the above pass; otherwise default OFF and say why.

## Rules
- Never write the live channel (`../channels/*`), `.worktrees/ENG-rel`, or another lane worktree. No commits.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, `node build/tools/test_autopilot_supervisor.mjs`, `node build/tools/verify_project_hardening.mjs --stress` if feasible.
- End with exactly `W240B-READY-TO-SHIP: yes` or `W240B-READY-TO-SHIP: no`.
