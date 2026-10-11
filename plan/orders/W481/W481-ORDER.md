# W481 fix still-motion parallax edge reveal and callout connectors before the treatment catalog is republished

Kind: complex

START FROM: HEAD. W480 (running in parallel) adds the `video` treatment and touches build/gen.mjs,
build/treatments/video.mjs, build/config/treatment_registry.json and build/tools/render_treatment_fixture.mjs — do not
edit those files. Current receipts (W364): still-motion PASS, callout BLOCKED.

Facts: the latest catalog fixture run (%TEMP%/wassupdoc-treatment-fixture-render/summary.json, 2026-10-09 09:51,
GPU) failed S27 semantic review for:
- still-motion: "black source-border color on the left edge of the parallax 10% frame | check 3 fail" (edge reveal in
  the parallax variant). Republishing as-is would turn still-motion (the main real-photo treatment) BLOCKED.
- callout: "'Named detail' labels positioned at the top of the frame ... other treatments lack visible connectors
  between the label" and the subject (only one variant draws an arrow/line from label to subject).
render_treatment_fixture.mjs already has noEdgeReveal / subjectInFrame / parallaxSeparated checks for still-motion.

Do:
1. build/treatments/still-motion.mjs: the parallax variant must never reveal the frame edge at any time in its motion:
   compute the required overscan from the maximum translate/scale of both layers over the full duration (not the
   start/end only) and scale the layers so the image always covers the frame. Keep the parallax separation the
   fixture requires (scaleDelta >= .035 or the existing alternative).
2. build/treatments/callout.mjs: every callout variant draws a visible connector (line or arrow) from the label box
   to the target point/subject, kept inside the safe area; the label must not sit over the subject.
3. Tests: extend the existing still-motion/callout unit tests (or add build/tools/test_w481_treatment_geometry.mjs) to
   assert overscan covers the frame for every sampled time of the parallax motion and that every callout variant
   emits a connector element.

Files: build/treatments/still-motion.mjs, build/treatments/callout.mjs, their existing unit tests,
build/tools/test_w481_treatment_geometry.mjs (new, if needed), build/tools/lib/gate_integrity.mjs (register a new test
only).

Acceptance (the director runs GPU renders on the host):
- node --check on every changed/new file
- the unit tests you changed/added
- node build/tools/test_architecture_regressions.mjs

Report: the overscan formula, the connector geometry, and what you could not verify without a render.
