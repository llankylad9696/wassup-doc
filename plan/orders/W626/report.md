# W626 report (written by the director: the Sonnet agent died at the 5-hour limit after finishing the work, before its report)

Designed (no-media) beats now materialize end to end (F19): P06 emits `designed` inventory rows only for data-fed opportunities,
P07 allocates them, P10 builds the designed asset + full MapLibre params (PMTiles bundle, style/sprite/glyph sha256s, attribution,
cameras) via lib/p_designed_assets.mjs, render_graph accepts the designed asset. Rule row designed-beats-materialize.

Acceptance (director re-ran 2026-10-16 ~21:05 on the partial diff):
1. node --check all changed .mjs OK; test_designed_assets, test_inventory_summary, test_p07_base_allocation, test_p_data_values,
   test_treatment_fallback PASS.
2. rehearse_ep001_downstream: designedChain COMPLETE (8.9 s): real EP001 P06 = 468 usable / 37 designed rows; P07 allocated
   map-locator + chart + evidence-card (synthetic clone, labelled) designed beats; graph 31cfcc83...; negative control (unfed op) emits
   no designed row. Stage-level P07 still COVERAGE_BLOCK on the stale live P03 (EP001 P03 must re-derive on the F20 engine; known).
   LIVE: Hoover Dam map-locator bundle from live NASA GIBS + live Natural Earth, 105.5 s (.tmp/w626-live/report.json).
   GPU chapter render (chapter-1, --gpu) 60.3 s; director viewed the frame: satellite base, pin + label at the beat's real P04 value
   (Nevada, Wikidata coordinate), attribution box; correct.
3. test_rule_registry, test_architecture_regressions, plan/tools/test_offline_p00_p13_rehearsal, test_p03_p06_pipeline,
   test_p11_render_route, test_render_graph_compile, test_p12_p13_pipeline, test_media_role_policy PASS.
