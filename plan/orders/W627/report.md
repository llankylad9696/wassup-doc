# W627 report

## Result

Choropleth renderer and geodata changes are ready for collection. The full fixture acceptance is **blocked** at S27 by missing semantic-review credentials; no gate or review verdict was bypassed. Live worktree HEAD during validation: `7c4e1c97ed9b69842ecf0dda0ae09e1e70ec29a2`. No commit made.

## Changes

- The sequential value ramp starts at a visible tint, while bare land remains the no-data colour. Legend swatches use the same colour function as polygon fills.
- Choropleth style removes unrelated basemap symbol labels and road strokes. The buffered polygon edge covers the Cape Town extract boundary. MapLibre render settling and canvas capture are deterministic under the fixture clock.
- The fixture now moves from a wider camera to a distinct target camera.
- ISO 3166-2 IDs or an `iso_3166_2`/`postal` declaration select Natural Earth `admin-1-states-50m`. Seven Colorado River basin states (AZ, CA, CO, NV, NM, UT, WY) join in the geodata test. A regions-only beat derives its tile bbox and both cameras from joined polygons, and its bundle includes PMTiles. The tests also cover postal and country-code row aliases.

## Validation

- `node --check` on all eight changed `.mjs` files: **PASS**. `git diff --check`: **PASS**.
- `node build/tools/test_map_treatment_schema.mjs`: **PASS**.
- `node build/tools/test_maps_globe_treatments.mjs`: **PASS**.
- `node build/tools/test_geodata.mjs`: **PASS**.
- `node build/tools/test_w366_choropleth_binding.mjs`: **PASS**, six subtests.
- `node build/tools/test_rule_registry.mjs`: **PASS**, 254 rules.
- `node build/tools/test_architecture_regressions.mjs`: **PASS**.
- `node build/tools/render_treatment_fixture.mjs --only map-choropleth,map-route,map-locator,globe-corridor`: rendered both GPU passes and four contact sheets. `summary-only.json` reports **all pixel checks true** for each of the four treatments, including choropleth `deterministic`, `mapExtractNoSeam`, `choroplethFill`, and `motionPresent`. The command exits **1** because S27 is **failed**: each of the four treatments has `BLOCKED`, `credential-required`, “fewer than two valid independent semantic-frame verdicts after two replacement attempts.” Full fixture status and `treatmentPassed` therefore remain failed. Evidence: `%TEMP%/wassupdoc-treatment-fixture-render/summary-only.json`.

I inspected `%TEMP%/wassupdoc-treatment-fixture-render/contact-sheets/map-choropleth.png`: Lesotho has an olive tint distinct from dark no-data land; its legend swatch matches the fill. No stray white Cape Town/Namibia labels are visible. The three frames show a real camera shift and zoom, and no visible east-edge seam. Map locator, route, and globe pixel fixture checks all remain PASS.

## Next permitted action

The director can collect this uncommitted diff. Restore the configured S27 reviewer credentials and rerun the same four-treatment fixture command to obtain independent semantic verdicts before claiming full fixture PASS or shipping. The pre-existing untracked `debug.log` was left untouched.
