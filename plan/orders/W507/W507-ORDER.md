# W507 Carry S-era visual integrity into P10: colour matching, framing, near-duplicates, sequence audit

Kind: complex

START FROM: HEAD (latest). Read first: plan/orders/W499/REPORT.md rows for look_grade.mjs, media_geometry.mjs,
audit_sequence.mjs (CARRY/IMPROVE with file:line), DECISIONS row "Hold EP001 ...". Do NOT edit files owned by running
lanes: p05_checks.mjs, p11_render_chapters.mjs, lib/p_delivery_adapters.mjs, lib/p_media_adapters.mjs,
lib/p_production_media_services.mjs, lib/candidate_checks.mjs, lib/candidate_normalizer.mjs, lib/rights_licenses.mjs,
lib/fair_use_fallback.mjs, lib/p_stage_runtime.mjs, lib/p_chapter_audit.mjs.
Do (each as a pure, cached, deterministic step; lowest wall clock - no re-downloads, reuse P05 materializations):
1. Sequence audit at P10 lock (build/tools/p10_lock_compile.mjs or a new lib it calls): port audit_sequence.mjs checks
   (timeline-wide asset reuse, long still runs, repeated media tiers, location/creator adjacency) over the P render graph;
   violations block with a typed finding the P08/P07 repair path can act on. Near-duplicate assets: use media_geometry
   fingerprints (perceptual) computed once per materialized asset and cached by content hash; the same or a near-duplicate
   asset may not recur within the episode unless the shot plans mark it as an intentional recurrence (visualPlan subject +
   role equal on both shots).
2. Framing: media_geometry's framing resolver for maps/documents/stills is not invoked in P (W499) - call it when P10
   compiles chapter inputs so crops never cut the subject or text (lib/p_chapter_inputs.mjs).
3. Colour consistency: apply look_grade (deterministic LUT, colour-space protections; keep evidentiary/archival
   safeguards) per chapter so mixed sources read as one production; the grade parameters come from the channel profile
   or a measured per-episode reference; record the grade in the render graph so P11 renders it with --gpu.
4. Tests: build/tools/test_w507_visual_integrity.mjs (node:test) covering each, registered in lib/gate_integrity.mjs.
Files you may change: build/tools/p10_lock_compile.mjs, build/tools/lib/p_chapter_inputs.mjs, build/tools/lib/p_render_adapters.mjs,
new build/tools/lib/p_visual_integrity.mjs, build/tools/lib/look_grade.mjs and media_geometry.mjs (only to export what P
needs), the new test, build/tools/lib/gate_integrity.mjs (registration).
Acceptance (run all, report each): node --check; node build/tools/test_w507_visual_integrity.mjs;
node build/tools/test_p07_p10_contract.mjs; node build/tools/test_p12_p13_pipeline.mjs; node build/tools/test_architecture_regressions.mjs.
Commit naming W507 (if the sandbox blocks git, leave the diff and say so).
