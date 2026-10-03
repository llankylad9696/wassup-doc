Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W326.astra.md

Title: W326 slice 3 - remove S01-S30 references from the listed files

This worktree is the W326 draft (P00-P13-only cleanup; files already renamed/deleted). Read
plan/orders/W270/SCHEMATICS/W326.astra.md including the director amendments and decisions at the end.
For EVERY file listed below, remove every retired S01-S30 stage reference matched by the regex \bS(?:0[1-9]|[12]\d|30)\b :
* dead code paths, branches, tables or config rows that exist only for S-stages: delete them;
* comments, docs, messages, test names: rewrite to the P00-P13 equivalent (production/EXECUTION_MAP.json and
  PRODUCTION_EXECUTION_BLUEPRINT.md give the mapping) or delete when they only narrate history;
* tests that only test S-stage behaviour: delete those test cases (and the file if nothing P-stage remains), and remove
  its package.json script and gate_integrity tier entry if the file is deleted;
* persisted old-state values read by migrate_p_pipeline.mjs stay ONLY in that file and its test.
P00-P13 behaviour must not change. Do not edit files outside this list except package.json, build/config/rule_registry.json,
build/config/affected_tests.json and build/tools/lib/gate_integrity.mjs entries for files you delete. Never touch
build/gate_manifest.json (the director regenerates it). Check each file with:
  grep -nE "\bS(0[1-9]|[12][0-9]|30)\b" <file>
and run node --check on every edited .mjs. Do not commit. End the report with `W343-READY-TO-SHIP: yes|no`.

## Files
build/tools/lib/work_orders.mjs
build/config/channel_doctor_checks.json
build/tools/lib/narration_alignment.mjs
build/tools/test_resume_anytime.mjs
build/tools/test_job_revision.mjs
build/tools/test_p_supervisor.mjs
build/tools/creative_author_bridge.mjs
build/tools/lib/delivery_integrity.mjs
build/tools/verify_media_review.mjs
build/tools/channel_doctor.mjs
build/tools/test_delivery_quality.mjs
build/tools/lib/terminal_review_recovery.mjs
build/tools/test_visual_fill_priority.mjs
build/tools/repair_candidate_batch_integrity.mjs
build/tools/audit_layout.mjs
build/tools/lib/p_no_network_guard.cjs
build/tools/resume_audit.mjs
build/tools/verify_generated_media.mjs
build/tools/lib/disk_budget.mjs
build/tools/lib/review_provider_pool.mjs
build/tools/test_autopilot_workflow_resume_integration.mjs
build/tools/test_review_provider_pool.mjs
build/pipeline.contract.mjs
build/schemas/channel_profile.schema.json
build/tools/lib/render_input.mjs
build/tools/media_library.mjs
build/tools/test_media_role_policy.mjs
build/config/skill_routing.json
build/tools/lib/geodata_adapters.mjs
build/tools/lib/p_review_scope.mjs
build/tools/lib/terminal_assignment.mjs
build/tools/project_close.mjs
build/tools/test_channel_init_portability.mjs
build/tools/test_sourcing_query_planner.mjs
build/tools/test_w248b_scale_risks.mjs
tools/local_vision/README.md
build/runtime/maintenance/omniroute_free_lane_inventory.json
build/tools/audit_final_media.mjs
build/tools/lib/acquisition_proof.mjs
build/tools/lib/final_media_audit.mjs
build/tools/lib/p_provider_dispatch_boundary.mjs
build/tools/lib/review_contract_identity.mjs
build/tools/lib/targeted_source_replenishment_recovery.mjs
build/tools/run_summary_router.mjs
build/tools/test_ambience_generation.mjs
build/tools/test_checkpoint_store.mjs
build/tools/test_p_pipeline_migration.mjs
build/tools/test_render_input.mjs
build/tools/test_treatment_dispatch.mjs
tools/local_vision/local_vision_preprocess.mjs
build/contracts/placement_advisory.schema.json
build/schemas/NarrationAlignmentV1.schema.json
build/tools/audit_semantic_frames.mjs
build/tools/author_music_plan.mjs
build/tools/author_stock_shortlist.mjs
build/tools/fetch_entity_inventory.mjs
build/tools/lib/ai33_music_client.mjs
build/tools/lib/batch_hash.mjs
build/tools/lib/creative_reuse_identity.mjs
build/tools/lib/editorial_scenes.mjs
build/tools/lib/evidence_card.mjs
build/tools/lib/gemini_embedding.mjs
build/tools/lib/llm_limits.mjs
build/tools/lib/maintenance.mjs
build/tools/lib/p_assignment_merge.mjs
build/tools/lib/p_stage_gates.mjs
build/tools/lib/providers/archival_sources.mjs
build/tools/lib/script_package.mjs
build/tools/lib/sourcing_policy.mjs
build/tools/lib/structure_envelope.mjs
build/tools/lib/treatment_planner.mjs
build/tools/llm_review_media.mjs
build/tools/mix_final_audio.mjs
build/tools/plan_structure.mjs
build/tools/qualify_gemini_flash_temporal.mjs
build/tools/refresh_episode_cursor.mjs
build/tools/retention_learn.mjs
build/tools/storyboard_cycle.mjs
build/tools/test_asr_timing.mjs
build/tools/test_channel_standards.mjs
build/tools/test_editorial_scenes.mjs
build/tools/test_hardening_harness.mjs
build/tools/test_maps_globe_treatments.mjs
build/tools/test_p03_requirements.mjs
build/tools/test_p07_overlay.mjs
build/tools/test_recovery_resume.mjs
build/tools/test_review_scoring.mjs
build/tools/test_spoken_text.mjs
build/tools/test_undefined_identifiers.mjs
build/tools/verify_placement_advisory.mjs
build/treatments/stat-callout.mjs
scripts/EP001/sources.json
tools/local_vision/local_vision.mjs
