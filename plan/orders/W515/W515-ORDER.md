# W515 Wire the parallel-wave seams into production (W509 repair loop, W511 repair memory, W513 must-avoid, P06->P03 replan)

Kind: complex

START FROM: c13201d. Read first (commit messages + code): ee752b2 W509 (lib/p12_targeted_repair.mjs, lib/p12_repair_seams.mjs:
createRepairSeams and its "Director wiring" list in the module header/test), 929dd42 W511 (lib/channel_media_memory.mjs
recordRepairDecision), 9f79e27 W513 (lib/p_media_enhance.mjs withWatermarkMustAvoid; COVERAGE_BLOCK repairStage P08),
2dfaffd W512 (lib/coverage_feedback.mjs, P06 emits CoverageFeedbackV1 replanRequests; lib/p03_visual_plan.mjs consumes),
c13201d (P10 moment offsets, done). plan/ONE_SHOT_BUILD/DECISIONS.md (creative choices = Opus editorial group; reuse
everywhere; fail closed; no false blockers).

Today the W509 loop always records REPAIR_SEAM_UNAVAILABLE (nothing wired), so a failed P12 watchthrough just blocks.
Do:
1. P12 seams (production): in p12_delivery.mjs build context.services.p12.targetedRepair = createRepairSeams({...}) with
   - retrieval: selectP08Repair bound to the current P08 frontier/gap/editorial client/policy; export the minimal
     frontier + gap rebuild helper from p08_gap_resolution.mjs that it needs (no behaviour change for P08 itself);
   - continuity: selectNextShortlisted bound to the P07 allocation shortlist + Opus editorial client;
   - applyChange/restoreChange: reallocateBeat/restoreBeat (media choices); supportsOperations only if retime/reframe
     edits are implemented and tested;
   - recompile: a chapter-scoped P10 entry exported from p10_lock_compile.mjs (reuses the whole-graph compile, then
     keeps only the affected chapters' inputs; W513 enhancement + W510 offsets must still apply);
   - renderChapters: P11 renderPChapterSet for exactly those chapters, refreshing the P10/P11 stage artifacts and
     videos/<EP>/chapters/render_manifest.json so the next attempt's equality checks pass.
   After each accepted/reverted repair call recordRepairDecision (W511) with the exact provider/item/content hash.
2. Critic: make the P12 actual-media review transport ask for and validate the optional per-FAIL defect object
   {problem,severity,timestamp,beatId,chapterId,cause,recommendedAction,replacementConstraints} (schema-validated;
   absent -> existing heuristics).
3. P05 judge: lib/p_production_media_services.mjs pass mustAvoid:withWatermarkMustAvoid(visualPlan.mustAvoid); confirm the
   W497 review validator's per-exclusion mustAvoidEvidence requirement is met by the judge prompt/response (test with stub).
4. P10 un-removable overlay COVERAGE_BLOCK (repairStage P08) and P06 COVERAGE_BLOCK with non-empty replanRequests: make
   the recovery resolver/supervisor reopen the right stage automatically (P08 replacement for flagged assets; P03 replan
   for coverage feedback, bounded by the feedback attempt cap) instead of parking repair-required. Find the existing
   reopen/rebind route (p_recovery_resolver.mjs, W493 per-stage rebind) and use it; no new bypass.
Ownership: you may edit p12_delivery.mjs, lib/p12_*.mjs, p08_gap_resolution.mjs (export only), p10_lock_compile.mjs (export
only), p11_render_chapters.mjs (export only), lib/p_production_media_services.mjs, the P12 review transport module, the
recovery resolver/supervisor files you identify (list them first), lib/gate_integrity.mjs (registration), tests.
Tests: stubbed end-to-end P12 repair (defect -> P08 replacement -> chapter-scoped P10 -> one chapter re-rendered ->
accepted, memory row written; worse -> reverted); must-avoid wiring; recovery reopen for both block kinds.
Acceptance (run all, report each): node --check on changed files; your tests; node build/tools/test_p12_targeted_repair.mjs;
test_p12_p13_pipeline.mjs; test_p08_gap_resolution.mjs; test_w512_fallback_ladder.mjs; test_w513_media_enhance.mjs;
test_w511_media_memory.mjs; test_w497_p05_visual_judge.mjs; test_p_supervisor.mjs; test_autopilot_supervisor_p_stage.mjs;
test_p07_p11_pipeline.mjs; test_architecture_regressions.mjs; node plan/tools/test_offline_p00_p13_rehearsal.mjs.
Report header lists exact files changed. Commit naming W515 (if the sandbox blocks git, leave the diff and say so).
