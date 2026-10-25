# W751b lane report

## Status

Implementation is complete in this worktree. The affected suite is not fully green because the change to `treatment_registry.mjs` invalidates the committed engine treatment qualification identity. The W751 design schedules canonical treatment requalification after the batch ship; this lane did not rewrite or re-pin that evidence.

The W751a catalog index is absent in this checkout. `catalogTreatmentRows` emits the requested engine-only warning and returns no catalog rows until W751a provides the index and qualification records. The fixture test exercises three current PASS records, one FAIL record, and one stale record.

## Changes

- Added catalog rows from current PASS qualification records and bound the merged registry hash to the engine registry, catalog index, and PASS-record set.
- Added channel-first catalog policy lookup, documentary avoids, wildcard defaults for the other engine profiles, and active domain-strategy disables.
- Added per-beat catalog ranking to P07/P08, with a twenty-four-item cap, history caps, source-bound visible slot binding, and recorded drop reasons for unbindable slots. P08 compares the catalog rank with the existing engine treatment rank.
- Added fixture coverage for qualification freshness, profile policy, domain disables, beat intent, history caps, slot binding, integrated-item deduplication, and absent-index fallback.

## Changed paths

- `build/config/style_profile_registry.json`
- `build/tools/lib/treatment_registry.mjs`
- `build/tools/lib/catalog_treatments.mjs` (new)
- `build/tools/p07_allocate.mjs`
- `build/tools/p07_base_allocation.mjs`
- `build/tools/p08_gap_resolution.mjs`
- `build/tools/test_w751b_catalog_treatments.mjs` (new)
- `plan/orders/W751b/report.md` (this report)

No other tracked paths were edited. No commit was created.

## Verification

Focused checks passed:

- `node build/tools/test_w751b_catalog_treatments.mjs`
- `node build/tools/test_treatment_registry.mjs`
- `node build/tools/test_p07_base_allocation.mjs`
- `node build/tools/test_p08_gap_resolution.mjs`
- `node --check` on the four changed JavaScript modules
- `git diff --check`

`npm.cmd run test:affected -- --base HEAD` selected 261 tests and ended with `passed=257 failed=4` (exit code 1). The four failures were:

- `build/tools/test_qualification_identity.mjs`: treatment qualification input hash is stale because `treatment_registry.mjs` changed.
- `build/tools/test_w358_p00_p03_real.mjs`: all sixty-two engine treatments were reported `NOT_QUALIFIED` in its qualification-dependent fixture.
- `build/tools/test_w698b_benchmark_binding.mjs`: its qualification-dependent P00 fixture could not find an essential qualified treatment.
- `build/tools/test_p_supervisor.mjs`: timed out in the pool; its standalone rerun passed all twelve safety groups.

The runner also reported `test_p04_transient_classification.mjs` and `test_w722_media_process_pool.mjs` as flaky under load; each passed on its isolated rerun. The three qualification failures require the canonical requalification step and are the remaining acceptance blockers.

Direct-import test coverage for the changed selection surfaces:

- `treatment_registry.mjs`: `test_atmosphere_look_layer.mjs`, `test_camera_parameters.mjs`, `test_capability_registry.mjs`, `test_catalog_adopted_treatments.mjs`, `test_channel_portability.mjs`, `test_comparison_treatment.mjs`, `test_designed_assets.mjs`, `test_designed_scene_qualification.mjs`, `test_map_treatment_schema.mjs`, `test_object_3d.mjs`, `test_p10_param_binders.mjs`, `test_qualification_identity.mjs`, `test_source_page_pairs.mjs`, `test_storyboard_variety.mjs`, `test_treatment_3d_schema.mjs`, `test_treatment_carrythrough.mjs`, `test_treatment_dispatch.mjs`, `test_treatment_fallback.mjs`, `test_treatment_ranking.mjs`, `test_treatment_registry.mjs`, `test_treatment_tracked_annotation.mjs`, `test_w358_p00_p03_real.mjs`, `test_w519_p12_operation_repairs.mjs`, `test_w698b_benchmark_binding.mjs`, and `test_w751b_catalog_treatments.mjs`.
- `p07_allocate.mjs`: `test_p_stage_reuse_ledger.mjs`, `test_p07_base_allocation.mjs`, `test_p07_p10_contract.mjs`, `test_p07_p11_pipeline.mjs`, `test_production_routing.mjs`, `test_shot_splitting.mjs`, `test_storyboard_variety.mjs`, `test_w473_unit_reuse.mjs`, `test_w494_field_contracts.mjs`, `test_w511_media_memory.mjs`, `test_w583_p07_p08_unit_errors.mjs`, and `test_w696e_shot_pacing.mjs`.
- `p07_base_allocation.mjs`: `test_p_stage_reuse_ledger.mjs`, `test_p07_base_allocation.mjs`, `test_p09_audio_route_materialization.mjs`, `test_shot_splitting.mjs`, `test_storyboard_variety.mjs`, `test_w511_media_memory.mjs`, `test_w517_media_fingerprints.mjs`, `test_w583_p07_p08_unit_errors.mjs`, `test_w696e_shot_pacing.mjs`, and `test_w751b_catalog_treatments.mjs`.
- `p08_gap_resolution.mjs`: `test_p_stage_reuse_ledger.mjs`, `test_p07_p11_pipeline.mjs`, `test_p08_gap_resolution.mjs`, `test_production_routing.mjs`, `test_w494_field_contracts.mjs`, `test_w495_p04_sourcing.mjs`, `test_w512_fallback_ladder.mjs`, `test_w515_coverage_reopen.mjs`, `test_w583_p07_p08_unit_errors.mjs`, and `test_w684_seed_and_readers.mjs`.

All selected direct-import tests above passed except the three qualification-dependent failures listed earlier. The legacy importer `build/tools/legacy/test_catalog_adopted_qualification.mjs` is excluded from the affected-test discovery set.

## Shared-file collection rows

`build/tools/lib/gate_file_tiers.mjs`, append these entries to `GATE_FILES_AUTO`:

```text
"build/tools/lib/catalog_treatments.mjs",
"build/tools/test_w751b_catalog_treatments.mjs",
```

No `affected_tests.json` row is required: the runner discovers root `test_*.mjs` files and follows static imports; the final dry run included `test_w751b_catalog_treatments.mjs` and selected all 261 tests. No new rule-registry entry or package script is required.

## Evidence hashes

SHA-256 hashes of the seven implementation and fixture files (report excluded):

| Path | SHA-256 |
|---|---|
| `build/config/style_profile_registry.json` | `82547d074a90f54ef7e3dea5c4b887f827c5776e145b0027837473ab902b0dc5` |
| `build/tools/lib/treatment_registry.mjs` | `41a1fb2e28d8d4e74aab721ed40db27aa4d9ec9c4bd1470a2086a542dc54a2c7` |
| `build/tools/lib/catalog_treatments.mjs` | `f507b727591a4c0f013e2474a0cc8894cf05ba51c3895544fd1c62590175f9fd` |
| `build/tools/p07_allocate.mjs` | `db958b1a0bd61423c8a9d61294ceb866e5280da1986fee3c0954902558f08c3b` |
| `build/tools/p07_base_allocation.mjs` | `85acd6849d735ac756120ef31b8ceace629f4d03b549bb19ae4e2669a6e6d489` |
| `build/tools/p08_gap_resolution.mjs` | `0ee7875819aead7c92a56af69dcda673ec6c0e3c54d880ce8b1481cc48067e63` |
| `build/tools/test_w751b_catalog_treatments.mjs` | `0a44f6b5061335a4609767d038d0caa3da6003c8c0cabee5050b6f4c66d9ab98` |

Starting HEAD: `980c4854c2daf2f2733dba98bd56478ea6aa5a3e`.

## Authority and handoff

- Requested route: `gpt-6-luna`, `xhigh` (from the common order).
- Returned model/effort, output ceiling, usage, request/response IDs, and lane transport IDs: unavailable in this workspace session telemetry.
- Authority mode: Opus-directed bounded W751b implementation order under the user's standing approval statement; Codex execution host.
- Completion: implementation and focused checks complete; full acceptance awaits canonical treatment requalification and a green rerun of the affected suite.
- Next permitted action: director collects the lane and schedules the canonical requalification with the W751 batch ship, then reruns the affected suite. This lane did not run production, release, or qualification actions.

The implementation hash for W751a qualification records is computed from sorted normalized `[path, sha256]` file-hash pairs. The absent W751a index/records prevented validation of that formula against its publisher; align it with W751a before enabling catalog rows.
