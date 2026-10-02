# Work order W236-S12-CONSUMER-FAILURE-DEGRADES: one failed slice consumer fails the whole S12 harvest

Worker: gpt-6-luna. Work ONLY in `.worktrees/W236` (fresh at HEAD; apply `.tmp/held/W220*.patch` first if it applies cleanly and say so). Never write the live channel. No commits.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W235, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Live evidence (2026-10-02, release 6afd29e)
- S12 ran 12:30-13:41, hit its 1 h run deadline (2,542 jobs complete, 11,570 with S12_RUN_DEADLINE_EXCEEDED proofs), then threw "pool-first S12 acquisition did not complete its required provider/pass matrix" (S12_POOL_HARVEST_FAILED). Cause: `build/tools/lib/media_pool_adapter.mjs` around line 1619 returns status failed whenever `sliceConsumerFailures.size` > 0. The consumers failed with "candidate [object Object] not found" (fetch_history_media.mjs:2346, S14 strips on a stream shortlist whose ids are objects) and "candidate.recordUrl must be HTTPS and must not contain userinfo, a query, or a fragment" (lib/pool_index.mjs:53).
- The code and manifest call this path "batch fallback", but it is fatal. An hour of searching produced no batch.
- The checkpoint is deleted at publish, so any batch defect found by S13 forces a full re-search.

## Tasks
1. A slice-consumer failure must degrade that slice to the batch S13-S15 path (recorded in the stream manifest with the typed reason) and never fail the harvest. Add a regression test.
2. Fix both consumer errors at the root: stream shortlist ids are strings; recordUrl normalisation or a typed per-candidate rejection (one bad candidate never fails a slice). Tests from the live shapes.
3. Keep `pool_candidate_checkpoint.json` after publish until S13 accepts the batch (then delete as today). Test.
4. Engine changes that alter S12 output must change the S12 reuse identity, so a release re-publishes without manual invalidation (coordinate with the shared reuse-identity helper if present; otherwise bind S12 reuse to the hash of media_pool_adapter.mjs + fetch_history_media.mjs pool path + provider_capabilities.json). Test.

## Rules
- Fail closed for real defects; never weaken validation of published batches.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, `node --test build/tools/tests/astra_recovery_policy.test.mjs engine/tests/pool_harvest.test.mjs engine/tests/pool_provider_preflight.test.mjs`, `node build/tools/test_pool_slice_stream.mjs`.
- End with exactly `W236-READY-TO-SHIP: yes` or `W236-READY-TO-SHIP: no`.
