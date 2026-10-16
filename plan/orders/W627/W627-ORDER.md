# W627 - map-choropleth renderer defects + US-state regions (F17/F21)

Authority: user 2026-10-16 16:45 ("Fix all before the ship"); flaw map F21. Director: Opus.
Kind: complex
START FROM: HEAD d5990ca (includes 3306319 W624, 0abc665 loader fix, 501133b F20, 32c329f F18). Read build/tools/CLAUDE.md and build/config/CLAUDE.md first.
HISTORY: (read, do not redo) plan/HANDOFF_CODEX_20261004.md UPDATE 364-366. A Claude-subagent attempt left nothing. A Codex Sol attempt (18:03-18:23) was cut off by a Codex usage limit and LEFT A PARTIAL DIFF in this worktree (git status): review it against this order, keep what is right, finish the rest; do not discard it. F20 (P03 scheduling) and F18 (claim-aware ladder) are already committed: do not touch them.
Acceptance: every numbered line in the ## Acceptance section below, all run, results pasted in the report.
START FROM: main HEAD (after 3306319). Read build/tools/CLAUDE.md and build/config/CLAUDE.md first.

## Files you own (change only these)
build/treatments/map-choropleth.mjs, build/treatments/map-common.mjs (choropleth-only changes; map-route/map-locator/globe must
render byte-identically or you must show their fixture checks still PASS), build/tools/lib/geodata_adapters.mjs,
build/tools/lib/geodata_bundle.mjs, build/tools/lib/geodata_acquisition.mjs, build/tools/render_treatment_fixture.mjs (map-choropleth
case + its checks only), test_map_treatment_schema.mjs, test_maps_globe_treatments.mjs, test_geodata.mjs, test_w366_choropleth_binding.mjs.
Do NOT touch catalog_adopted.mjs (W625) or any P-stage file (W626/W628).

## Evidence (narrow render 2026-10-16 16:12; contact sheet $TEMP/wassupdoc-treatment-fixture-render/contact-sheets/map-choropleth.png
may be overwritten - re-render with `node build/tools/render_treatment_fixture.mjs --only map-choropleth`)
1. Pixel checks fail: `deterministic` and `mapExtractNoSeam` (east boundary at lat -34.035 near Cape Town).
2. The lowest-value region (Lesotho 41) is filled with theme.land, i.e. the base land colour: it reads as "no data". The ramp must start
   at a visible tint distinct from unfilled land (top professional choropleth: sequential ramp, every valued region distinguishable from
   no-data land, legend swatches identical to fills).
3. Stray white glyph/label artifacts near Cape Town and inside Namibia (likely basemap POI/label layers or sprite glyphs): remove
   unrelated labels; only bound region labels/legend may appear.
4. Camera: wide and target cameras are identical in the fixture (no move). Fixture should exercise a real wide->target move.
5. US states never join: acquisition always loads admin-0 countries and joins by ISO_A3. When region ids are ISO 3166-2 (e.g. US-AZ) or
   the beat declares regionIdProperty iso_3166_2/postal, load the admin-1 layer (`admin-1-states-50m` covers every country;
   110m is USA-only) and join on iso_3166_2 (featureIds already reads ISO_3166_2/postal). Add a fixture/test with the seven Colorado
   River basin states (AZ CA CO NV NM UT WY) joined from admin-1.
6. Regions-only choropleth beats (no coordinates) get no map tiles: tileParamsFor returns null without coordinates. Derive the bbox from
   the joined region features when there are no coordinates, so a choropleth bundle always has tiles + cameras.

## Acceptance
1. `node --check` on changed files; the listed tests PASS with new assertions for items 2, 5, 6 (lowest-value fill != land colour;
   US-state join from admin-1; bbox from regions).
2. `node build/tools/render_treatment_fixture.mjs --only map-choropleth,map-route,map-locator,globe-corridor` (GPU via the tool) -> the
   summary-only.json shows map-choropleth pixel checks all true (deterministic, mapExtractNoSeam) and S27 PASS; the other three still
   PASS. Read the contact sheet and confirm items 2-4 visually; describe it in the report.
3. test_rule_registry + test_architecture_regressions PASS.
4. Report plan/orders/W627/report.md. Commit nothing; the director collects.
