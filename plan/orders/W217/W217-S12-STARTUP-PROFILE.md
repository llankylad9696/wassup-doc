# Work order W217-S12-STARTUP-PROFILE: S12 spends 12+ minutes of CPU at 2.7 GB before its first search

Worker: gpt-6-luna. Work ONLY in `.worktrees/W217` (fresh at HEAD). ORDER = W217. You may copy the live channel `../channels/titanic-works` (or just its `build/`, `assets/history/_review/`, `production/jobs/` and `scripts/` inputs) into a temp directory and run against the copy. Never write the live channel. No network: stub provider search with the recorded checkpoint results. No commits.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W216, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Live evidence (engine 06d9e8f, 2026-10-02)
- At 01:44:59 `fetch_history_media.mjs --candidates` started. By 01:57 it had used 606 s of CPU and 2.7 GB of memory, and `pool_candidate_checkpoint.json` was unchanged (last write 22:23 UTC): no search had been dispatched.
- Inputs: `assets/history/_review/candidates.json` is 72 MB; the checkpoint is 9.5 MB (556 completed, 40 failed and 9 deferred jobs, 247 sealed slices); the media plan has about 95 coverage entities and 369 slots. The W213 estimate is about 12,000 query jobs.
- W214 already coalesces checkpoint writes, so this is startup work: job building, checkpoint validation and reuse, prior-hash loading, slice re-sealing, or candidate content hashing.

## Tasks
1. Reproduce the startup on the copy with `node --cpu-prof` (and `--heap-prof` if memory dominates), up to the first dispatched search. Report wall time and the top 15 self-time functions with call paths.
2. Fix the dominant costs without changing any identity, proof or validation semantics. Likely fixes:
   - index lookups instead of O(n^2) scans;
   - compute `hashCanonical` once per object and cache it;
   - stream or skip-parse the 72 MB legacy `candidates.json` when the pool path does not need it;
   - avoid deep clones;
   - validate checkpoint proofs lazily or in one pass.
3. Target: first search dispatched within 60 s of process start on the real copy. Report the before and after times.
4. Add a performance regression test with a budget, so a synthetic large plan plus checkpoint starts within N seconds in CI.

## Rules
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, `node --test build/tools/tests/astra_recovery_policy.test.mjs engine/tests/pool_harvest.test.mjs engine/tests/pool_provider_preflight.test.mjs`, and `node build/tools/test_pool_slice_stream.mjs`.
- No hardcoded episode ids.
- End with exactly `W217-READY-TO-SHIP: yes` or `W217-READY-TO-SHIP: no`.
