# W504 Cross-run reuse for P05 pairs, P12 assembly and P11 chapter outputs (no rework after a ship)

Kind: complex

START FROM: HEAD (c6ec854 or later). Read first: plan/orders/W501/REPORT.md (audit with file:line), DECISIONS row
"Hold EP001 ..." (user: every stage reuses earlier work; media fetched once is never fetched again; lowest wall clock).
Parallel lanes: W497 edits lib/p_media_adapters.mjs, lib/p_production_media_services.mjs, lib/candidate_checks.mjs; W502
edits lib/candidate_normalizer.mjs, lib/rights_licenses.mjs, lib/fair_use_fallback.mjs, p_media_adapters rights lines.
Do NOT edit those files.
Do:
1. P05 (build/tools/p05_checks.mjs checkpointPair): the pair work-unit identity and artifact path include runId, so after a
   ship (new run id) every unchanged pair re-downloads and re-judges. Key the unit by content only (candidate, requirement,
   fair-use admission, capability, rubric, route policy, implementationHash) and store the artifact under an episode-level
   path (build/runtime/pipeline/<ep>/checks_cache/<identity>.json) so a new run reuses it; keep the run-local copy the
   stage outputs reference. A pair whose inputs changed must still re-run.
2. P12 (build/tools/lib/p_delivery_adapters.mjs ~532-549): the concat/audio-continuity cache acceptance requires the
   current runId; accept a prior entry when its semantic key (inputs) matches, regardless of run.
3. P11 (build/tools/p11_render_chapters.mjs ~102-193): on a reuse hit, verify the chapter MP4 by a recorded
   (size, mtimeMs, sha256) triple - re-hash only when size/mtime differ; run independent chapters' non-GPU work (audio
   mix, audits, probes) concurrently with a small pool while keeping one GPU render at a time; every hyperframes render
   keeps --gpu.
4. Tests: extend the existing P05 checkpoint test (test_p05_pair_checkpoint.mjs) with a new-run reuse case; add or extend
   P11/P12 tests for the cache hits. Register any new test file in build/tools/lib/gate_integrity.mjs.
Files you may change: build/tools/p05_checks.mjs, build/tools/lib/p_delivery_adapters.mjs, build/tools/p11_render_chapters.mjs,
their tests, build/tools/lib/gate_integrity.mjs (registration).
Acceptance (run all, report each): node --check; node build/tools/test_p05_pair_checkpoint.mjs;
node build/tools/test_p03_p06_pipeline.mjs; node build/tools/test_p12_p13_pipeline.mjs; the P11 tests you touched;
node build/tools/test_architecture_regressions.mjs. Commit naming W504 (if the sandbox blocks git, leave the diff and say so).
