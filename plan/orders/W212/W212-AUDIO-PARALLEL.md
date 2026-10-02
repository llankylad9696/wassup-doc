# Work order W212-AUDIO-PARALLEL: start S19 music and S20 SFX as soon as script/timing inputs validate, in parallel with S12-S18

Worker: gpt-6-luna. Work ONLY in `.worktrees/W212` (fresh at HEAD). ORDER = W212. No commits.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W211, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown, as for every W-order. The user asked on 2026-10-01 that work which can run at the same time should not wait.

## Evidence (W211 audit, `.worktrees/W211/plan/orders/W211/W211.report.md`)
- S19 music reads script/narration, chapter/beat timing, music policy/routes, music candidates and review. S20 SFX reads script beats, cue timing, SFX policy/library and cue review.
- Neither stage reads the S18 visual census. The map declares `requires: ["S18", ...]`, which is stronger than the data needs. The map also records "P7 ... not implemented" (`production/EXECUTION_MAP.json` near line 1768), and the blueprint line in `PRODUCTION_EXECUTION_BLUEPRINT.md` says P7 parallelism is not implemented.

## Tasks
1. In the map and the supervisor, make S19 and S20 ready once their real inputs validate (after S08/S09 timing), and run them concurrently with the S12-S18 chain. Use a bounded side lane in the supervisor: a single job lease, its own stage journal entries, and no concurrent writer to shared files. Serialize journal/job writes through the existing coordinator.
2. S21 still requires S18, S19 and S20, all current and valid. If a re-run invalidates the script/timing, S19/S20 are invalidated through the normal identity rules.
3. Remove every S18-derived dependency from the S19/S20 validators. If any validator truly reads census data, report it instead of removing it.
4. Update the blueprint P7 line and the map follow-up note to describe the implemented behaviour.
5. Tests:
   - the supervisor runs S19/S20 while S12 is in progress (simulated);
   - S21 waits for all three;
   - script invalidation re-runs audio;
   - a failure in the side lane does not corrupt the main chain's state, and vice versa.

## Rules
- Never weaken the music/SFX review gates.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, and `node build/tools/affected_tests.mjs --base HEAD`.
- No hardcoded episode ids.
- End with exactly `W212-READY-TO-SHIP: yes` or `W212-READY-TO-SHIP: no`.
