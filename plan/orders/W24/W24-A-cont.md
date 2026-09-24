# Continuation of W24-A (previous session stopped: Agent.Space allowance exhausted 2026-09-24 02:48)

Read plan/orders/W24/W24-A.md (the full order — all its authorization, constraints and ownership still apply) and .tmp/resume/W24-A.md (the director's update: HyperFrames' own chrome-headless-shell at C:\Users\munya\.cache\hyperframes\chrome\... must be used via your browser helper, never the damaged system Chrome; package scripts already committed by the director in 593e03a — do NOT re-add them). Your uncommitted work is in the working tree (package.json/lock HyperFrames 0.8.67 upgrade, hyperframes_binaries.mjs, render_chapter.mjs, render_treatment_fixture.mjs, build/treatments/*, fixtures) — continue from it; do not start over.

Director review of your last fixture render (.tmp/treatment_fixture_render/summary.json + contact sheets, 2026-09-24 02:27; renders took ~162 s each, ~4 s/beat — good):
- PASS by pixels: comparison, diagram, globe-corridor, still-motion, atmosphere.
- map-locator / map-choropleth: real coastline + roads + Cape Town marker now render (big improvement), but the map is a small tilted tile patch floating on a dark background — the basemap must FILL the frame at every camera state (widen the extract / add a world Natural Earth base layer beneath the local PMTiles, clamp camera bounds so no void is ever visible); `basemapFeatures` fails.
- map-route: `routeGrows` fails — the route must visibly draw along its path over the beat.
- globe-corridor: New York → Harare arc runs off the visible hemisphere — rotate/aim the camera to keep the whole corridor in view while it draws.
- tracked-annotation (ring/bracket/label-follow/spotlight): NO overlay is visible at all in any frame (only the subject square) — overlays stay at opacity 0 (CSS `.tracked-target,.tracked-label{opacity:0}`) and are never animated in, or the timeline doesn't seek them; fix so each overlay is visible and aligned to the tracked bbox in every sampled frame (`overlayAligned`, `spotlightDimming`).
- callout (all 5 variants): `overlayAligned` fails — overlay not on the target.
- object-3d: now renders correctly (camera fixed) but `objectMargin` fails — the object is too small in frame; fit to ~60-70% of frame height.
- chart/stacked-bar, stat-callout number/date: `domEvidence` fails — expose the DOM evidence the checks need or fix the rendering.
- Regression suite failures in your files: test_treatment_registry ("map-route registry and renderer schemas must match"), test_maps_globe_treatments (maps code uses requestAnimationFrame/Date.now/Math.random — must be seek-deterministic), test_execution_blueprint (render_treatment_fixture.mjs hardcodes EP998 — derive the fixture id from build/tools/lib/fixture_episode.mjs FIXTURE_RANGE_LABEL like test_retention_thumbnail.mjs now does).
- S27 frame QA status "failed" — report why (provider/quota vs verdicts) and make it complete.
Then: wire the W29-VIS media-enhancement hook and (if feasible) the 2.5D parallax still treatment per docs/PARALLAX_CONTRACT.md, re-render, and finish with the order's final message. Do not mark any treatment passed without pixel evidence; the director inspects contact sheets.
