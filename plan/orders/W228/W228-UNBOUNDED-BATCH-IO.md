# Work order W228-UNBOUNDED-BATCH-IO

Worker: gpt-6-luna. Work ONLY in `.worktrees/W228` (fresh at HEAD). ORDER = W228.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W227, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Problem
The S12 pool batch `assets/history/_review/candidates.json` is 323 MB on Video 1 (about 11 KB per candidate). V8 strings max out around 512 MB, so `JSON.stringify` and `readFileSync` cannot exceed that. The batch already overflowed once, and the director had to cap slots at 80 candidates (`provider_capabilities.json` `poolSearchTiering.maxCandidatesPerSlot`). The user wants project size limits to be generous: these are metadata files, deleted at episode close.

## Tasks
- Make the candidate batch, the gate and checkpoint style JSON writers, and their readers size-independent. Use sharded storage (a manifest plus per-item shard files, hash-bound into `batchHash` and the identity rules), or streaming JSON with no single string over the limit.
- Keep a compatibility reader for existing single-file batches. Every reader (S13, S14, S15, S16, S18, the validators, `computeBatchHash`, `candidate_batch_integrity`, the stream consumers) must keep working through one shared API.
- Find why a candidate is about 11 KB (copied `allocationAliases`? duplicated fields?) and remove the duplication, keeping all identity semantics.
- Test it with a synthetic batch of more than 1 GB-equivalent.
- After this, the per-slot cap can go back up (report a recommended value).

## Rules
- Never write the live channel `../channels/titanic-works` (read or copy only). No network unless stated. No commits. Never print or persist secret values.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, and `node build/tools/affected_tests.mjs --base HEAD`.
- No hardcoded episode ids.

End with exactly `W228-READY-TO-SHIP: yes` or `W228-READY-TO-SHIP: no`.
