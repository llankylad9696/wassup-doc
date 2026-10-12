# W528 Stage wall-clock review after every P stage (user HARD RULE 2026-10-12)

Kind: complex

START FROM: current HEAD. DECISIONS.md row "Stage wall-clock review after every P stage (W528)" (user verbatim): "as a hard rule at the
end of each P0 stage you should do this. Check how long it took. Look for ways to speed it up for future and implemenet them so that the
wall clock is always brought down and efficiency is always brought up".
Motivation: EP001 P04 ran 2 h 20 min and stalled; only a manual live CPU profile (.tmp/cpuprof.mjs: process._debugProcess + inspector
Profiler) found the O(n^2) page scheduler and per-page re-verification. That evidence must be produced automatically for every stage run.

Do:
1. Measure every P-stage run (stage_runner / P stage runtime, both success and failure):
   wall clock, process CPU time (user+system, incl. children), wait time (wall - CPU), peak RSS, per-phase timings already in
   build/runtime/stage_timing, work-unit counts (fresh / reused / failed, e.g. P_REUSE line), provider call counts + total provider
   latency where the stage records them, model-call counts.
2. Always-on sampled CPU profile with bounded overhead (node --cpu-prof with a coarse --cpu-prof-interval, or inspector Profiler at
   1-10 ms sampling) written under build/runtime/stage_profiles/<episode>/<stage>/<runId>.cpuprofile; summarise top self and inclusive
   frames (file:line) into the review; keep only the summaries + the last N raw profiles per stage (disk hygiene).
   Measure and report the profiling overhead on one real stage-sized test (must be < 3% wall clock or it is sampled more coarsely).
3. Stage wall-clock review record (schema + writer) at stage end: the measurements, the profile summary, comparison with this stage's
   history across episodes/channels (median, best), the duration budget (build/config/duration_budgets.json), and a verdict:
   OK / SLOWER_THAN_HISTORY / OVER_TARGET / CPU_BOUND_HOTSPOT (one frame > 25% self or a frame whose share grows with work-unit count).
4. Any non-OK verdict queues a speed-up work item under plan/orders/auto/ (engine checkout) or the channel's equivalent queue with the
   evidence (hotspot frames, counts, history), deduplicated per stage+hotspot, so the director acts on it; the supervisor prints one line
   STAGE_WALLCLOCK_REVIEW <stage> <verdict> <wall> <cpu> <top frame> after each stage.
5. Tests: record written on success and failure; verdict logic; dedupe; profile summary extraction from a fixture .cpuprofile;
   overhead bound; no record leaks secrets (paths only).
Ownership: build/tools/stage_runner.mjs (measurement hook), build/tools/lib/p_stage_runtime.mjs (hook only), new
lib/stage_wallclock_review.mjs, build/schemas/StageWallclockReviewV1.schema.json, build/config/duration_budgets.json (targets only),
lib/autopilot_supervisor.mjs (print line only), lib/gate_integrity.mjs, tests. Do NOT run a ship.
Acceptance (run all, report each): node --check; your tests; test_p_stage_runtime.mjs; test_p_supervisor.mjs; test_stage_timing*.mjs;
test_wall_clock*.mjs (if present); test_architecture_regressions.mjs. Report header lists exact files changed. Commit naming W528
(if the sandbox blocks git, leave the diff and say so).
