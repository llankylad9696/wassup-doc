# W510 Moment-level indexing of long source videos (pick the right 6 seconds, not the whole file)

Kind: complex

START FROM: HEAD (latest). Context: P04/P05 treat a 20-minute Internet Archive / NARA / YouTube film as one candidate;
the P05 visual judge (W497) samples 3 frames. Research: index video at shot/moment level.
Do: when P05 materializes a video longer than a config threshold (default 60 s), detect scene cuts once (ffmpeg scene
score, cached by content hash in the episode media CAS), extract one keyframe per scene (long edge <= 512), and judge the
scenes against the shot visualPlan in one batched vision call (existing media-triage-visual route, image hashes in the
prompt) to pick the best matching moment window(s); record them on the check as `moments: [{startMs, endMs, score,
caption}]`; P10/P11 use the best moment's start as the source offset (fair-use excerpt windows already bind an offset -
reuse that field). Cache everything by content hash so reruns never re-detect. Wall clock: one ffmpeg pass per video,
scene frames extracted in the same pass.
Before editing, list the files you will change. Do NOT edit files owned by running lanes (see W509's list) except via new
modules called from p05_checks.mjs ONLY after W504 lands (if W504 has not landed, put the call behind a function the
director wires). Tests with a synthetic multi-scene video (ffmpeg testsrc). Acceptance: node --check; your tests;
node build/tools/test_p05_pair_checkpoint.mjs; node build/tools/test_architecture_regressions.mjs. Register new files.
Commit naming W510 (if the sandbox blocks git, leave the diff and say so).

DIRECTOR AMENDMENT 2026-10-12 (Opus, before dispatch): START FROM d0008f0. W503-W507 have LANDED on HEAD (read their commits:
git log --oneline -8). The "do not edit" list above is replaced by this ownership table for the parallel wave:
- Director (main checkout, W502 fair-use): lib/fair_use_fallback.mjs, lib/candidate_normalizer.mjs, lib/p_render_adapters.mjs,
  build/schemas/CandidateV2.schema.json - nobody edits these.
- W509 owns p12_delivery.mjs + new modules; W512 owns p08_gap_resolution.mjs + lib/p03_visual_plan.mjs; W510 owns
  p05_checks.mjs; W511 owns p04_discovery.mjs + p13 close/usage-ledger code.
- Shared files (gate_integrity.mjs registration lines, test files) are fine; keep edits minimal.
Report header must list the exact files you changed.
- W510: W504 has landed, so wire your moment indexer into p05_checks.mjs directly. For the P10/P11 source offset reuse the
  fair-use excerpt window field; if that needs a p_render_adapters.mjs change, do NOT edit it - export the offset resolver and
  report the exact one-line wiring for the director.
