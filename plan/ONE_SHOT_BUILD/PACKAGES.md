# OS-AMEND package manifest

Basis: integrated engine HEAD `6eb2c9da17ef66a776925e376a3493cbc9f4ee7d`. Each linked `Files:` block is the exact main-relative write allowlist. The W418-W423 implementation lanes can run in parallel in separate `plan/tools/lane.sh` worktrees; W424 and W425 follow in order. The old OS-P1..OS-P8 reports are historical evidence.

| Package | Scope | Dependency |
|---|---|---|
| [W418](../orders/W270/SCHEMATICS/W418.astra.md) (P1) | Common P gates, runtime, schemas, currency, chapter index | Integrated base |
| [W419](../orders/W270/SCHEMATICS/W419.astra.md) (P2) | Retained P00-P03 producers | Integrated base; W418 before integration test |
| [W420](../orders/W270/SCHEMATICS/W420.astra.md) (P3) | P04-P06 discovery, checked pairs, recovery; NASA baseline | Integrated base; W418/W419 before integration test |
| [W421](../orders/W270/SCHEMATICS/W421.astra.md) (P4) | P07-P10 editorial, audio policy and graph | Integrated base; W420 option set before integration test |
| [W422](../orders/W270/SCHEMATICS/W422.astra.md) (P5) | P11-P13 render, delivery supplier, purge | Integrated base; W418/W421 before integration test |
| [W423](../orders/W270/SCHEMATICS/W423.astra.md) (P6) | Codex bounded-response admission | Integrated base; W418/W419 before integration test |
| [W424](../orders/W270/SCHEMATICS/W424.astra.md) (P7) | Release, packet, supervisor, deletion and shadow baselines | After W418-W423 merge |
| [W425](../orders/W270/SCHEMATICS/W425.astra.md) (P8) | Offline migration root, adoption and gate registration | After W424 merge |

The parallel count is six. The director creates `plan/orders/W<ID>/W<ID>-ORDER.md` for each lane with `Kind: implementation`, `Worker: gpt-6-luna`, and `Design: plan/orders/W270/SCHEMATICS/W<ID>.astra.md`, then dispatches through `plan/tools/lane.sh` with network flag `0`. The separate `.worktrees/W<ID>` checkout starts from the integrated base. A lane never edits a path outside its Files block, redispatches, or decides a new interface. The `W[0-9]+` IDs satisfy `prepare_lane_dependencies.mjs` lane-name admission.

## Frozen cross-package interfaces

- W421 owns optional `ChannelProfileV2.audioPolicyRef={path,sha256}` and PAudioPolicyV1. W418 copies the approved pair into frozen `PipelinePolicyV1.audioPolicyRef` and `audioPolicyHash`; W419 P00 emits that snapshot. Absence permits P00 and causes a typed P09 block.
- W420 owns P06 `overlay-options` / POverlayOptionSetV1. W421 P07 consumes its exact source, pair, rights, materialization and check IDs; W418 validates the census.
- W421 exports `derivePAudioCueInputs({allocation,alignment,optionSet,selection,audioPolicy})` from `build/tools/p09_audio_plan.mjs`. W418 P09 gate imports it. P09 `options.requirements`, `options.audioPolicyHash`, `selection.selections`, and `selection.audioPolicyHash` are persisted inputs to both producer and gate.
- W421 writes P10 `chapter-input-index` and `chapter-input:<id>`; W418 validates the exact child census; W422 P11 consumes it. W422 creates the P12 supplier with its three named exports and W418 validates actual delivery evidence.
- W423 offline tests inject a launcher and fake spawn. Production requires the existing contained pinned CLI resolver and separate genuine account-bound zero-charge billing evidence. The director live canary requires independent account-bound zero-charge evidence before its single request and then records current authentication; missing evidence blocks without a call.
- W424 creates the nonlegacy release-train test; W425 consumes it and registers all new evidence-policy paths exactly once.

## Integration order

1. Check each changed-path subset and its Acceptance commands. Merge W418, W419, W420, W421, W422, W423 in that order; run adjacent contracts after each merge and the offline P00-P13 path after W423. Apply and review the historical P3 draft patch only in W420, following its Draft disposition.
2. Dispatch W424 after the first six are merged; run its baseline and protected release tests, then merge.
3. Dispatch W425 on that tree; run the independent synthetic Git proof with process-only short TEMP, then merge.
4. Run gate integrity, targeted, critical, all and stress suites in a clean worktree with default TEMP except W425 nested-Git tests. Run the full offline P00-P13 real-shape path and contained GPU/ffmpeg rehearsal. Record exact logs, exit status and hashes.
5. Run director zero-cost live checks described in `plan/ONE_SHOT_BUILD/REPORT.md` section 16. Print the real Titanic migration plan read-only; present the section 17 target-specific request with its manifest digest. A later exact order is needed for that migration write. Release/sync/adopt and real EP001 stages follow current gates. No push or platform upload.

## Exact write-set manifest and overlap audit

### W418 (P1, 13 paths)

- `build/tools/lib/p_stage_gates.mjs`
- `build/tools/lib/p_stage_runtime.mjs`
- `build/tools/lib/p_pipeline_policy.mjs`
- `build/tools/lib/p00_context.mjs`
- `build/tools/lib/p_recovery_resolver.mjs`
- `build/tools/lib/p_chapter_inputs.mjs`
- `build/schemas/RunConfigV1.schema.json`
- `build/schemas/PipelinePolicyV1.schema.json`
- `build/schemas/PipelineStageReceiptV1.schema.json`
- `build/schemas/CommonErrorV1.schema.json`
- `build/schemas/PipelineStageResultV1.schema.json`
- `build/tools/test_p_stage_runtime.mjs`
- `build/tools/test_p_gate_roundtrip.mjs` (create)

### W419 (P2, 12 paths)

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
- `build/tools/test_p01_chapter_projection.mjs` (create)
- `build/tools/test_p02_p03_roundtrip.mjs` (create)

### W420 (P3, 15 paths)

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
- `build/schemas/POverlayOptionSetV1.schema.json` (create)
- `build/tools/test_p03_p06_pipeline.mjs`
- `build/tools/test_p06_production_recovery.mjs`
- `build/tools/test_p04_p06_contract.mjs` (create)
- `build/tools/test_w365_provider_requests.mjs`

### W421 (P4, 17 paths)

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
- `build/schemas/PAudioPolicyV1.schema.json` (create)
- `build/schemas/PAudioOptionSetV1.schema.json`
- `build/schemas/PAudioSelectionV1.schema.json`
- `build/tools/test_p07_p11_pipeline.mjs`
- `build/tools/test_p08_gap_resolution.mjs`
- `build/tools/test_p09_production_audio_binding.mjs`
- `build/tools/test_p07_p10_contract.mjs` (create)

### W422 (P5, 13 paths)

- `build/tools/p11_render_chapters.mjs`
- `build/tools/p12_delivery.mjs`
- `build/tools/p13_finalize.mjs`
- `build/tools/lib/p_render_adapters.mjs`
- `build/tools/lib/p_chapter_audit.mjs`
- `build/tools/lib/p_delivery_adapters.mjs`
- `build/tools/lib/p_delivery_packaging.mjs`
- `build/tools/lib/p12_delivery_supplier.mjs` (create)
- `build/tools/lib/episode_media_retention.mjs`
- `build/tools/test_p11_render_route.mjs`
- `build/tools/test_p12_p13_pipeline.mjs`
- `build/tools/test_p12_supplier_contract.mjs` (create)
- `build/tools/test_p13_purge_census.mjs` (create)

### W423 (P6, 14 paths)

- `build/config/llm_routing.json`
- `build/tools/lib/codex_bounded_response.mjs`
- `build/tools/lib/codex_text_client.mjs`
- `build/tools/lib/p_luna_routes.mjs`
- `build/tools/lib/p_codex_admission_services.mjs`
- `build/tools/lib/llm_limits.mjs`
- `build/schemas/PLunaRouteEvidenceV1.schema.json`
- `build/schemas/PLunaReceiptSetV1.schema.json`
- `plan/tools/p01_luna_canary.mjs` (create)
- `build/tools/test_codex_bounded_response.mjs`
- `build/tools/test_p_codex_admission_services.mjs`
- `build/tools/test_codex_admission_catalogue.mjs`
- `build/tools/test_codex_text_client.mjs`
- `plan/tools/test_p01_luna_canary.mjs` (create)

### W424 (P7, 26 paths)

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
- `build/tools/test_autopilot_supervisor_p_stage.mjs` (create)
- `build/tools/test_p_pipeline_migration.mjs`
- `build/tools/test_engine_release_train.mjs` (create)
- `build/tools/legacy/test_engine_release_train.mjs`

### W425 (P8, 11 paths)

- `build/tools/lib/provider_qualification_release.mjs`
- `build/tools/lib/gate_integrity.mjs`
- `build/tools/production_mode.mjs`
- `build/tools/lib/provider_qualification_migration_root.mjs` (create)
- `plan/tools/plan_qualification_migration_root.mjs` (create)
- `plan/tools/record_qualification_migration_authorization.mjs` (create)
- `build/tools/test_provider_qualification_release.mjs`
- `build/tools/test_provider_qualification_lineage.mjs`
- `build/tools/test_provider_qualification_migration_root.mjs` (create)
- `build/tools/test_production_mode_migration_root.mjs` (create)
- `plan/tools/test_qualification_migration_cli.mjs` (create)

Pairwise intersection: empty for all 28 package pairs (121 unique paths). Checked against the eight Files blocks above. New paths are marked create in their owner schematic and here. Changed-path subset must be checked again on lane return.

OS-AMEND-COMPLETE: yes
