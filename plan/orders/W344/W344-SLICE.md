Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W326.astra.md

Title: W326 slice 4 - remove S01-S30 references from the listed files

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
and run node --check on every edited .mjs. Do not commit. End the report with `W344-READY-TO-SHIP: yes|no`.

## Files
build/tools/test_stage_input_fingerprint.mjs
build/tools/test_workflow_resume_cursor.mjs
build/tools/test_treatment_carrythrough.mjs
build/tools/test_stage_timing.mjs
build/tools/test_zero_touch_delivery.mjs
build/tools/lib/pool_index.mjs
build/tools/lib/reuse_identity.mjs
build/config/media_flow.json
build/tools/lib/p_retained_adapters.mjs
build/tools/resolve_review_gaps.mjs
build/config/worker_orchestration.json
build/tools/lib/gemini_live_client.mjs
build/tools/media_census.mjs
build/tools/lib/stage_input_fingerprint.mjs
build/config/standing_user_authorizations.json
build/tools/author_storyboard_draft.mjs
build/tools/lib/p_verifier_exclusions.mjs
build/tools/state.mjs
build/tools/audit_all.mjs
build/tools/lib/gemini_flash_temporal.mjs
build/tools/lib/stage_journal.mjs
build/tools/test_disk_budget.mjs
build/tools/test_secret_redaction_slugs.mjs
build/tools/autopilot.mjs
build/tools/lib/review_frontier_scope.mjs
build/tools/run_episode.mjs
build/tools/test_production_routing.mjs
build/intelligence/channel_profile.json.template
build/tools/lib/image_work_orders.mjs
build/tools/lib/pool_catalog_adapter.mjs
build/tools/lib/treatment_qa_review.mjs
build/tools/publish_media_flow_gate.mjs
build/tools/test_creative_director.mjs
build/tools/test_treatment_chart.mjs
build/tools/undefined_identifier_fix_ledger.md
build/config/disk_budget.json
build/config/omniroute_free_lane_sources.json
build/style_profiles/documentary.json
build/tools/author_media_plan_generic_impl.mjs
build/tools/lib/channel_research.mjs
build/tools/lib/media_review_ledger.mjs
build/tools/lib/p_temporal_provenance.mjs
build/tools/lib/script_shape.mjs
build/tools/lib/visual_fill_priority.mjs
build/tools/serialize_data_module.mjs
build/tools/test_autopilot_drain.mjs
build/tools/test_gemini_flash_temporal.mjs
build/tools/test_preship_test_requirement.mjs
build/tools/test_terminal_assignment.mjs
build/tools/test_work_unit_key.mjs
build/config/supervisor_side_lane.json
build/contracts/pool_index.schema.json
build/style_profiles/explainer.json
build/tools/audit_sequence.mjs
build/tools/author_placement_advisory.mjs
build/tools/delivery_finalize.mjs
build/tools/lib/adaptive_contract.mjs
build/tools/lib/asr_timing.mjs
build/tools/lib/build_delegation.mjs
build/tools/lib/data_serializer.mjs
build/tools/lib/episode_intake.mjs
build/tools/lib/files.mjs
build/tools/lib/geodata_acquisition.mjs
build/tools/lib/local_candidate_analysis.mjs
build/tools/lib/media_preflight_freshness.mjs
build/tools/lib/p_delivery_adapters.mjs
build/tools/lib/performance_metrics.mjs
build/tools/lib/review_funnel.mjs
build/tools/lib/secret_redaction.mjs
build/tools/lib/stage_gates.mjs
build/tools/lib/test_packaging_fixture.mjs
build/tools/lib/workflow_resume_cursor.mjs
build/tools/maintenance_daily.mjs
build/tools/p12_delivery.mjs
build/tools/preflight_media_sources.mjs
build/tools/qualify_gemini_live.mjs
build/tools/render_catalog_adopted_fixture.mjs
build/tools/script_loop.mjs
build/tools/test_alignment_gate.mjs
build/tools/test_audio_sound_design.mjs
build/tools/test_comments_learn.mjs
build/tools/test_episode_worker_boundary.mjs
build/tools/test_hyperframes_catalog.mjs
build/tools/test_narration_alignment.mjs
build/tools/test_p04_frontier.mjs
build/tools/test_p_retained_boundary.mjs
build/tools/test_review_contract_identity.mjs
build/tools/test_sfx_autoplace.mjs
build/tools/test_transcript_cue.mjs
build/tools/test_w27_sound_design.mjs
build/tools/youtube_meta.mjs
build/treatments/still-motion.mjs
tools/local_vision/benchmark.py
tools/local_vision/local_vision_provider.mjs
