# Work order W254-S12-MIDRUN-IDLE: S12 goes idle for 20+ minutes with thousands of jobs unfinished

Worker: gpt-6-luna. Work ONLY in `.worktrees/W254` (fresh at HEAD). ORDER = W254.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W253A, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Live evidence (release 207c843, 2026-10-02)
- `fetch_history_media.mjs --candidates` started 17:24:25. By about 18:00 it had 1,944 completed and 432 failed jobs (of about 14,112 planned). From 18:00 to 18:12+: completed stayed 1,944, failed rose by 1, zero TCP connections owned by the process, CPU about 13 s per minute, checkpoint rewritten every few minutes. It waits for the 1 h run deadline (about 18:24), which then marks the rest S12_RUN_DEADLINE_EXCEEDED.
- A copy of the checkpoint at the idle point: `.tmp/w254/pool_candidate_checkpoint.json` (note `providerCircuitBreakers`, `deferredJobs`, `failedJobs` codes). Rate limits: `build/config/provider_rate_limits.json`. Earlier lanes on this area: W215, W218 (idle stall), W219 (livelock), W233 (per-provider rate limits).
- Code: `build/tools/lib/media_pool_adapter.mjs` `harvestPoolFirst` (scheduler, tiers, circuit breakers, review gating, deferred eligibility).

## Tasks
1. From the checkpoint, explain why nothing is dispatched: are remaining jobs waiting on review gating (streaming is disabled on this channel via `build/runtime/pool_streaming.json`, so tiers should widen immediately), on circuit-broken/deprioritized providers, on per-provider rate-limit windows, or on deferred eligibility? Reproduce with a stubbed run seeded from this checkpoint.
2. Fix the root cause so an idle scheduler with unfinished work either dispatches, promotes, or settles at once with typed proofs; with streaming disabled, tier widening never waits for review. 10+ minutes of idle with work pending must be impossible (test with a budget).
3. Report the modelled completion for the Video 1 plan after the fix.

## Rules
- Never write the live channel, `.worktrees/ENG-rel`, or another lane worktree. No commits. Never remove or disable providers (user rule: fix, don't remove).
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, `node build/tools/test_pool_slice_stream.mjs`, `node --test build/tools/tests/astra_recovery_policy.test.mjs engine/tests/pool_harvest.test.mjs engine/tests/pool_provider_preflight.test.mjs`.
- End with exactly `W254-READY-TO-SHIP: yes` or `W254-READY-TO-SHIP: no`.
