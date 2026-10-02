# Work order W211-PARALLEL-DAG-AUDIT: the S09-S30 chain is strictly serial; find every stage or unit that could stream or run concurrently

Worker: gpt-6-luna. REPORT ONLY: no code changes, no commits. Work in `.worktrees/W211` (fresh at HEAD). ORDER = W211.

## Authority
The director dispatches this order through lane.sh under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved".

## Context
The user, 2026-10-01: "why doesn't the system already start slicing candidates that are approved for review why does that step wait for s12 to finish completely shouldn't things like that be parallelized all across the system? things shouldn't be waiting if they can all happen at the same time for efficiency especially things that don't depend on local computer resources".

`production/EXECUTION_MAP.json` is a strict chain: S12 > S13 > S14 > S15 > S16 > S17 > S18 > S19 > S20 > S21 ... Within S12, `media_pool_adapter` already delivers each sealed slice to review (`onSliceSealed`), but S13 starts only after the whole of S12 finishes. P7 (audio: S19, S20) running concurrently with P5 and P6 is recorded as not implemented (follow-up in the map near line 1768). Lane W210 is making S12 review-gated by tier; do not duplicate that work.

## Tasks
1. For each stage S09-S30, list the real data inputs it reads: files and fields, taken from the code, not from the declared `requires`. Also give its resource class: network/remote API, local CPU/GPU, or creative-model call.
2. Build the true dependency DAG. Mark every declared dependency that is stronger than the data requires, for example S19 music needing S18 when it only needs script, narration and chapter timing.
3. Find the units that can stream, starting the next stage per unit as soon as that unit is ready rather than per stage:
   - per entity/allocation: S12 slice > S13 shortlist > S14 review artifacts > S15 review > S16 apply > S17 residuals;
   - per chapter: S21-S24 storyboard, composition, render and slice-and-audit.
   For each unit, state what global step forces a barrier today: global assignment, census, budget or locks.
4. Propose a concrete design. It needs:
   - a ready-unit scheduler in the supervisor;
   - unit-level evidence/attestation so stage identity and reuse rules (W195/W197) still hold;
   - concurrency limits by resource class (network work wide, local render narrow, creative calls within quota).
4b. **Closed-loop per-unit sourcing (user design, 2026-10-01).** In the user's words: "if the system were to start slicing it could also at the same time accept and deny candidates and replace them with new searches from widened approach all of this could be happening in a system that is controlled and reliable". Design S12-S16 as one controlled loop per allocation, with all allocations running concurrently:
   - search the tier, then slice and review;
   - accept, or deny;
   - a denial immediately queues a widened search for only that allocation (next tier);
   - the widened results are reviewed again;
   - the loop ends when the allocation is accepted or its ladder is exhausted (the S17 residual).

   Specify how it stays controlled and reliable:
   - bounded widening per allocation;
   - a deterministic tier order from the planner and config;
   - every accept, deny and widen recorded as a checkpointed, resumable event with identity binding;
   - global assignment/de-duplication across allocations, run incrementally or as a final reconciliation pass;
   - provider rate limits and the circuit breaker shared across loops;
   - review quotas respected.

   Show how this replaces or folds the current S13/S14/S15 barriers. W210 (review-gated tiers inside S12) is step one of this loop.
5. Estimate the wall-clock saving for Video 1 from the remaining stages, using the timing data in job.json, stage journals and S12 checkpoint timestamps.
6. Rank the changes by saving divided by risk. Mark which ones are safe to ship before Video 1 S13 starts, and which ones should wait until after Video 1.

## Output
Write `plan/orders/W211/W211.report.md` containing:
- a DAG table: stage | real inputs | resource class | declared deps | true deps;
- the streaming units;
- the design;
- the ranked change list with estimated minutes saved.

Keep it under about 250 lines. End with exactly `W211-REPORT: done`.
