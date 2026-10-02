# Work order W219-S12-COARSE-TIERS-LIVELOCK: S12 spins at 100% CPU with no writes, and its tiers are far too fine (about 100 per entity)

Worker: gpt-6-luna. Work ONLY in `.worktrees/W219`. It is already at HEAD with the uncommitted W218 changes applied: review gating that waits for the consumer's real result, scheduler idle recovery, and the debug dump. Build on them. Copy the live channel inputs (`../channels/titanic-works`: `build/`, `assets/history/_review/`, `production/jobs/`, `scripts/`) to a temp directory for reproduction, and stub the network the way W218 did. Never write the live channel. No commits.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W218, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Live evidence (engine 06d9e8f, 2026-10-02)
- `fetch_history_media.mjs --candidates` started at 01:44:59. It searched until 02:05 (554 completed, 6 failed), then ran at 100% of one core for 80 minutes or more: CPU 1027 s at 02:17 and 2576 s at 03:23; memory 480 MB; no file writes after 02:05:04; no TCP connections. The W215 run deadline (`runDeadlineMs` 3,600,000 ms from start) did not settle it by 03:23. The director killed it at 03:25.
- W218's stubbed full replay did not reproduce this. The difference is real network latency and real provider failures. Note the W215 pump calls `void deliverReadySlices([...jobsBySlice.keys()], ...)` on every pump, over all slices, and `wakeScheduler` re-queues the pump with `setTimeout(0)`. Suspect a CPU livelock: pump, deliver all slices, schedule, pump, with dispatch blocked by provider caps or tier state. The deadline check sits inside the same loop, which is starved by its own cost (14,112 jobs and thousands of slices per iteration).
- The W218 copy shows 14,112 jobs whose `plannerTier = providerRank*1000 + pass` (`media_pool_adapter.mjs` near line 228). That gives roughly 100 tiers per entity. With review gating (W218's 10-minute review wait per tier), widening would take hours.

## Tasks
1. **Coarse tiers (the primary fix).** Assign each job one of three tiers, from config (`build/config/provider_capabilities.json` or the existing sourcing policy, never hardcoded):
   - **Tier 1:** best-fit providers for the slot's content class (`providerTierRankFor` rank within the configured tier-1 cutoff, default rank ≤ 2) × first-choice queries (planner query stage/pass ≤ 2: literal/specific).
   - **Tier 2:** best-fit providers × remaining passes, plus other fitting providers × passes ≤ 2.
   - **Tier 3:** everything else.

   Request ids must stay stable (tier is not part of the request identity, as today), so completed jobs remain reusable. Report the job counts per tier on the copied live plan.
2. **No livelock, bounded per-event cost.** Deliver only the slices whose job state changed, using a dirty set, never all slices per pump. Wake the pump only when there is work, never with an unconditional `setTimeout(0)` loop. Check the run deadline on its own timer, so it always fires on time. Add a test where providers are capped or slow and thousands of slices exist: CPU per scheduler event must stay O(changed slices), measured with a budget.
3. **Reproduce the livelock** with live-like conditions on the copy: stubbed latency of 1-5 s, about 1% transport failures, provider caps from `provider_rate_limits.json`, and the real 14k job plan. Confirm it is gone. Report the scheduler CPU time and total wall time with tiered review gating on (simulate review passing about 85% of allocations at tier 1).
4. Keep W218's review gate: wait for the real consumer outcome, bounded by the configurable review wait. Widen only failing allocations, one coarse tier at a time.

## Rules
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, `node --test build/tools/tests/astra_recovery_policy.test.mjs engine/tests/pool_harvest.test.mjs engine/tests/pool_provider_preflight.test.mjs`, `node build/tools/test_pool_slice_stream.mjs`, and `node build/tools/test_provider_profiles.mjs`.
- No hardcoded episode ids or provider lists in code.
- End with exactly `W219-READY-TO-SHIP: yes` or `W219-READY-TO-SHIP: no`.
