# W565 Design: P-stage data-dependency DAG + multi-episode/multi-channel concurrent scheduler and queue

Kind: architecture

START FROM: current HEAD.
HISTORY: (read, do not redo) DECISIONS W565 (user verbatim 2026-10-14) and W558 (fused source-and-fill P04-P06 design:
plan/orders/W558/W558-DESIGN.md - build on it, do not redesign P04-P06), production/EXECUTION_MAP.json (P00..P13 strict chain:
each stage dependsOn the previous), PRODUCTION_EXECUTION_BLUEPRINT.md, autopilot.mjs + lib/autopilot_supervisor.mjs (jobs,
leases, stage owners, drain), stage_runner.mjs, stage_retry_store.mjs reuse, worker_orchestration.json resource classes,
provider/model rate limits, W528/W530/W538/W563 (speed locked by work-counter invariants), W90 (audio parallel was intended),
W210/W211 streaming per unit.

Deliver (design + read-only evidence, no production change):
1. plan/orders/W565/W565-DESIGN.md:
   a. For P05-P13, the REAL inputs of each stage and sub-unit (read each producer: which artifacts it reads). Produce the true
      dependency DAG and list what can start earlier or run concurrently (e.g. audio plan/music/ambience from P02/P03 while
      P04-P08 source visuals; chapter-level streaming of P10/P11 renders as each chapter locks; QA per chapter).
   b. How the map, gates, receipts, reuse identities and rebind table change so a DAG keeps every current guarantee
      (one mutation owner per artifact, typed receipts, resume after reboot, W563 invariants).
   c. Multi-episode / multi-channel: what today's supervisor allows (one job? per channel?), the shared budgets that must be
      global (Codex/Luna accounts, Gemini keys, provider rate limits, CPU/GPU render, disk), a fair scheduler + queue
      (priority, per-channel isolation, preemption, backpressure), and failure isolation (one episode's defect never stalls
      another).
   d. Migration in small shippable steps, each with measured wall-clock gain; tests and work-counter invariants per step.
2. build/tools/shadow_stage_dag.mjs (read-only): from EP001 timing ledgers/receipts, compute today's critical path vs the DAG
   critical path (projected minutes saved) and, for N=3 concurrent episodes on 2 channels, projected throughput under the
   shared budgets.
Ownership: only those two new files (+ gate_integrity/package registration only if architecture tests require). No production
change. No network. Do NOT run a ship.
Acceptance (run all, report each): node --check build/tools/shadow_stage_dag.mjs; run it on live EP001 (read-only) and paste
the summary; test_architecture_regressions.mjs. Report: key decisions, minutes saved per episode, concurrency limits, open
questions for the director.
