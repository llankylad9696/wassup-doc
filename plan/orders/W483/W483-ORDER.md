# W483 map-choropleth: remove the map-extract seam so the choropleth passes mapExtractNoSeam

Kind: complex

START FROM: HEAD (b9cfe78 or later). Parallel lanes: W482 edits callout.mjs/object-3d.mjs; the director edits
build/tools/render_treatment_fixture.mjs and build/treatments/video.mjs. Do NOT edit those files.

Facts (GPU fixture render 2026-10-11, %TEMP%/wassupdoc-treatment-fixture-render/summary.json):
- map-choropleth/default FAILED only the pixel check mapExtractNoSeam (every other check passed, S27 passed this run).
  The check (render_treatment_fixture.mjs: mapSeams in analyze(), mapExtractSeamMetric) samples the DOM-reported
  mapExtractBoundarySamples on the east side at latitude -34.035 (choropleth) and requires colour continuity across the
  extract boundary; choroplethFixtureCameras() gives the camera (center [25,-27], zoom 4.9 -> 5.0). map-locator and
  map-route pass the same seam check (latitude -33.78), so the seam is specific to how map-choropleth composes its
  region fill / extract with the basemap at that boundary (look for a fill or clip edge that stops at the extract bound,
  a stroke drawn at the extract edge, or a tile/extract boundary not shared with map-common's continuous handling).
- Treatment is currently BLOCKED (W364 receipt); fixing the seam qualifies it on the next publish.

Do:
1. Diagnose from the code (build/treatments/map-choropleth.mjs, build/treatments/map-common.mjs, the seam metric) why
   the east extract boundary is discontinuous for the choropleth only, and fix it in the treatment (never weaken the
   check). Keep map-locator/map-route behaviour unchanged.
2. Add/extend a unit test asserting the choropleth's extract/fill geometry is continuous across the extract bound
   (whatever invariant your diagnosis identifies).

Files: build/treatments/map-choropleth.mjs, build/treatments/map-common.mjs (only if the cause is shared and locator/
route stay byte-identical), a unit test (new build/tools/test_w483_choropleth_seam.mjs registered in
build/tools/lib/gate_integrity.mjs AUTO tier, or an existing choropleth test).

Acceptance (no GPU/ffmpeg/git in the lane; the director renders on the host):
- node --check on every changed file
- the unit test(s) you changed/added
- node build/tools/test_architecture_regressions.mjs

Report: root cause with file:line, the fix, and what needs a render to confirm.
