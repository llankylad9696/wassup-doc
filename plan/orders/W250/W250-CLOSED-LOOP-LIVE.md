# Work order W250-CLOSED-LOOP-LIVE: make the per-slice closed loop (review while searching) work end to end

Worker: gpt-6-luna. Work ONLY in `.worktrees/W250` (fresh at HEAD). ORDER = W250.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W249, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## The user's design (verbatim intent)
Search first-choice candidates first, review them, and widen only for beats that fail review. Per beat, all beats at once: slice, review, accept or deny; a denial immediately triggers a wider search for that beat only; leave room for the other thresholds (motion graphics etc.).

## State
- Video 1 runs with `build/runtime/pool_streaming.json` `s12ToS15StreamingEnabled:false` (batch path) because live consumers failed: "candidate [object Object] not found" (S14 strips on a stream shortlist with object ids), "candidate.recordUrl must be HTTPS ..." (pool_index), and stage-name collisions ("stage pool-s12-slice-index already has a fresh active run").
- Held fixes: `.tmp/held/W220.patch` (closed-loop consumers) and the W236 changes in `.worktrees/W236` (consumer failure degrades to batch, root fixes for both errors, checkpoint kept until S13 accepts, S12 reuse identity). Apply W220 then W236 (`git -C .worktrees/W236 diff --binary HEAD`), resolving conflicts.

## Tasks
1. Integrate both. Then run the full closed loop on a realistic fixture: a plan with at least 20 entities and 60 slots, stubbed providers with latency and about 1% failures, a stubbed reviewer that denies about 20% of tier-1 allocations. Prove: slices are reviewed while search continues; accepted allocations stop searching; denied allocations widen one coarse tier only; consumers never collide; a consumer failure degrades that slice only; the final batch and S13-S15 outputs are consistent (S13 accepts the batch).
2. Measure wall time vs the batch path on the same fixture.
3. Report what must be true before re-enabling streaming for the next episode.

## Rules
- Never write the live channel (`../channels/*`), `.worktrees/ENG-rel`, or another lane worktree (read `.worktrees/W236` only). No commits.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, `node build/tools/test_pool_slice_stream.mjs`, `node --test build/tools/tests/astra_recovery_policy.test.mjs engine/tests/pool_harvest.test.mjs engine/tests/pool_provider_preflight.test.mjs`.
- End with exactly `W250-READY-TO-SHIP: yes` or `W250-READY-TO-SHIP: no`.
