# Work order W93-AUTO-REPAIR — unattended engine self-repair loop (set-and-forget)

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna (lane). Work ONLY in `.worktrees/W93` (detached at the director's HEAD; node_modules and build/runtime/{tools,bin,venv-cv} are junctions — never delete through them). Do not edit the main checkout or ..\channels\*.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W93-AUTO-REPAIR" in the main checkout's .codex/control-packet.json, copied into this worktree; packet next_action authorizes every dispatched order; active EP001 engine delegation `build/runtime/build_delegation.json` present with protected-engineering-repair; architecture amendment .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260925_ARCHITECTURE_99ba175.json). User (verbatim, 2026-09-26): "You are the architecht with full authority to change anything or upgrade anything or fix anything ... I should be able to 'set and forget'". Protected (HARDCODED) edits authorized; you never re-pin. No git commits; do not edit the control packet. Offline only (tests use fakes).

## Problem
When a stage fails with an engine defect the supervisor writes a repair order (build/tools/lib/automatic_repair.mjs writeAutomaticRepairOrder → build/runtime/repair_queue + plan/orders/auto/*.md) and parks the job. `dispatchAutomaticRepair` exists but nothing calls it, so every engine defect waits for a human/director. A newer adopted release now retries a pending repair once (markRepairRetry), but nothing produces that release.

## Task — bounded, fail-closed loop
1. A repair runner (new tool, e.g. build/tools/auto_repair_runner.mjs, invoked by the autopilot watcher's slow re-check or a daily-maintenance hook — pick the smallest wiring) that, for each queue record in status `pending` with repairNumber <= maxRepairs:
   a. dispatches the order to a Codex Luna lane in a fresh isolated engine worktree (reuse `dispatchAutomaticRepair` and plan/tools/prepare_lane_worktree.sh semantics; Codex exec with gpt-6-luna, xhigh, workspace-write; Agent.Space Luna only when the shared marker .tmp/codex_quota_exhausted_until is live);
   b. requires a valid repair report (validateRepairReport) and a non-empty diff limited to engine-owned paths (lib/engine_tree.mjs isEngineOwnedPath) — never channel files, never gate-weakening (no edits to thresholds/policies unless the order names them);
   c. runs plan/tools/preship_check.sh with PRESHIP_ROOT=<that worktree> after committing the lane diff on a branch `auto-repair/<repairId>`; on pass, fast-forwards/cherry-picks onto the engine branch and runs `plan/tools/ship_release.sh <slug> <EP>` (it already runs preship + supervisor_probe and restarts the autopilot);
   d. records every outcome on the queue record (dispatched, report-invalid, preship-failed, shipped with engine tree hash) and never retries the same repairId more than maxRepairs; one repair in flight per engine repo (lock file).
2. Offline regression tests with injected spawn/lane/preship/ship fakes: pending → dispatched → shipped; invalid report stops; preship failure stops without shipping; channel-path diff rejected; lock prevents concurrent repairs; maxRepairs honored.
3. Register new files in lib/gate_integrity.mjs and build/config/affected_tests.json; node --check everything; run the affected tests.
Do not weaken any validator, gate, review threshold or rights/creative policy.

## Final message (<250 words)
Wiring point, files changed (`git -C .worktrees/W93 diff --stat`), tests + results, HARDCODED files changed, decisions for the director.

## Resume (director, 2026-09-27 00:05)
The previous session stopped itself mid-order ("I'm stopping now ... unless you authorize"). No stop was requested: the order above IS the authorization. Continue from the current worktree diff (auto_repair_runner.mjs and wiring already drafted): finish the implementation, add the offline regression tests listed in the Task, register files, run node --check and the affected tests, then write the final message. Do not stop for further authorization.
