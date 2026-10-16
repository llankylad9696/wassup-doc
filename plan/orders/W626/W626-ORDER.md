# W626 - Designed (no-media) beats end to end: data-fed maps, charts, stat callouts, evidence cards (F19)

Authority: user one-shot mandate 2026-10-16 ("identify all flaws, fix all, one ship, run EP001"; "Fix all before the ship").
Kind: complex
START FROM: HEAD d5990ca (includes 3306319 W624, 0abc665 loader fix, 501133b F20, 32c329f F18). Read build/tools/CLAUDE.md and build/config/CLAUDE.md first.
HISTORY: (read, do not redo) plan/HANDOFF_CODEX_20261004.md UPDATE 364-366. A Claude-subagent attempt left nothing. A Codex Sol attempt (18:03-18:23) was cut off by a Codex usage limit and LEFT A PARTIAL DIFF in this worktree (git status): review it against this order, keep what is right, finish the rest; do not discard it. F20 (P03 scheduling) and F18 (claim-aware ladder) are already committed: do not touch them.
Acceptance: every numbered line in the ## Acceptance section below, all run, results pasted in the report.
Director: Opus (design below is decided; implement it, do not redesign). START FROM: main HEAD (after 3306319, W624 collected).
Read build/tools/CLAUDE.md, build/config/CLAUDE.md, plan/orders/W624/W624-REPORT.md and plan/ONE_SHOT_BUILD/FLAW_MAP_20261016.md F19 first.

## Verified facts (director code trace 2026-10-16 17:00)
- P06 counts a data-fed shot as COVERED: inventory_summary.mjs `dataFedTreatments` / `abstractDataFed` (W620, W624 rule
  data-fed-qualified-treatment-coverage). But `usable` rows only come from media candidates with P05 checks.
- P07 (p07_base_allocation.mjs) only offers candidate/treatment pairs from `inventory.usable`; W624 made a unit with no common pair a
  typed COVERAGE_BLOCK. So a data-fed map/chart shot with no media row cannot be allocated.
- render_graph.mjs requires an asset (assetByCandidate) for every beat's candidateId.
- P10 (p10_lock_compile.mjs) `resolveTreatmentFallbacks` + `bindAllocationDataValues` (lib/p_data_values.mjs) bind only coordinates and
  labels (COORDINATE_TREATMENT_BINDINGS: map-locator, map-route, globe-corridor; NOT map-choropleth). The MapLibre map treatments also
  require pmtilesFile/style/sprite/glyph + sha256s, attribution, zoomBounds, geodataBinding, cameras (registry paramsSchema). Nothing in
  P00-P13 produces those: lib/map_tiles.mjs and lib/geodata_bundle.mjs are only reached from S-era storyboard tools. So every map beat
  fails P10 PARAMS_INVALID and falls back or blocks.
- evidence-card renders through the adapter in lib/evidence_card.mjs (fixed today, 6338d5b).

## Design (implement exactly)
1. Designed candidate. P06 emits, for every opportunity whose `dataFedTreatments(op)` is non-empty, one deterministic designed
   inventory row: candidateId `designed:<first 24 hex of sha256(canonical {opportunityId, treatmentIds, dataValueSetHash})>`,
   kind `designed`, provenance `project-designed`, rights state VALUE (project-designed; data sources carried as provenance),
   treatmentOptions = the data-fed treatments. Same for an opportunity whose ladder/visual plan names evidence-card with source-claim
   refs. Schemas (InventorySummaryV1, CoverageMatrixV1) accept the kind. The designed row never satisfies a literal footage requirement
   that has no data-fed treatment (W620 rule unchanged).
2. P07 offers designed rows like any other usable row (common-pair rule from W624 applies); the P07 prompt/ranking text states a designed
   candidate is a data-driven graphic with no source media. Editorial authors chart/stat/evidence-card parameterOptions from the bound
   claim evidence exactly as today.
3. P10 designed assets. Before render_graph, materialize each designed beat into an asset row in the combined asset manifest:
   assetId = candidateId, sourceHash = sha256 of the canonical bound params (and bundle manifest bytes for maps), rightsReceipt =
   project-designed + the data sources' rights (Natural Earth public domain; basemap attribution string from the tile source),
   geometry = full frame, no download. For map-locator / map-route / map-choropleth / globe-corridor, call the existing geodata path
   (geodata_bundle.assembleGeodataBundle + map_tiles.acquireMapTileBundle, bounded network, ledgered) to build a hash-bound bundle under
   assets/<EP>/maps/<candidateId>/ and fill pmtiles/style/sprite/glyph/attribution/zoomBounds/geodataBinding/cameras from it (cameras
   from the bound coordinates' bbox; choropleth bbox from the joined regions). Add the missing choropleth row to the P04-values binding
   (regions from the opportunity's sourced region values; W627 adds admin-1/US-state joins in geodata_adapters/acquisition - call their
   functions, do not edit those files). Reuse: a bundle whose manifest hash matches is reused, never rebuilt (W454 reuse-everywhere).
4. P11/gen renders a designed beat with no media layer (treatment fragment only). Verify gen.mjs handles a node whose asset has no media
   file; fix only if it does not.
5. Purge: designed bundles are episode assets (selected-asset lifetime) and are purged at P13 like other episode media (no local library).

## Files you own
build/tools/lib/inventory_summary.mjs, build/tools/p06_inventory_gate.mjs, build/tools/lib/p_stage_gates/P06.mjs,
build/tools/p07_base_allocation.mjs, build/tools/lib/p_stage_gates/P07.mjs, build/tools/p10_lock_compile.mjs,
build/tools/lib/p_data_values.mjs, build/tools/lib/render_graph.mjs, build/tools/lib/treatment_fallback.mjs,
new build/tools/lib/p_designed_assets.mjs (+ register in lib/gate_file_tiers.mjs and build/config/affected_tests.json), the schemas named
above, build/gen.mjs (only if item 4 needs it), their tests, plan/tools/rehearse_ep001_downstream.mjs.
Do NOT edit: p07_allocate.mjs and p03_*.mjs (W628, director), geodata_adapters/bundle/acquisition and treatments/* (W627/W625).

## Acceptance
1. node --check every changed file; focused tests with new assertions: designed row emitted only for data-fed ops; P07 allocates a
   designed map beat; P10 builds a designed asset + full map params that pass validateTreatmentParams for map-route and map-locator
   (use a recorded/fixture tile bundle in tests: no network in tests); choropleth binding row; render_graph accepts the designed asset.
2. Contained rehearsal: `node plan/tools/rehearse_ep001_downstream.mjs` (its SYNTHETIC seed) runs P06->P10 with at least one designed
   map beat, one chart beat and one evidence-card beat reaching the compiled render graph; then one LIVE map bundle build (real tile
   fetch, bounded) for a Hoover Dam map-locator, and a GPU fixture/chapter render of that beat via the project wrapper (--gpu). Read the
   frame and confirm the map is right.
3. test_rule_registry (add rule row "designed-beats-materialize" with its enforcing test), test_architecture_regressions,
   test_offline_p00_p13_rehearsal, test_p03_p06_pipeline, test_p07_base_allocation PASS.
4. Report plan/orders/W626/report.md with wall clocks. Commit nothing; the director collects.
