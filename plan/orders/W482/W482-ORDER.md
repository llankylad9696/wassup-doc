# W482 callout arrow alignment + label placement; object-3d label size and scale-indicator margin

Kind: complex

START FROM: HEAD (b9cfe78 or later). W481 (merged 990b216) added a 64 px leader connector to every callout variant and the
still-motion overscan fix (still-motion now PASSES). The director is editing build/tools/render_treatment_fixture.mjs
and build/treatments/video.mjs in parallel (video checks, fixture callout base art): do NOT edit those files.

Facts (GPU fixture render 2026-10-11 15:18, %TEMP%/wassupdoc-treatment-fixture-render/summary.json, contact sheet
contact-sheets/callout.png and object-3d.png; frames are analysed downscaled to 480x270):
- callout/arrow pixel check overlayAligned FAILED: overlayAlignment() (render_treatment_fixture.mjs ~1085) counts overlay
  pixels (RGB.route / RGB.chartLine / RGB.regionHigh, tolerance 38) within the subject bbox +-30% at the 50% and 90%
  samples; arrow got 7 (needs >= 12). highlight/underline/circle/dim-surround pass (48-943). Only the thin 64 px leader
  reaches the subject in the arrow variant: the arrow itself must visibly end at/inside the subject's edge zone, drawn in
  the treatment's accent colour, thick enough to survive the 4x downscale.
- callout S27 (semantic review) FAILED: at 50%/90% the "Named detail" label pill is drawn on top of the base image's
  "SOURCE DETAIL" text box (overlap). The label must be placed where it does not cover other salient content: choose
  the side/offset from the target with free space (keep inside the title-safe area), and keep the connector from the
  label box edge to the target edge. (The director separately moves the fixture's SOURCE DETAIL box away from the
  frame edge; do not rely on its exact position — place labels by geometry relative to the target and frame.)
- object-3d S27 FAILED: "undersized 'Vertex' callout label; scale indicator text near right edge in 90% scale frame |
  checks: 5 fails, 6 fails". The QA profile minimum label size is 28 px at 1080p; the object-3d callout labels and the
  scale-indicator text must be >= 28 px and stay inside the title-safe margin (>= 5% from every edge) at every sample,
  including the zoomed/scale variants. object-3d is currently QUALIFIED; this run would block it on republish.

Do:
1. build/treatments/callout.mjs: arrow variant draws a visible arrow (shaft + head, accent colour, >= 6 px at 1080p)
   ending at the target edge; every variant places its label box so it does not overlap the target or other label
   boxes and stays in the title-safe area; connectors join label edge to target edge.
2. build/treatments/object-3d.mjs: label font >= 28 px at 1080p for every callout label (incl. "Vertex"); scale
   indicator text >= 28 px and inside the title-safe margin for every variant/time.
3. Tests: extend build/tools/test_w481_treatment_geometry.mjs (or the existing callout/object-3d unit tests) to assert:
   arrow geometry ends within the target edge zone; label boxes never intersect the target box; object-3d label and
   scale-indicator font sizes >= 28 and their boxes inside the safe margin.

Files: build/treatments/callout.mjs, build/treatments/object-3d.mjs, build/tools/test_w481_treatment_geometry.mjs,
existing unit tests for those two treatments.

Acceptance (no GPU/ffmpeg/git in the lane; the director renders on the host):
- node --check on every changed file
- node build/tools/test_w481_treatment_geometry.mjs and every unit test you changed
- node build/tools/test_architecture_regressions.mjs

Report: the arrow geometry, the label placement rule, the object-3d size/margin changes, and what needs a render.
