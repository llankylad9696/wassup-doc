# W457A P12 Gemini actual-media qualification benchmark (director, 2026-10-09)

Kind: implementation

Why: EP001 is refused at start (P_PREREQUISITES_UNREADY) by readiness row
route.actual-media:p12-independent-review = QUALIFICATION_REQUIRED. W379 built the observer/qualifier but its report
says "the retained, independently adjudicated JPEG+WAV benchmark and its manifest have not been resolved". This order
resolves it.

Work in your lane worktree. Deliver:
1. A GeminiActualMediaBenchmarkV1 manifest at build/qualification/benchmarks/gemini_actual_media_v1/manifest.json that
   passes validateManifest() in build/tools/lib/gemini_actual_media_qualification.mjs exactly (read it and
   validateGeminiActualMediaRequest in build/tools/lib/gemini_actual_media_observer.mjs first). 4-6 cases: image-only,
   audio-only, combined, and at least one explicit mismatched image/audio pair whose expected result is FAIL.
   approvedBy "claude-opus-5.5-director (pending adjudication)", expiresAt 2026-12-31.
2. Small media fixtures beside it (JPEG frames <=200 KB each, WAV clips <=5 s mono 16 kHz): generate them
   deterministically with ffmpeg from synthetic sources (lavfi testsrc/sine/anoisesrc, drawtext with plain words, a
   spoken-free tone pattern) so ground truth is unambiguous and verifiable without a model; record the exact ffmpeg
   commands in build/qualification/benchmarks/gemini_actual_media_v1/README.md. No downloaded or channel media.
3. expected answers derived only from how each fixture was generated (state the derivation per case in the README).
4. A dry run: node build/tools/qualify_gemini_actual_media.mjs --manifest <manifest> --out .tmp/w457a_dry
   (no --live) must report DRY_VALID; include its output in your report.
Do NOT run --live and do not edit any build/tools file. Report exact files created.
Acceptance:
node build/tools/qualify_gemini_actual_media.mjs --manifest build/qualification/benchmarks/gemini_actual_media_v1/manifest.json --out .tmp/w457a_acceptance
