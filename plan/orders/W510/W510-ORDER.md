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
