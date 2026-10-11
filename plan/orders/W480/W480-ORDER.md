# W480 qualify the `video` treatment (real footage) the same way still-motion was qualified

Kind: complex

START FROM: HEAD. Precedent to copy exactly: still-motion (build/treatments/still-motion.mjs; registry entry has
`"renderer":{"kind":"subcomposition","module":"build/treatments/still-motion.mjs","legacyRenderer":"build/gen.mjs","active":"module"}`;
build/tools/render_treatment_fixture.mjs lines ~591-628 add its variants plus a "legacy-baseline" row, and ~1325-1328
gate `stillMotionModuleApproved`). W364 (plan/orders/W364/*) produced the current receipts: 55 PASS, 7 BLOCKED.

Facts (director, 2026-10-11):
- build/config/treatment_registry.json `video`: status "blocked", renderer {"kind":"inline","module":"build/gen.mjs"},
  qaProfile video-v1, assetClasses ["video"], qualificationRefs []. Its receipt
  build/qualification/treatments/receipts/video.json is BLOCKED "PIXEL_CHECKS_FAILED_OR_MISSING+S27_SEMANTIC_REVIEW_FAILED_OR_MISSING"
  because render_treatment_fixture.mjs only exercises module-backed treatments: `video` never had a fixture row.
- Production renders real footage inline in build/gen.mjs (e.g. lines ~277, ~1022, ~1277, ~1409, ~1534, ~1824-1829,
  ~1891, ~2063): `<video class="clip" ... muted playsinline data-start data-duration data-media-offset>` hosts with
  credit attributes (data-credit-required, data-credit-for, data-credit-audio-policy="stripped"). Line ~1824 resolves
  treatment "video" via resolveTreatment.
- Hard rules: every excerpt carries the lower-left CREDIT label and has its source audio stripped; every HyperFrames
  render passes --gpu; no local media library (fixture media is synthetic, generated under the fixture root).

Do:
1. build/treatments/video.mjs (new): self-contained subcomposition renderer for a reviewed video media descriptor
   (file, sourceStart/offset, duration, credit text, fit/framing), returning the same host markup/CSS gen.mjs emits
   today (muted, playsinline, data-start/duration/media-offset, credit attributes, audio stripped). Export TREATMENT_ID,
   PARAMS_SCHEMA and the renderer function with the same contract shape as still-motion.mjs.
2. build/gen.mjs: route the storyboard video host at ~1824-1829 (the resolveTreatment("video") path) through the new
   module when the registry renderer is active "module"; keep the inline markup as the legacy path. Byte-identical
   output for existing inputs is required where the module is not active.
3. build/config/treatment_registry.json `video`: renderer {"kind":"subcomposition","module":"build/treatments/video.mjs",
   "legacyRenderer":"build/gen.mjs","active":"module"}. Leave status/qualificationRefs for the director's publish step.
4. build/tools/render_treatment_fixture.mjs: generate a synthetic fixture clip with the bundled ffmpeg (moving pattern
   + a tone track, 3 s, 1920x1080) under the fixture root; add `video` rows (variants: full-frame, offset-start,
   credit-long-text) plus a "legacy-baseline" row rendered through the gen.mjs inline markup. Pixel checks for video
   rows: not black, frames change over time (motion), frame filled (no letterbox beyond tolerance), credit label
   present in the lower-left region, and the rendered output has no audio from the clip (stripped). Gate a
   `videoModuleApproved` flag like stillMotionModuleApproved.
5. Tests: build/tools/test_video_treatment.mjs (new) — module markup contract (muted, credit attrs, audio policy,
   timing attrs), gen.mjs legacy path unchanged for a fixture beat, registry entry shape. Update any existing test
   that asserts the video registry entry or the fixture row set.

Files: build/treatments/video.mjs (new), build/gen.mjs, build/config/treatment_registry.json,
build/tools/render_treatment_fixture.mjs, build/tools/test_video_treatment.mjs (new), build/tools/lib/gate_integrity.mjs
(register new files in the tier the architecture test requires), tests that assert the touched entries.

Acceptance (lanes may get spawnSync EPERM for git/ffmpeg/GPU: say so; the director runs these on the host):
- node --check on every changed/new file
- node build/tools/test_video_treatment.mjs
- node build/tools/test_architecture_regressions.mjs
- node build/tools/test_treatment_registry.mjs (if present) and any test you updated
- director (host): node build/tools/render_treatment_fixture.mjs (GPU) then the W364 publish sequence

Report: the module contract, the gen.mjs change (and how byte-identity of the legacy path is preserved), the fixture
rows and pixel checks added, and anything you could not verify.
