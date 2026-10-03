Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W326.astra.md

Title: W326 slice 2 - remove S01-S30 references from the listed files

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
and run node --check on every edited .mjs. Do not commit. End the report with `W342-READY-TO-SHIP: yes|no`.

## Files
build/tools/lib/recovery_resolver.mjs
build/config/duration_budgets.json
build/tools/lib/episode_media_retention.mjs
build/tools/lib/p_current_batch_continuation.mjs
build/tools/test_workflow_resume_preflight.mjs
build/tools/test_channel_portability.mjs
build/tools/test_startup_zero_touch_contract.mjs
build/tools/lib/p_assignment_snapshot.mjs
build/tools/test_no_local_media_retention.mjs
build/tools/briefing.mjs
build/tools/discover_media.mjs
build/tools/lib/llm_client.mjs
build/tools/sync_suite.mjs
build/tools/preflight.mjs
build/gen.mjs
build/tools/lib/media_role_policy.mjs
build/tools/lib/provider_clients.mjs
build/tools/validate_script_package.mjs
build/tools/lib/claude_local_client.mjs
build/tools/lib/image_treatment.mjs
build/tools/storyboard.mjs
build/tools/test_provider_contracts.mjs
build/tools/validate_architecture.mjs
build/tools/ec2_render.mjs
build/tools/lib/treatment_ladder_identity.mjs
build/tools/test_image_treatment.mjs
build/tools/validate_media_plan.mjs
build/tools/lib/channel_standards.mjs
build/tools/lib/p_evidence_repair.mjs
build/tools/lib/supervisor_side_lane.mjs
build/tools/measure_media_geometry.mjs
build/tools/test_build_delegation.mjs
build/tools/test_delivery_integrity_audio_qa.mjs
build/tools/test_treatment_ladder_identity.mjs
scripts/EPISODE_TEMPLATE/README.md
build/config/media_review_policy.json
build/config/storyboard_intelligence.json
build/tools/audit_css_risk.mjs
build/tools/guard_snap.mjs
build/tools/lib/creative_director.mjs
build/tools/lib/p_media_flow_identity.mjs
build/tools/lib/provider_essentiality.mjs
build/tools/lib/sfx_autoplace.mjs
build/tools/llm_triage_candidates.mjs
build/tools/test_adaptive_contract.mjs
build/tools/test_channel_neutral_engine_invariants.mjs
build/tools/test_geodata.mjs
build/tools/test_render_bridge.mjs
build/tools/test_terminal_review_recovery.mjs
production/inbox/README.md
build/config/youtube_transformative_policy.json
build/intelligence/channel_profile.json
build/style_profiles/true_crime.json
build/tools/author_library_review.mjs
build/tools/author_sfx_autoplace.mjs
build/tools/delivery_verify.mjs
build/tools/lib/agent_space_client.mjs
build/tools/lib/audio_timeline.mjs
build/tools/lib/candidate_identity.mjs
build/tools/lib/director_structure.mjs
build/tools/lib/episode_mode.mjs
build/tools/lib/final_watchthrough.mjs
build/tools/lib/job_store.mjs
build/tools/lib/local_vision.mjs
build/tools/lib/omniroute_client.mjs
build/tools/lib/p_planning_adapters.mjs
build/tools/lib/plan_binding.mjs
build/tools/lib/review_gateway_qualification.mjs
build/tools/lib/sfx_cues.mjs
build/tools/lib/stale_state.mjs
build/tools/lib/transcript_cue.mjs
build/tools/llm_review_frames.mjs
build/tools/measure_script_shape.mjs
build/tools/p13_finalize.mjs
build/tools/publish_treatment_qualification.mjs
build/tools/qualify_omniroute_free_lanes_fixture.mjs
build/tools/research_evidence_generic.mjs
build/tools/slice_episode.mjs
build/tools/test_artifact_dag.mjs
build/tools/test_auto_repair_runner.mjs
build/tools/test_disk_budget_lifetime.mjs
build/tools/test_evidence_card.mjs
build/tools/test_lease_pid_reuse.mjs
build/tools/test_p03_p06_pipeline.mjs
build/tools/test_p07_base_allocation.mjs
build/tools/test_page_resume.mjs
build/tools/test_review_frontier_scope.mjs
build/tools/test_source_query_contract.mjs
build/tools/test_treatment_planner.mjs
build/tools/transcribe_aai.mjs
build/treatments/comparison.mjs
scripts/EP001/beats.json
tools/local_vision/config.json
