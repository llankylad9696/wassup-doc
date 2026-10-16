# W625 - Catalog treatments: cut-the-curve, scroll-camera-story, us-map, us-map-flow (F17/F21)

Authority: user 2026-10-16 16:45 rejected deferral ("Fix all before the ship"); flaw map F21. Director: Opus.
Kind: complex
START FROM: HEAD d5990ca (includes 3306319 W624, 0abc665 loader fix, 501133b F20, 32c329f F18). Read build/tools/CLAUDE.md and build/config/CLAUDE.md first.
HISTORY: (read, do not redo) plan/HANDOFF_CODEX_20261004.md UPDATE 364-366. A Claude-subagent attempt left nothing. A Codex Sol attempt (18:03-18:23) was cut off by a Codex usage limit and LEFT A PARTIAL DIFF in this worktree (git status): review it against this order, keep what is right, finish the rest; do not discard it. F20 (P03 scheduling) and F18 (claim-aware ladder) are already committed: do not touch them.
Acceptance: every numbered line in the ## Acceptance section below, all run, results pasted in the report.
START FROM: main HEAD (after 3306319). Read build/tools/CLAUDE.md and build/config/CLAUDE.md first.

## Files you own (change only these)
build/treatments/catalog_adopted.mjs, build/tools/render_catalog_adopted_fixture.mjs, build/tools/test_catalog_adopted_treatments.mjs,
build/config/treatment_qa_profiles.json (only the rows named below), new files under build/fixtures/maps/us/ (geometry fixture + RIGHTS note).
Do NOT touch: build/treatments/map-choropleth.mjs, map-common.mjs (W627), any build/tools/p*.mjs or lib/p_*.mjs (W626/W628),
treatment_registry.json status/qualificationRefs (the publish tool owns them).

## Evidence (last catalog qualification 2026-10-11; contact sheets copied to .tmp/f17/catalog_contact_20261011/ in the main checkout)
- cut-the-curve (catalog-seam-transition-v1): S27 FAIL "identical orange diagonal stripe across 10/50/90%; no progression; no subjects".
  The renderer draws a static stripe. A seam transition must show an outgoing subject, a velocity-matched cut on the curve
  (see the `cut-the-curve` skill), and the incoming subject, parameter-bound (match axis + direction).
- scroll-camera-story (catalog-structure-v1): S27 FAIL "at 90% the subtitle sits above the title (hierarchy flips vs 10/50%) and the
  source text has extremely low contrast". Keep hierarchy stable across the whole move; source line >= 4.5:1 contrast.
- us-map / us-map-flow (catalog-map-v1): S27 FAIL "a single dark polygon and a yellow route; no US geography". The renderer draws one
  synthetic outline polygon. Make them real US maps: params carry source-bound US state geometry (Natural Earth admin-1, public domain,
  `ne_110m_admin_1_states_provinces` or 50m; credit "Natural Earth") as projected outline rings per state (hash + sourceId), named
  highlighted states with labels, and for us-map-flow a bound route/flow polyline with origin/destination labels. The renderer still never
  invents geometry: it draws only the bound rings. Fixture: commit a small pre-projected lower-48 geometry file under build/fixtures/maps/us/
  derived from Natural Earth with a RIGHTS.md + sha256, and use it in render_catalog_adopted_fixture.mjs (highlight the seven Colorado
  River basin states: AZ CA CO NV NM UT WY; flow = the Colorado River from the Rockies to the Gulf).
- catalog-map-v1 demands "the complete choropleth legend and all region values" for us-map/us-map-flow (they are not choropleths).
  Give them their own QA profile row (e.g. catalog-us-map-v1: geography matches bound states, labels legible inside frame, highlighted
  states + flow match params, nothing on an unrelated location) and point us-map/us-map-flow at it (their `qaProfile` field in
  build/config/treatment_registry.json may change; never status or qualificationRefs).

## Acceptance
1. `node --check` on every changed .mjs; `node build/tools/test_catalog_adopted_treatments.mjs` PASS with new assertions:
   cut-the-curve frames differ between 10/50/90% and include both subjects; scroll-camera-story title above subtitle at all samples;
   us-map renders >= 7 state paths from the bound geometry and refuses params without geometry provenance.
2. `node build/tools/render_catalog_adopted_fixture.mjs` (GPU; it passes --gpu through the wrapper) completes; open the four contact
   sheets (Read the .jpg) and confirm visually; the summary's s27 rows for these four are PASS. Paste the four notes in the report.
3. `node build/tools/test_rule_registry.mjs` and `node build/tools/test_architecture_regressions.mjs` PASS.
4. Report: plan/orders/W625/report.md (what changed, render wall clock, S27 notes, anything still failing with the exact reason).
Commit nothing; the director collects.
