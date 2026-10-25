# W753a implementation report

## Result

Added the look-layer and spatial-routing adapters, the P08 transparent-image work-order bridge, and the W753a wiring test. P03 now tags spatial requirements after visual planning, so a planned map or diagram role is visible to routing. Non-spatial rows pass through unchanged. If a temporary/older P03 fixture lacks the spatial policy files, P03 records the recognized kind with no precomputed modes; P04 still resolves modes from its current policy and fails closed when that policy is unavailable.

P04, P08, P10, the render adapter, and shared test/gate registries were left untouched as ordered. Their exact collection hooks and registry rows are below.

## Collection hooks

### P04 spatial catalog discovery

In `build/tools/p04_discovery.mjs`, import `addSpatialCatalogCandidates` from `./lib/p_spatial_routing.mjs`. At the frontier merge after shot-bank candidates and before the existing `candidateRecords = ...map(reprojectCandidateRights)` line (currently line 473), add:

```js
frontier = await addSpatialCatalogCandidates({context, requirements: opportunities.items, frontier});
```

The adapter appends standard P04 query/candidate ledger rows. It accepts only items with item-level source version, verified content SHA-256, rights evidence, attribution and spatial ranking scores; `validateSpatialAssetProvenance` and `CandidateV2` validation must pass. Rejected items retain a reason in the query row. Catalog egress is disabled unless P04 supplies `context.services.spatialCatalogLoader` (or a typed provider loader in `spatialCatalogLoaders`/`spatialCatalogs`).

The Natural Earth map fixture reaches `discoverMotionOptions` as a normal P04 candidate. The current spatial policy has no diagram/cutaway mode or provider preference. The diagrams adapter is present, but routing correctly emits no diagram catalog candidate until that policy route is defined. No provider or mode was invented for this order.

### P10 look layer and media style

In `build/tools/p10_lock_compile.mjs`, import `applyLookLayerToBeats` and `applyLookLayerToRenderGraph` from `./lib/p10_look_layer.mjs`. After the final enhancement rebind (currently line 261) and before `validateOnScreenNumbers` (line 263), add:

```js
const lookLayer = applyLookLayerToBeats({context, allocation: boundAllocation, chapters: alignment.chapters, channelIdentity: context.profile});
const lookBound = applyLookLayerToRenderGraph({renderGraph: compiled.renderGraph, lookLayer, assetManifest: finalAssets});
compiled.renderGraph = lookBound.renderGraph;
compiled.assetClosure = lookBound.assetClosure;
```

The returned set is deterministic and hashed, contains per-beat grade/effects/provenance, and reports adjacent real-media grade consistency per chapter. Graph binding is restricted to visual image/video assets; designed graphics, text-like assets, audio, and evidence grades are not filtered. Atmosphere runs only when the resolved channel look enables it through grain, vignette, or texture, and `look_layer.mjs` applies its CAPS.

The P11 HTML renderer currently ignores `treatmentParameters.lookLayer.gradeCss`. To apply the bound grade as CSS on the media element only, in `build/tools/lib/p_render_adapters.mjs` import `applyLookGradeToMediaStyle` from `./p10_look_layer.mjs` and replace the media branch's current line 177 with:

```js
const framingStyle = applyLookGradeToMediaStyle(node, pVisualFramingStyle(node));
```

This helper validates the filter against the existing grade allowlist before appending it to the image/video style. The renderer integration is required for the CSS grade to appear in rendered output. Atmosphere effects are bound into graph parameters but are not materialized by the current renderer; the director needs to choose the existing effect-render path at collection.

### P08 transparent-image work orders

`build/tools/p08_gap_resolution.mjs` does not import or call `image_work_orders.mjs`, `syncTransparentImageWorkOrders`, or `GENERATE_TRANSPARENT_IMAGE`; the added test checks this directly. P08 therefore has no current equivalent transparent-image work-order path.

In `build/tools/p08_gap_resolution.mjs`, import `syncP08TransparentImageWorkOrders` from `./lib/p08_image_work_orders.mjs`. After P08 has finalized and validated `resolutions`, immediately before its output `const base = ...` (currently line 381), add:

```js
await syncP08TransparentImageWorkOrders({context, resolutions, workOrderInputs: context.services?.p08TransparentImageWorkOrderInputs || {}});
```

For each selected generated residual, the dispatcher must supply `packetFile` and `artifactFile` under `context.services.p08TransparentImageWorkOrderInputs[residualId]`. Missing bindings fail closed; ordinary and non-generated resolutions create no work order. The work order uses stage `P08`, requires an alpha-preserving transparent raster and manifest, and is idempotently synchronized.

## Shared-file rows for collection

### `build/tools/lib/gate_file_tiers.mjs`

Add these paths to `GATE_FILES_AUTO` beside the existing P03/P10/P08 implementation entries:

```js
"build/tools/lib/p10_look_layer.mjs",
"build/tools/lib/p_spatial_routing.mjs",
"build/tools/lib/p08_image_work_orders.mjs",
"build/tools/test_w753a_wiring.mjs",
```

P03/P04/P08/P10 entry files already appear in `GATE_FILES_AUTO`.

### `build/config/affected_tests.json`

Add or update these exact `mappings` rows (merge rows when the path already exists):

```json
{"path":"build/tools/p03_requirements.mjs","tests":["build/tools/test_p02_p03_roundtrip.mjs","build/tools/test_p03_p06_pipeline.mjs","build/tools/test_p03_requirements.mjs","build/tools/test_production_routing.mjs","build/tools/test_p_stage_reuse_ledger.mjs","build/tools/test_shot_splitting.mjs","build/tools/test_w358_p00_p03_real.mjs","build/tools/test_w619_claim_levels.mjs"]}
{"path":"build/tools/p04_discovery.mjs","tests":["build/tools/test_p03_p06_pipeline.mjs","build/tools/test_p04_budget_carry.mjs","build/tools/test_p04_candidate_conflict.mjs","build/tools/test_p04_circuit_lockout.mjs","build/tools/test_p04_discovery_routing.mjs","build/tools/test_p04_demand.mjs","build/tools/test_p04_frontier.mjs","build/tools/test_p04_frontier_scale.mjs","build/tools/test_p04_handoff_edges.mjs","build/tools/test_p04_model3d_routing.mjs","build/tools/test_p04_protected_kinds.mjs","build/tools/test_p04_provider_degrade.mjs","build/tools/test_p04_transient_classification.mjs","build/tools/test_page_resume.mjs","build/tools/test_perf_invariants.mjs","build/tools/test_production_routing.mjs","build/tools/test_p_stage_reuse_ledger.mjs","build/tools/test_stage_wallclock_overhead.mjs","build/tools/test_stage_wallclock_review.mjs","build/tools/test_w495_p04_sourcing.mjs","build/tools/test_w511_media_memory.mjs","build/tools/test_w529_p04_speed.mjs","build/tools/test_w681_query_anchors.mjs","build/tools/test_w690l_authoring_front_end.mjs","build/tools/test_w753a_wiring.mjs"]}
{"path":"build/tools/lib/p10_look_layer.mjs","tests":["build/tools/test_w753a_wiring.mjs"]}
{"path":"build/tools/lib/p_spatial_routing.mjs","tests":["build/tools/test_w753a_wiring.mjs"]}
{"path":"build/tools/lib/p08_image_work_orders.mjs","tests":["build/tools/test_w753a_wiring.mjs"]}
{"path":"build/tools/test_w753a_wiring.mjs","tests":["build/tools/test_w753a_wiring.mjs"]}
{"path":"build/tools/p10_lock_compile.mjs","tests":["build/tools/test_render_graph_compile.mjs","build/tools/test_w753a_wiring.mjs"]}
{"path":"build/tools/lib/p_render_adapters.mjs","tests":["build/tools/test_p11_render_route.mjs","build/tools/test_p07_p11_pipeline.mjs","build/tools/test_w753a_wiring.mjs"]}
{"path":"build/tools/p08_gap_resolution.mjs","tests":["build/tools/test_p08_gap_resolution.mjs","build/tools/test_w753a_wiring.mjs"]}
```

`build/config/rule_registry.json` needs no row: this change adds no policy rule or prose-source coverage. `package.json` needs no row or command: the acceptance test runs directly with Node.

## Verification

`node build/tools/test_w753a_wiring.mjs` passed. The test covers deterministic media-only look binding and CSS, map catalog candidate provenance through P04 option discovery, non-spatial pass-through, and P08 transparent-image work-order validation.

All 28 existing tests importing `p03_requirements.mjs` or `p04_discovery.mjs` passed. After moving P03 tagging to follow visual-plan enrichment, the eight P03-linked tests plus the W753a test were rerun: 9 passed, 0 failed.

The mappings include all 29 direct importer paths plus the already-registered `test_p04_protected_kinds.mjs`; the directly shared existing test `test_p03_p06_pipeline.mjs` is listed under both modules.

## Worktree scope

Changed paths are limited to the W753a files: `build/tools/p03_requirements.mjs`, the three new library modules, `build/tools/test_w753a_wiring.mjs`, and this report. No commit was made. `git diff --stat` reports the tracked P03 call-site change; new files remain untracked until collection.
