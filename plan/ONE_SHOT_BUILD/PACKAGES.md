# OS-DESIGN package manifest

Basis: integrated engine HEAD 6eb2c9da17ef66a776925e376a3493cbc9f4ee7d. Each Files block in the linked schematic is the authoritative main-relative write set. P1-P6 may run in parallel in separate lane.sh worktrees. P7 and P8 are sequenced; no package may edit a file outside its Files block.

| Package | Owner and scope | Dependency | Acceptance |
|---|---|---|---|
| [P1](../orders/W270/SCHEMATICS/OS-P1.astra.md) | Common P gates, runtime, currency, chapter index validator | Integrated base | P1 Acceptance |
| [P2](../orders/W270/SCHEMATICS/OS-P2.astra.md) | Retained P00-P03 producers | Integrated base; P1 merged before integration test | P2 Acceptance |
| [P3](../orders/W270/SCHEMATICS/OS-P3.astra.md) | P04-P06 discovery, checked pairs, recovery; NASA baseline | Integrated base; P1/P2 merged before integration test | P3 Acceptance |
| [P4](../orders/W270/SCHEMATICS/OS-P4.astra.md) | P07-P10 editorial, audio policy and graph | Integrated base; P3 option set merged before integration test | P4 Acceptance |
| [P5](../orders/W270/SCHEMATICS/OS-P5.astra.md) | P11-P13 render, delivery supplier, purge | Integrated base; P1/P4 merged before integration test | P5 Acceptance |
| [P6](../orders/W270/SCHEMATICS/OS-P6.astra.md) | W416 Codex bounded-response admission | Integrated base; P1/P2 merged before integration test | P6 Acceptance |
| [P7](../orders/W270/SCHEMATICS/OS-P7.astra.md) | Release, packet, supervisor, deletion and shadow baselines | After P1-P6 merge and focused tests | P7 Acceptance |
| [P8](../orders/W270/SCHEMATICS/OS-P8.astra.md) | W415 offline migration root, adoption transaction and gate registration | After P7 merge | P8 Acceptance |

The parallel count is six. Package dependencies concern integration, not a second owner of a file. New tests and schemas are listed in their owning Files blocks. The exact manifest below is generated from those blocks. Pairwise intersections must remain empty; a nonempty result stops dispatch and requires a new frozen order.

For each implementation lane the director creates a separate plan/orders/<lane-id>/<lane-id>-ORDER.md with Kind: implementation, Worker: gpt-6-luna and Design: plan/orders/W270/SCHEMATICS/OS-P<N>.astra.md; dispatch is only through plan/tools/lane.sh with network flag 0. The director supplies a unique .worktrees/<lane-id> checkout at the integrated base. The schematic is the exact write allowlist. A lane stops on an unlisted file and does not redispatch.

## Integration order

1. Verify each lane's changed paths are a subset of its Files block and each Acceptance command passes. Merge P1, P2, P3, P4, P5, P6 in that order. Rerun adjacency suites after each merge; after P6 run P00-P13 offline contract path.
2. Dispatch P7 on the merged tree; verify baseline four failures and protected release tests. Merge P7.
3. Dispatch P8; use its independent synthetic Git proof with process-only short TEMP. Merge P8; register new protected modules without re-pinning.
4. Run gate integrity, targeted, critical, all and stress suites in a clean worktree with default TEMP except W415 nested-Git tests. Run the full offline P00-P13 real-shape path and contained GPU/ffmpeg rehearsal. Record exact logs, exit status and hashes.
5. Run director zero-cost live checks in REPORT.md section 16. Print real Titanic migration plan read-only; batch the section 17 user ask with its manifest digest. Only an exact authorized later action may commit that migration root. Release/sync/adopt and real EP001 P00-P13 follow current state and gates. No push or platform upload.

## Exact write-set manifest and overlap audit

### P1 (10 paths)

- `build/tools/lib/p_stage_gates.mjs`
- `build/tools/lib/p_stage_runtime.mjs`
- `build/tools/lib/p00_context.mjs`
- `build/tools/lib/p_recovery_resolver.mjs`
- `build/tools/lib/p_chapter_inputs.mjs`
- `build/schemas/RunConfigV1.schema.json`
- `build/schemas/PipelinePolicyV1.schema.json`
- `build/schemas/PipelineStageReceiptV1.schema.json`
- `build/tools/test_p_stage_runtime.mjs`
- `build/tools/test_p_gate_roundtrip.mjs`


### P2 (12 paths)

- `build/tools/p00_bind_qualify.mjs`
- `build/tools/p01_script_evidence.mjs`
- `build/tools/p02_narration_alignment.mjs`
- `build/tools/p03_requirements.mjs`
- `build/tools/lib/p_retained_adapters.mjs`
- `build/tools/lib/script_package.mjs`
- `build/tools/lib/narration_alignment.mjs`
- `build/schemas/NarrationAlignmentV1.schema.json`
- `build/tools/validate_script_package.mjs`
- `build/tools/test_p_retained_boundary.mjs`
- `build/tools/test_p01_chapter_projection.mjs`
- `build/tools/test_p02_p03_roundtrip.mjs`


### P3 (15 paths)

- `build/tools/p04_discovery.mjs`
- `build/tools/p05_checks.mjs`
- `build/tools/p06_inventory_gate.mjs`
- `build/tools/lib/p_media_adapters.mjs`
- `build/tools/lib/p_production_media_services.mjs`
- `build/tools/lib/p_inventory_recovery.mjs`
- `build/tools/lib/p_candidate_evidence.mjs`
- `build/tools/lib/inventory_summary.mjs`
- `build/tools/lib/media_probe.mjs`
- `build/tools/lib/provider_clients.mjs`
- `build/schemas/POverlayOptionSetV1.schema.json`
- `build/tools/test_p03_p06_pipeline.mjs`
- `build/tools/test_p06_production_recovery.mjs`
- `build/tools/test_p04_p06_contract.mjs`
- `build/tools/test_w365_provider_requests.mjs`


### P4 (17 paths)

- `build/tools/p07_allocate.mjs`
- `build/tools/p07_base_allocation.mjs`
- `build/tools/p07_overlay_resolution.mjs`
- `build/tools/p08_gap_resolution.mjs`
- `build/tools/p09_audio_plan.mjs`
- `build/tools/p10_lock_compile.mjs`
- `build/tools/lib/p_chapter_audio.mjs`
- `build/tools/lib/audio_timeline.mjs`
- `build/tools/lib/sfx_autoplace.mjs`
- `build/schemas/ChannelProfileV2.schema.json`
- `build/schemas/PAudioPolicyV1.schema.json`
- `build/schemas/PAudioOptionSetV1.schema.json`
- `build/schemas/PAudioSelectionV1.schema.json`
- `build/tools/test_p07_p11_pipeline.mjs`
- `build/tools/test_p08_gap_resolution.mjs`
- `build/tools/test_p09_production_audio_binding.mjs`
- `build/tools/test_p07_p10_contract.mjs`


### P5 (13 paths)

- `build/tools/p11_render_chapters.mjs`
- `build/tools/p12_delivery.mjs`
- `build/tools/p13_finalize.mjs`
- `build/tools/lib/p_render_adapters.mjs`
- `build/tools/lib/p_chapter_audit.mjs`
- `build/tools/lib/p_delivery_adapters.mjs`
- `build/tools/lib/p_delivery_packaging.mjs`
- `build/tools/lib/p12_delivery_supplier.mjs`
- `build/tools/lib/episode_media_retention.mjs`
- `build/tools/test_p11_render_route.mjs`
- `build/tools/test_p12_p13_pipeline.mjs`
- `build/tools/test_p12_supplier_contract.mjs`
- `build/tools/test_p13_purge_census.mjs`


### P6 (14 paths)

- `build/config/llm_routing.json`
- `build/tools/lib/codex_bounded_response.mjs`
- `build/tools/lib/codex_text_client.mjs`
- `build/tools/lib/p_luna_routes.mjs`
- `build/tools/lib/p_codex_admission_services.mjs`
- `build/tools/lib/llm_limits.mjs`
- `build/schemas/PLunaRouteEvidenceV1.schema.json`
- `build/schemas/PLunaReceiptSetV1.schema.json`
- `plan/tools/p01_luna_canary.mjs`
- `build/tools/test_codex_bounded_response.mjs`
- `build/tools/test_p_codex_admission_services.mjs`
- `build/tools/test_codex_admission_catalogue.mjs`
- `build/tools/test_codex_text_client.mjs`
- `plan/tools/test_p01_luna_canary.mjs`


### P7 (26 paths)

- `plan/tools/ship_release.sh`
- `plan/tools/ship_rehearsal.sh`
- `plan/tools/packet_sync.mjs`
- `plan/tools/install_hooks.sh`
- `plan/tools/retire_worktrees.sh`
- `plan/tools/shadow_run.mjs`
- `plan/tools/shadow_stage_run.mjs`
- `plan/tools/stale_state_sweep.mjs`
- `plan/tools/test_ship_release.mjs`
- `plan/tools/test_ship_rehearsal.mjs`
- `plan/tools/test_shadow_run.mjs`
- `plan/tools/test_shadow_stage_run.mjs`
- `plan/tools/test_stale_state.mjs`
- `build/tools/lib/autopilot_supervisor.mjs`
- `build/tools/lib/job_state.mjs`
- `build/tools/lib/p_pre_run_result.mjs`
- `build/tools/lib/p_readiness.mjs`
- `build/tools/lib/p_pipeline_migration.mjs`
- `build/tools/lib/stale_state.mjs`
- `build/tools/lib/hardening_test_catalog.mjs`
- `build/tools/lib/control_packet.mjs`
- `build/tools/engine_release.mjs`
- `build/tools/test_autopilot_supervisor_p_stage.mjs`
- `build/tools/test_p_pipeline_migration.mjs`
- `build/tools/test_engine_release_train.mjs`
- `build/tools/legacy/test_engine_release_train.mjs`


### P8 (11 paths)

- `build/tools/lib/provider_qualification_release.mjs`
- `build/tools/lib/gate_integrity.mjs`
- `build/tools/production_mode.mjs`
- `build/tools/lib/provider_qualification_migration_root.mjs`
- `plan/tools/plan_qualification_migration_root.mjs`
- `plan/tools/record_qualification_migration_authorization.mjs`
- `build/tools/test_provider_qualification_release.mjs`
- `build/tools/test_provider_qualification_lineage.mjs`
- `build/tools/test_provider_qualification_migration_root.mjs`
- `build/tools/test_production_mode_migration_root.mjs`
- `plan/tools/test_qualification_migration_cli.mjs`

Pairwise intersection: empty for all 28 package pairs (118 unique paths). Checked against the eight Files blocks above. Changed-path subset must be rechecked on lane return.

OS-DESIGN-COMPLETE: yes
