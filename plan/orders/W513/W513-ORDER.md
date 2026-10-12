# W513 Carry S-era media enhancement into P (watermark/burned-in overlay handling, letterbox crop, archival restore, still upscale)

Kind: complex

START FROM: d0008f0 (W503-W507 landed). Read first: plan/orders/W508/REPORT.md row 5 (media_enhance IMPROVE),
plan/orders/W499/REPORT.md rows 19/22, build/tools/lib/media_enhance.mjs, build/tools/media_enhance.mjs,
build/config/media_enhance_policy.json, build/tools/test_media_enhance_archival.mjs, test_w29_vis.mjs:29-42,
plan/ONE_SHOT_BUILD/DECISIONS.md (visual fill, credits, storage, reuse everywhere).

Problem: the S-era built and tested media enhancement (detectLetterboxCrop, detectPersistentOverlays + chooseOverlayTreatment
for third-party watermarks/broadcaster bugs/burned-in text, enhanceArchivalVideo restoration, enhanceStillSync upscaling,
WATERMARK_MUST_AVOID for the vision judge) but nothing in P00-P13 calls it, so EP001 would ship letterboxed archive film,
station bugs and low-resolution stills untouched.

Do:
1. New module build/tools/lib/p_media_enhance.mjs that, for each asset selected into the P10 render graph, runs ONE
   probe pass (sampled frames) -> letterbox crop + persistent-overlay detection, then applies the policy's enabled
   enhancements (crop, overlay treatment = crop-away or blur/cover per chooseOverlayTreatment, archival restore for archival
   video, still upscale when the still's long edge is below the delivery size). Derivatives are content-addressed (key =
   source sha256 + recipe hash) in the episode media workspace and REUSED across runs (never recomputed for unchanged
   inputs); registerDerivative keeps the original's rights/credit. Evidentiary sources (W507 rule: evidentiary keeps
   original colour) get crop/overlay handling only, never restoration that changes content. If an overlay cannot be
   removed without cutting the subject, mark the asset for replacement (record reason) instead of shipping it.
2. Wire it into build/tools/p10_lock_compile.mjs after W507's visual-integrity binding: render graph nodes point at the
   derivative path + sha; record a MediaEnhancementV1 row per asset (recipe, before/after dims, overlay findings) in a
   P10 artifact for provenance. P11 needs no change if the node path/sha are swapped at P10 (verify).
3. Watermark must-avoid for the P05 visual judge: export a helper from your module that returns the must-avoid list
   (withWatermarkMustAvoid); do NOT edit P05 files (W510 owns p05_checks.mjs; lib/candidate_checks.mjs W497 code) -
   report the exact one-line wiring for the director.
4. Wall clock: one ffmpeg probe per asset, cached by sha; enhancements run in a bounded pool (GPU-free ffmpeg filters
   only; no network models unless the policy already names a free local one).
Ownership (parallel wave): you own p10_lock_compile.mjs, lib/p_media_enhance.mjs, lib/media_enhance.mjs (minimal fixes),
lib/p_visual_integrity.mjs (only if needed). Do NOT edit: lib/fair_use_fallback.mjs, lib/candidate_normalizer.mjs,
lib/p_render_adapters.mjs, build/schemas/CandidateV2.schema.json (director W502), p05_checks.mjs (W510), p04_discovery.mjs
(W511), p08_gap_resolution.mjs + lib/p03_visual_plan.mjs (W512), p12_delivery.mjs (W509).
Tests: new build/tools/test_w513_media_enhance.mjs with ffmpeg-synthesised fixtures (testsrc with black bars; a static
corner logo overlay; a small still) -> crop detected, overlay treated, still upscaled, evidentiary asset not restored,
derivative reused on second run (no ffmpeg call), un-removable overlay -> replacement flag.
Acceptance (run all, report each): node --check on changed files; node build/tools/test_w513_media_enhance.mjs;
node build/tools/test_media_enhance_archival.mjs; node build/tools/test_w507_visual_integrity.mjs;
node build/tools/test_p07_p10_contract.mjs; node build/tools/test_architecture_regressions.mjs. Register new files in
lib/gate_integrity.mjs. Report header lists exact files changed. Commit naming W513 (if the sandbox blocks git, leave the
diff and say so).
