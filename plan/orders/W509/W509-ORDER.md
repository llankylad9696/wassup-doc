# W509 Critic -> targeted repair loop (P12 watchthrough defects fixed locally, not by blocking or full reruns)

Kind: complex

START FROM: HEAD (latest). Context: P12 runs a final watchthrough review on sampled frames (lib/final_watchthrough.mjs,
llm review) plus chapter/independent reviews; a FAIL only blocks the run. Research (plan/ONE_SHOT_BUILD DECISIONS
"Intelligent media selection" + user 2026-10-12) wants: critic sees video + transcript, emits a structured, timestamped
defect map {problem, severity, timestamp/beatId/chapterId, cause, recommendedAction, replacementConstraints}; a repair agent
fixes only the failed component (retrieval error -> re-search with the failure reason as an exclusion; continuity -> next
shortlisted candidate; pacing -> retime); before/after scoring - accept a replacement only if it scores better; undo if
worse; re-render only affected chapters (P11 reuse keeps the rest); re-run the full watchthrough after repairs; bounded
rounds (config, default 2); escalate only genuinely ambiguous defects to a human.
Do: design + implement within the P pipeline using existing stage seams (P08 gap resolution for media replacement with
the shot visualPlan + the critic's replacementConstraints, P07 allocation repair rows, P10 recompile, P11 per-chapter
reuse). Selector and critic stay separate models (critic = existing reviewer route; creative replacement choice = Opus
editorial group). Persist every defect and repair decision in a run artifact (provenance). Tests with stubbed critic/
selector: defect -> targeted replacement -> only that chapter re-renders -> accepted when better, reverted when worse ->
loop stops at the bound.
Before editing, list the exact files you will change in the report header. Do NOT edit: p05_checks.mjs, p11_render_chapters.mjs,
lib/p_delivery_adapters.mjs (W504), lib/p_stage_runtime.mjs (W505), lib/p_chapter_audit.mjs (W506), p10_lock_compile.mjs,
lib/p_chapter_inputs.mjs, lib/p_render_adapters.mjs (W507) - add new modules and call them from p12_delivery.mjs /
p08_gap_resolution.mjs instead.
Acceptance: node --check; your new tests; node build/tools/test_p12_p13_pipeline.mjs; node build/tools/test_p08_gap_resolution.mjs;
node build/tools/test_architecture_regressions.mjs. Register new files in build/tools/lib/gate_integrity.mjs. Commit naming W509
(if the sandbox blocks git, leave the diff and say so).

DIRECTOR AMENDMENT 2026-10-12 (Opus, before dispatch): START FROM d0008f0. W503-W507 have LANDED on HEAD (read their commits:
git log --oneline -8). The "do not edit" list above is replaced by this ownership table for the parallel wave:
- Director (main checkout, W502 fair-use): lib/fair_use_fallback.mjs, lib/candidate_normalizer.mjs, lib/p_render_adapters.mjs,
  build/schemas/CandidateV2.schema.json - nobody edits these.
- W509 owns p12_delivery.mjs + new modules; W512 owns p08_gap_resolution.mjs + lib/p03_visual_plan.mjs; W510 owns
  p05_checks.mjs; W511 owns p04_discovery.mjs + p13 close/usage-ledger code.
- Shared files (gate_integrity.mjs registration lines, test files) are fine; keep edits minimal.
Report header must list the exact files you changed.
- W509: do NOT edit p08_gap_resolution.mjs (W512 owns it). Import its exported functions from your new repair module; if a
  needed seam is not exported, write the call behind a function in your module and say in the report what the director must wire.
