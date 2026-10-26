# W755b implementation report

## Result

Completed the remaining W755a implementation in the W755a worktree at HEAD `7ab9951aa59bca750c187cabbae4805d144b0560`.

- The fill order is `real-footage` → `reviewed-still` → `catalog-treatment` → `generated-illustration`.
- P07 filters retired evidence-card/text-card choices and requires still media to bind a qualified image treatment. Source documents are treated as stills by both P07 and P08.
- A catalog-treated still stays in the `reviewed-still` rung. A source-free designed asset remains `catalog-treatment`.
- P08 only offers an illustration residual after the real-source ladder is empty and the generated-residual policy permits it. Each option binds a beat, a qualified catalog image treatment, an illustration label, `claimsRealPhoto: false`, and a hash-bound Codex image packet. P08 counts selected illustrations in `PGapResolutionSetV1` and fails closed if a gap has neither a selected candidate nor a valid illustration residual.
- P10 and P11 reject retired card treatments. Long third-party runs now name catalog treatments, maps, charts/data, 3D, annotations, callouts, lower thirds, and treatments over reviewed media as original elements.
- The P04 demand schema accepts the old optional `evidenceCard` counter so prior P04 artifacts remain readable; current demand output no longer emits that counter or treats cards as a fill kind.

## Content kinds emitted

W766 should register both the four P04 semantic fill kinds and the source kinds they cover. P04 counts only these four fill values:

| Fill rung | P04 visual-mix kind | Source `mediaType` / inventory `kind` | P08 or treatment binding |
| --- | --- | --- | --- |
| Real footage | `footage` | `video`, `footage`; P04 also normalizes `open-video` to `video` | Existing provider source and rights evidence |
| Reviewed still | `still` | `image`, `still`, `photo`, `document`, `archival-image`, `archival-still`; P04 normalizes `open-photo`, `map`, `document`, and `diagram` to `image` | Must bind a qualified image treatment. This covers camera motion, parallax, reveal, annotation/highlight, and image-look treatments over the source still |
| Catalog treatment | `designed` | Source-free designed inventory uses `designed`; P07 can also place bound `data` and `model3d` sources (aliases `model`, `3d`, `glb`, `gltf`) through a qualified treatment | Catalog choices bind `catalogItemId` and `treatmentId`. Emitted examples include maps, charts/data, diagrams, 3D models, comparisons, callouts, and annotations. These are catalog treatments rather than evidence-card fills |
| Generated illustration | `generated` | P08 resolution uses `selectedGeneratedResidualId`; work order `GENERATE_TRANSPARENT_IMAGE`; artifact type `transparent-image`; output PNG | Metadata says `visualLabel: illustration`, `illustrativeOnly: true`, and `claimsRealPhoto: false`; it binds the selected beat and qualified catalog image treatment and is counted in `generatedIllustrationCount` |

The P04 kind enum is exactly `footage`, `still`, `designed`, and `generated`. Its visual source aliases are `open-video`, `open-photo`, `still`, `map`, `document`, and `diagram`; other source kinds retained by the allocator include `video`, `footage`, `image`, `photo`, `archival-image`, `archival-still`, `data`, and `model3d` plus the 3D aliases above. Qualified catalog `treatmentId` values are data-driven; the placement remains a catalog treatment, or a reviewed still when the treatment dresses a source image/document. Raw provider `sourceType` values remain provenance and are not rewritten by this change. `evidence-card` and `text-card` are rejected, not emitted. The P04 schema's optional legacy `evidenceCard` counter is read compatibility only. Overlay and presentation layers keep their own graph kinds downstream; they do not create extra P04 fill values.

## Retained non-P card references

`build/tools/lib/evidence_card.mjs` remains for historical S-stage/adapted code; it is disconnected from the P07-P12 fill path. Remaining callers include `author_media_plan_generic_impl.mjs`, `author_storyboard_draft.mjs`, `compile_storyboard.mjs`, `media_census.mjs`, `resolve_review_gaps.mjs`, `validate_media_plan.mjs`, `lib/treatment_ladder_identity.mjs`, and the legacy supervisor residual classifier. `lib/scene_bindings.mjs` retains legacy card claim/source bindings. The P path has explicit P07 offer filtering plus P10/P11 rejection guards; the S-stage compatibility references are not selectable P stages.

`test_media_role_policy.mjs` and `test_evidence_card.mjs` still cover those historical S-stage role/spec/render helpers; they do not assert that cards remain a P-stage fill. The channel's old `visualMixTargets.byChannel.titanic-works.maxEvidenceCardShare` value is retained unchanged for locked-target identity. Its former enforcement is removed; only the fill-priority cap is deleted from `visualFillPriority`.

## EP001 state and identity inputs checked

This checkout contains no active EP001 P-stage state to revalidate: `build/episode_cursor.json` is idle with `episode: null`; `build/production_mode.json`, `production/jobs`, `production/reservations/EP001`, and `build/runtime/pipeline/EP001` are absent. No production resume, release, channel sync, or receipt mutation was run. Thus no live EP001 receipts were changed by this lane, but this worktree cannot prove the channel project's P01-P06 receipts.

The engine identity path was checked: P00 freezes `build/config/media_review_policy.json`, and `build/tools/lib/p_engine_rebind.mjs` maps that input to consuming stage P03. Its hash changes with this ladder update, so engine adoption must check the active channel's rebind evidence before claiming P01-P06 preservation. This order does not authorize editing the shared component map. P04 old-artifact schema compatibility is retained and covered by the W755a fixture.

## Shared-file rows (left unchanged as ordered)

### `build/tools/lib/gate_file_tiers.mjs`

Existing `GATE_FILES_HARDCODED` rows include:

| Line | Path |
| ---: | --- |
| 130 | `build/schemas/P04DemandSetV1.schema.json` |
| 268 | `build/config/media_review_policy.json` |
| 584 | `build/tools/lib/image_treatment.mjs` |
| 611 | `build/tools/lib/image_work_orders.mjs` |
| 807 | `build/tools/lib/p_chapter_audit.mjs` |
| 930 | `build/tools/lib/p04_demand.mjs` |
| 1040 | `build/tools/generate_image_codex.mjs` |
| 1091 | `build/tools/lib/platform_compliance.mjs` |
| 1249 | `build/tools/p10_lock_compile.mjs` |
| 1263 | `build/tools/lib/p_render_adapters.mjs` |
| 1343–1350 | `build/tools/p07_base_allocation.mjs`, `build/tools/p08_gap_resolution.mjs`, `build/tools/lib/p08_image_work_orders.mjs` |
| 1374 | `build/schemas/PGapResolutionSetV1.schema.json` |

### `build/config/affected_tests.json`

Existing applicable mappings:

| Changed path | Existing tests |
| --- | --- |
| `build/tools/lib/p_render_adapters.mjs` | `test_title_safe_containment`, `test_p11_render_route`, `test_p07_p11_pipeline`, `test_w753a_wiring`, `test_w753e_collection` |
| `build/tools/lib/p_chapter_audit.mjs` | `test_title_safe_containment`, `test_p11_render_route`, `test_p07_p11_pipeline` |
| `build/tools/lib/p08_image_work_orders.mjs` | `test_w753a_wiring`, `test_w753e_collection` |
| `build/tools/p10_lock_compile.mjs` | `test_render_graph_compile`, `test_w753a_wiring`, `test_w753e_collection` |
| `build/tools/p08_gap_resolution.mjs` | `test_p08_gap_resolution`, `test_w753a_wiring`, `test_w753e_collection` |
| `build/tools/lib/visual_fill_priority.mjs` | `test_visual_fill_priority` |
| `build/tools/lib/media_role_policy.mjs` | `test_media_role_policy` |
| `build/config/media_review_policy.json` | `test_media_role_policy`, `test_review_scoring`, `test_rule_registry`, `test_architecture_regressions`, `test_resume_anytime`; a second row adds `test_terminal_review_recovery` |
| `build/tools/generate_image_codex.mjs` | `test_codex_image_route` |
| `build/schemas/*.schema.json` | `test_artifact_set_schema_sync` |
| `engine/tests/test_w07_c_media_planning.mjs` | `engine/tests/test_w07_c_media_planning.mjs` |

`test_w755a_fill_ladder.mjs` is run directly by this order; no shared test mapping was added.

### `build/config/rule_registry.json`

Existing row `visual-fill-priority-is-gated-at-census` has this statement:

> Every video follows the ordered visual fill ladder from real footage through a reviewed still and a content matched catalog treatment to a limited generated illustration; plain evidence cards remain a capped last resort, with treatment variety and target mix measured at S18.

Proposed statement for the next authorized shared-file update:

> Every visual-primary allocation follows the ordered ladder from real footage through a reviewed still with a qualified image treatment, a content-matched catalog treatment, and a generated illustration as the last resort; evidence-card and text-card fills are rejected, and treatment variety and target mix are checked at census.

The row's existing enforcement references are `build/tools/media_census.mjs:validateVisualFillPriority`, `engine/stages/S18/media-census/media_census_stage.mjs:validateVisualFillPriority`, `build/tools/lib/visual_fill_priority.mjs:validateVisualFillPriority`, `build/tools/test_visual_fill_priority.mjs`, and `engine/tests/test_w07_c_media_planning.mjs`. The test assertions now reject the retired card path; the registry wording and assertion symbols remain for the shared-file owner to update.

## Verification

- `node build/tools/test_w755a_fill_ladder.mjs` — passed; includes four-rung order, P07 card exclusion, image-treatment requirement for stills/documents, generated-image work order binding/count, no-fill fail-closed assertion, legacy P04 artifact compatibility, and census.
- `node build/tools/test_w753c_wiring_census.mjs` — passed: 791 production modules, 704 reachable, 87 documented exceptions.
- `node build/tools/test_w753e_collection.mjs` — passed.
- `node build/tools/test_p08_gap_resolution.mjs` — passed.
- `node build/tools/test_media_role_policy.mjs` — passed after updating the expected originality reason.
- `node build/tools/test_p07_base_allocation.mjs` — passed after binding the image fixture to the registered `still-motion` treatment.
- `node build/tools/test_visual_fill_priority.mjs`, `node engine/tests/test_w07_c_media_planning.mjs`, and `node build/tools/test_rule_registry.mjs` — passed.
- `npm.cmd run test:affected -- --base HEAD` — 351 passed, 6 failed. Two are the known stale/missing catalog treatment qualification blockers described in `plan/orders/W751a/COLLECTED`: `test_w358_p00_p03_real.mjs` reports `NOT_QUALIFIED:62`; `test_w698b_benchmark_binding.mjs` reports that its temporary catalog qualifier is absent and no essential treatment is qualified. The remaining failures are `test_hyperframes_catalog.mjs` (expected 5, actual 4), `test_maintenance.mjs` (`hyperframesRegistry`), `test_undefined_identifiers.mjs` (12 unresolved identifiers in the W751a `catalog_item_qualification.mjs`), and `test_w360_committed_provider_eligibility.mjs` (the W756 Sketchfab row is enabled but absent from the fixture expectation). These four are outside the W755a file scope, so the full-suite acceptance remains open.

## Changed paths

The 27 tracked modified files shown by `git diff --stat` are within the W755a file scope. New worktree files are `build/tools/test_w755a_fill_ladder.mjs` and this report; the pre-edit inventory at `plan/orders/W755a/report.md` remains intact. No shared gate/test/rule registry files were edited.
