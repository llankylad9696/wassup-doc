# W594 Speed-regression guard: a stage, ship or restart that gets slower for the same work is caught automatically

Kind: complex

START FROM: current HEAD (6a2fbc4 or later).
HISTORY: (read, do not redo) W528 (lib/stage_wallclock_review.mjs) reviews each P-stage run against a median and a budget and
queues a work item for CPU hotspots, but it compares wall clock only, not wall clock per unit of work, so EP001 P00 creeping
124 s -> 215 s over two days (same work; cause is O(releases) lineage verification, fixed separately in W593) was never flagged.
Ships (plan/tools/ship_release.sh -> build/tools/lib/ship_wallclock_review.mjs) took 18-64 min with the same pattern unflagged, and
the autopilot restart gap (watcher start -> first supervisor pass) grew from ~2 to ~5.5 min with no record at all (autopilot.mjs
startup has no phase timing). User 2026-10-15 (verbatim): "is everything optimised tot the fastest possible way and runs i feel
like the engine is getting slower and it shouldnt only be fast for this episode but for all future episodes and works".

Do:
1. Normalised trend check in stage_wallclock_review: compare each run with the best prior runs of the same stage that had the same
   or larger work (workUnits.total, fresh vs reused, provider/model calls); a run >25% slower than that baseline for equal-or-less
   work is verdict SLOWER_FOR_SAME_WORK, queues a work item with the profile hotspots diffed against the baseline profile (top
   inclusive functions whose share grew), and is printed in STAGE_WALLCLOCK_REVIEW. Also flag monotonic growth across the last 5
   comparable runs (each slower than the previous), the P00 pattern.
2. Same for ships in ship_wallclock_review: per-phase (preflight, preship, engine:release, adopt, restart) against the best prior
   comparable ship (same or more tests selected); flag growth with the phase named.
3. Autopilot startup phase timing: record timings for the watcher-start stale-state sweep, resume audit, OmniRoute health, engine
   rebind decision and readiness to the existing stage_timing journal (same row shape as the supervisor-pass phases) so restart
   cost is reviewable; add the restart to the ship review.
4. A director-readable summary command (extend an existing tool, e.g. ship_wallclock_review or stage_wallclock_review CLI) that
   prints, per stage and per ship phase, the last N runs, baseline, trend verdict.
Ownership: build/tools/lib/stage_wallclock_review.mjs, build/tools/lib/ship_wallclock_review.mjs, build/tools/autopilot.mjs (startup
timing only), their existing tests (test_stage_wallclock_review*.mjs / test_ship_wallclock_review*.mjs - extend, do not add new
test files), rule_registry.json: extend the existing W528 row's description only if needed. Do NOT touch p05_checks.mjs,
provider_qualification_release.mjs, protected_validation_evidence.mjs (other lanes). No network, no ship, no live channel. The lane
sandbox blocks spawning node/git (EPERM): run what can run and list what could not.
Acceptance (run all, report each): node --check every changed file; the extended wallclock review tests; test_rule_registry.mjs;
test_architecture_regressions.mjs; `npm run test:affected -- --base HEAD`. Also run the new trend check over the real EP001
history read-only (channel build/runtime/stage_wallclock_reviews/EP001) and paste its verdicts: P00 must be flagged.
