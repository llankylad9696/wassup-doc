# W631 - Stage efficiency audit: reuse, unit checkpoints, resume, no whole-episode re-runs (P00-P13)

Authority: user 2026-10-17 (verbatim, DECISIONS row "Every stage efficient, cached, checkpointed, resumable"): "make sure everything
and every stage is optimised for efficiency speed cache save chekpoint resume capability at each step finish off the project in the
way a top professional in this field would". Director: Opus. Kind: complex (facts + measured evidence; fixes only where listed).
START FROM: HEAD after bf2288d. Read build/tools/CLAUDE.md, handoff UPDATE 410-412, rules W528/W530 (stage + ship wall clock),
feedback memory "Reuse everywhere" (W454), lib/p_stage_runtime.mjs (P_REUSE, reuse audit), lib/reuse_identity.mjs.
HISTORY (do not redo): 2026-10-17 P08 re-ran P04 discovery for all 389 requirements inside the gap stage (30 min) - fixed in bf2288d
(openOnly frontier for gap requirements). That class of defect - a later stage redoing a whole earlier stage's work - is what this
audit hunts.

## Part A - measured census (facts only, one table)
For each stage P00-P13 on the EP001 rehearsal copy (W624_RESEED=1 W624_COPY_ROOT=.tmp/w624-rehearsal/20261017T102642Z-02588b60/root
node plan/tools/rehearse_ep001_downstream.mjs, then a second identical run): wall clock run 1 / run 2, units total / reused / fresh,
model calls run 1 / run 2, network requests run 1 / run 2, checkpoint granularity (per unit / per part / per stage / none), what an
interruption mid-stage loses (kill -9 the stage at 50% once per stage that runs > 60 s, rerun, count repeated units).
Acceptance A: run 2 of an unchanged copy must show 0 fresh model calls, 0 network requests and <= 10% of run-1 wall clock for every
stage; list every stage that misses with the exact cause (file:line).

## Part B - fixes (only these classes; one commit each, focused test each)
1. A stage that recomputes or re-fetches work an earlier stage already produced for the same inputs (like the P08 case).
2. A stage-level checkpoint where a unit can fail independently (a failure loses completed siblings) -> per-unit checkpoint keyed by
   the unit's own input identity (reuse_identity helper).
3. Sequential independent network/model calls inside one stage -> bounded parallelism with the provider's declared rate limits
   (P08 yt-dlp searches run one at a time today).
4. A long stage with no progress output -> one progress line per N units (stage, done/total, elapsed) so watchers can tell slow from
   hung.
Each fix: rule row in build/config/rule_registry.json with its enforcing test.

## Part C - proposals for the user (do not implement)
Engine/agent improvements a top professional would make (TV-first viewing: large-screen legibility, safe areas, pacing; reliability;
speed), each with evidence and cost. Report section "Proposals".
