# W466 EP001 P11/P12 contract defects R2-R5 (director, 2026-10-10)

Kind: architecture

Implement exactly R2, R3, R4, R5 from plan/orders/W465/W465_forward_audit.md ("One repair batch for the director"),
including the tests each row specifies (use real writer outputs such as writePArtifact, not hand-written fixtures).
Files: build/tools/p11_render_chapters.mjs, build/tools/lib/p_stage_gates.mjs, build/tools/lib/gemini_actual_media_observer.mjs,
build/tools/lib/p12_delivery_supplier.mjs, build/tools/lib/p_chapter_audit.mjs, plus new/updated focused tests
build/tools/test_w466_p11_p12_contracts.mjs (new) and existing tests of those modules (update only where the defect is encoded).
Do not touch p_readiness.mjs, gemini_p_audio_*, audio_source_classes.json (W467 owns them).
Avoid heavy suites while ship_release.sh/preship/engine:release runs (check first).
Acceptance:
- node build/tools/test_w466_p11_p12_contracts.mjs
- node build/tools/test_p11_render_route.mjs
- node build/tools/test_p12_supplier_contract.mjs
- node build/tools/test_p12_gemini_integration.mjs
- node build/tools/test_gemini_actual_media_observer.mjs
- node build/tools/test_p12_p13_pipeline.mjs
No commits.
