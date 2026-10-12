# W512 P08 fallback ladder + footage-availability feedback to the script

Kind: complex

START FROM: HEAD (latest). Research: fallback ladder exact -> related -> location/era context -> still/document ->
map/data visualization -> generated; when a whole section has poor coverage, broaden the visual storytelling (not the
facts) and feed availability back to the planner.
Do: (1) P08 gap resolution walks the ladder per uncovered shot using the shot visualPlan queries in order (literal ->
location -> era -> generic stock -> map/data treatments -> generated), each rung through the existing frontier/P05 checks
(cached), stopping at the first rung with an accepted candidate; record the rung. (2) Coverage report per chapter after
P06: if a chapter's accepted-coverage ratio is below a config threshold, emit a CoverageFeedbackV1 artifact listing the
weak shots with what was found instead, and have P03's visual planner (lib/p03_visual_plan.mjs) consume it on rerun to
re-plan those shots toward available material (same narration and facts; only the visual plan changes). Never change
narration text automatically. Before editing, list your files; do NOT edit files owned by running lanes (see W509).
Tests for the ladder order and the feedback re-plan. Acceptance: node --check; your tests; node build/tools/test_p08_gap_resolution.mjs;
node build/tools/test_p03_p06_pipeline.mjs; node build/tools/test_architecture_regressions.mjs. Register new files.
Commit naming W512 (if the sandbox blocks git, leave the diff and say so).
