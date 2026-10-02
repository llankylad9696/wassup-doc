# Work order W218-S12-IDLE-STALL: the live S12 sits idle (0 CPU, no sockets, no writes) after about 20 minutes of searching

Worker: gpt-6-luna. Work ONLY in `.worktrees/W218` (fresh at HEAD). ORDER = W218. Copy the live channel inputs (`../channels/titanic-works`: `build/`, `assets/history/_review/`, `production/jobs/`, `scripts/`) into a temp directory and run the S12 entrypoint against the copy, with network stubbed: replay recorded results from the copied checkpoint, and give unrecorded queries a deterministic fake with small latency. Never write the live channel. No commits.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W217, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Live evidence (engine 06d9e8f, which includes W215; 2026-10-02)
- `fetch_history_media.mjs --candidates` started at 01:44:59. It reused 443 jobs and searched until about 02:05: 554 completed, 6 failed (pixabay `PROVIDER_TRANSFER_FAILED`), 0 deferred, 0 early-stopped, 246 sealed and delivered slices.
- From 02:05 to 02:18 or later: 0 CPU change, 0 established TCP connections, no file writes, and the process stays alive. Probably only the W215 `deadlineTimer` (runDeadlineMs, 1 h) keeps it alive; at about 02:45 the deadline will mark all unfinished jobs `S12_RUN_DEADLINE_EXCEEDED`.
- stderr showed `S12 sealed-slice consumer setup failed; continuing with batch fallback: ENOENT ... stream.json`. The director has fixed that at HEAD: `readJson` threw on a missing file. So that run used batch fallback, where `onSliceSealed` returns `undefined` at once.
- Scheduler code: `build/tools/lib/media_pool_adapter.mjs` `harvestPoolFirst` (W215 minified block around lines 1150-1170: `promoteTerminalTiers`, `pump`, `wakeScheduler`, `failOutstanding`; `deliverReadySlices` and `consumerPending` around lines 1085-1100).

## Tasks
1. **Reproduce the idle state on the copy.** Add a debug-only, env-gated scheduler state dump, emitted when the scheduler has been idle for 30 s:
   - counts per `pendingState` value;
   - `pendingCount`, `active`, `consumerPending.size`, `submittedSlices.size`;
   - `activeTierBySlice` entries whose jobs are all waiting-tier;
   - the reason each stuck group is not promoted.
2. **Find the exact stuck condition and fix it.** Requirements:
   - an idle scheduler with unfinished work must immediately either dispatch, promote, or settle with a typed reason; it must never wait for the run deadline;
   - add a regression test from the reproduced state.
3. **Review gating with a detached consumer.** When the streaming consumer is enabled, `onSliceSealed` returns `undefined` right after enqueueing, so `advanceSliceTier` widens at once and tiers never actually wait for review. Make the gate wait for the consumer's real review outcome, which sets `stoppedAllocations`, bounded by a configurable review wait (default 10 minutes per slice). When it times out, widen. Batch fallback (no consumer) widens immediately.
4. **Report:** before and after behaviour on the copy, the total wall time of a full S12 run on the copy with the stubbed network, and job counts by tier.

## Rules
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, `node --test build/tools/tests/astra_recovery_policy.test.mjs engine/tests/pool_harvest.test.mjs engine/tests/pool_provider_preflight.test.mjs`, and `node build/tools/test_pool_slice_stream.mjs`.
- No hardcoded episode ids.
- End with exactly `W218-READY-TO-SHIP: yes` or `W218-READY-TO-SHIP: no`.
