# Work order W214-S12-HOT-PATH: S12 is CPU-bound on checkpoint rewrites, and the per-slice S13-S15 stream consumer never runs

Worker: gpt-6-luna. Work ONLY in `.worktrees/W214` (fresh at HEAD). ORDER = W214. Never write the live channel. You may copy `../channels/titanic-works/assets/history/_review/pool_candidate_checkpoint.json` and `../channels/titanic-works/build/media_plan.json` into the worktree's tmp directory for profiling. No commits.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W213, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## User request (2026-10-01)
"Is this the fastest way for s12 to behave can't we have it faster". Earlier: "why doesn't the system already start slicing candidates that are approved for review why does that step wait for s12 to finish completely".

## Live evidence (Video 1, 23:26-23:43, engine 818d126)
- The `fetch_history_media.mjs --candidates` process ran 17 minutes at 100% of one core: 660 s of CPU, 1.87 GB of memory. In that time it only re-sealed and re-delivered slices from already-completed jobs, about one slice every 5 s, with no new searches.
- `assets/history/_review/pool_candidate_checkpoint.json` is 9.2 MB and is rewritten in full on every `persist()` in `build/tools/lib/media_pool_adapter.mjs`. That happens per slice seal, per job and per defer, and each rewrite does a canonical hash plus serialization of every completed job's candidate arrays. The persist call goes through `writeCheckpoint: checkpoint => writeJson(poolCheckpointFile, checkpoint)` in `fetch_history_media.mjs` near line 1803.
- The per-slice consumer (`build/tools/lib/pool_slice_stream.mjs` `consumePoolSlice`, which runs S13, S14 and S15 per slice) never runs. stderr shows `S12 sealed-slice consumer setup failed; continuing with batch fallback: ENOENT: no such file or directory, open '...\build\runtime\episode-media\EP001\pool-slices\<inputIdentity>\stream.json'`, and no `consumer_state.json` exists under `pool-slices/`. So S13-S15 wait for the whole of S12, although the streaming code exists.

## Tasks
1. **Profile first.** Run `node --cpu-prof` (or an equivalent harness) on a resume of the copied checkpoint and plan, with the search adapter stubbed to return the recorded results. Report the top 10 self-time functions, then fix what dominates. The expected culprits:
   - full checkpoint rewrites and hashing per event;
   - `hashCanonical` over large structures;
   - re-sealing or re-validating every slice on resume;
   - O(n^2) scans of `completed` and `jobsBySlice`.
2. **Checkpoint persistence.** Use a coalesced writer, at most one write per N ms (config, default 2000 ms) plus a final flush. Better still, use an append-only event journal plus periodic compaction, so each event costs O(event), not O(state). Crash safety must hold: resume after a kill loses at most the last coalescing window, and every resumed row still passes its identity and proof checks.
3. **Cheap resume.** When the job set is unchanged except for adapter fingerprints, reuse prior seals for slices whose request ids and results are unchanged, instead of re-sealing and re-delivering everything. Never reuse across a changed identity.
4. **Fix the stream consumer setup** (the ENOENT on `stream.json`): create the slice directory and stream file before first use, or derive the correct path. Prove that S13, S14 and S15 run per sealed slice while S12 continues, and that the final S12 batch merges their verified annotations (`mergePoolSliceS14Annotations`). Bound how many consumers run at once (config). Never weaken the review gates.
5. **Measure.** Report before and after numbers for resume time and per-slice cost on the copied real checkpoint, and the end-to-end time on the 95-entity simulated test.

## Rules
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, `node --test build/tools/tests/astra_recovery_policy.test.mjs`, and `node build/tools/affected_tests.mjs --base HEAD`.
- No hardcoded episode ids.
- End with exactly `W214-READY-TO-SHIP: yes` or `W214-READY-TO-SHIP: no`.
