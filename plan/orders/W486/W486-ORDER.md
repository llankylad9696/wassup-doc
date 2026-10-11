# W486 us-map / us-map-flow render no US geography in the catalog fixture

Kind: complex

START FROM: HEAD (2aa8497 or later). HOLD: merged only AFTER EP001 completes (treatment changes invalidate every
qualification). Parallel lane W485 edits callout.mjs and cut-the-curve/scroll-camera-story code: do not edit those parts.

Facts (catalog render 2026-10-11, %TEMP%/w69-catalog-fixture-0nXkms/catalog-adopted-fixture-summary.json): both BLOCKED
(also in W364). S27: us-map "a golden line with markers inside a dark polygon, lacking any US geography, state labels, or
a legend; check 1 fails (no US map geography or regions), check 3 fails (no choropleth legend or parameter-bound region
values)"; us-map-flow "a single dark polygon and a yellow route with three nodes; no US map geography; no legend".

Do: find where us-map/us-map-flow get their geometry (treatment module + catalog fixture params/data) and why only one
dark polygon renders (missing/unsupported states GeoJSON, wrong projection/fit, fill colour equal to background, data
not bundled into the fixture composition). Fix so the US states render with visible boundaries, the region values bound
by params show with a legend, and the flow renders over real geography. No network fetches at render time (local
bundled data only; no local media library rule: small static geodata files are allowed).

Files: the module(s) owning us-map/us-map-flow, bundled geodata under build/fixtures/maps or build/treatments/assets if
needed, their unit tests (or new build/tools/test_w486_us_map.mjs registered AUTO in build/tools/lib/gate_integrity.mjs).

Acceptance (no GPU/git in the lane): node --check; the unit tests; node build/tools/test_architecture_regressions.mjs

Report: root cause, fix, data files added (size/licence), what needs a host render.
