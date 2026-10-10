# W467 EP001 P09 qualification + readiness + music/SFX/packaging inputs (R1, R6, I1, I2) (director, 2026-10-10)

Kind: architecture

Implement R1 and R6 from plan/orders/W465/W465_forward_audit.md exactly (genuine bounded Gemini P-audio qualification
producer; ahead inspectors in p_readiness). Do NOT run the live qualification (director runs it after merge; leave the command).
I2: the user decision in plan/ONE_SHOT_BUILD/DECISIONS.md row "W451 follow-ups" (verbatim "re-enable AI33 and spend as is
needed") is the explicit prepaid-credit authority for AI33/Suno ambience: bind it as suno-ai33-ambience useAuthority
(statement + sha256 of that DECISIONS row text) with the per-run attempt bounds the row names; music stays AI33 only.
I1: review the change in research/channels/engineering-megaprojects/competitors.md vs the hash bound in packaging_patterns.json
(W465 table), and report whether the measured patterns still hold; prepare the re-bound packaging_patterns.json in your
worktree only if every retained pattern is still supported (no blind re-pin) — this file lives in the channel repo
(../channels/titanic-works or engine research/ copy; state which); never write to the live channel.
Files: build/tools/lib/gemini_p_audio_qualification.mjs, build/tools/qualify_gemini_p_audio.mjs, build/tools/lib/p_readiness.mjs,
build/config/audio_source_classes.json, research/channels/engineering-megaprojects/packaging_patterns.json (engine copy, if any),
tests: build/tools/test_gemini_p_audio_qualification.mjs, build/tools/test_p_readiness_ahead_gaps.mjs,
build/tools/test_audio_source_classes.mjs, build/tools/test_w467_p09_readiness.mjs (new).
Do not touch files owned by W466. Avoid heavy suites while a ship runs.
Acceptance:
- node build/tools/test_w467_p09_readiness.mjs
- node build/tools/test_gemini_p_audio_qualification.mjs
- node build/tools/test_p_readiness_ahead_gaps.mjs
- node build/tools/test_audio_source_classes.mjs
No commits.
