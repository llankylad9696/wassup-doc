# W476 P09 audio audition: closed answer + finding-code vocabularies so qualification can actually pass (director, 2026-10-10)

Kind: architecture

START FROM: W467 (merged: lib/gemini_p_audio_qualification.mjs, qualify_gemini_p_audio.mjs), W468, and W475 (.worktrees/W475,
NOT merged: build/qualification/benchmarks/gemini_p_audio_v1/ + build/tools/test_w475_p_audio_benchmark.mjs — copy both into your
worktree first; its 6 real-audio WAVs/derivations are good, only the expectations must change).

Defect (director, verified in code): casePrompt (gemini_p_audio_qualification.mjs:54) sends the five free-text questions of
GEMINI_P_AUDIO_QUESTIONS (gemini_p_audio_audition.mjs:10-16) with no answer vocabulary and no finding-code vocabulary; the response
schema allows any string answer/code; but scoreGeminiPAudioCase requires an exact normalised string match of every answer to the
benchmark's expected strings and exact requiredFindingCodes. A real model essentially never reproduces free prose verbatim, so the
capped (8 requests, 1 attempt/case) live qualification would fail and P09 would stay blocked forever.

Fix at the root (one contract for qualification AND production P09 auditions):
1. Give each of the five questions a closed answer enum (short, mutually exclusive labels, e.g. speech: clear | audible-degraded |
   barely-audible | none; audible-defects: none | clipping-distortion | dropout | noise | clicks | uncertain; etc.; design them so
   the W475 cases are unambiguous) plus an optional free-text "detail" field per answer that is NOT scored.
2. A closed finding-code enum (reuse existing RENDER_ORACLE_* codes where they exist; list them in the prompt and the response schema).
3. Prompt and responseJsonSchema carry the enums (Gemini responseJsonSchema enum), so the model can only answer in vocabulary.
4. scoreGeminiPAudioCase scores enum equality (expected may list several acceptable labels) + required codes + reviewer verdict.
5. Update production consumers of audition answers (p09_audio_plan.mjs and anything reading GeminiPAudioAuditionV1) and the schema
   build/schemas/GeminiPAudioAuditionV1.schema.json (+ any P09 schema embedding it) consistently.
6. Rewrite W475 manifest.unapproved.json expectations in the new vocabulary; keep WAVs/derivations; README updated.
7. Check the same class in the other Gemini qualification scorers (actual-media W457A etc.): report whether any scorer requires
   exact free-text matching; fix only within the files listed, report others.
Files: build/tools/lib/gemini_p_audio_audition.mjs, build/tools/lib/gemini_p_audio_qualification.mjs, build/tools/qualify_gemini_p_audio.mjs,
build/tools/p09_audio_plan.mjs, build/schemas/GeminiPAudioAuditionV1.schema.json (+ P09 schemas embedding it), build/qualification/benchmarks/gemini_p_audio_v1/**,
build/tools/test_w475_p_audio_benchmark.mjs, build/tools/test_gemini_p_audio_qualification.mjs, build/tools/test_gemini_p_audio_audition.mjs,
build/tools/test_w467_p09_readiness.mjs, any other existing test of these files.
Acceptance:
- node build/tools/test_w475_p_audio_benchmark.mjs
- node build/tools/test_gemini_p_audio_qualification.mjs (add: a plausible model response in vocabulary scores PASS; off-vocabulary is schema-refused)
- node build/tools/test_gemini_p_audio_audition.mjs
- node build/tools/test_w467_p09_readiness.mjs
- node build/tools/qualify_gemini_p_audio.mjs --root . --manifest <temp copy with test approval> --max-requests 8 --max-usd 0  (dry: DRY_VALID, zero calls)
- node build/tools/test_undefined_identifiers.mjs
No network, no provider calls, no commits. Work only in .worktrees/W476.
