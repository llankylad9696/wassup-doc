# W468 update legacy P09 audition test to a genuinely produced qualification (director, 2026-10-10)

Kind: implementation

After W467 (commit on main), validateGeminiPAudioQualification refuses hash-sealed metadata without real case/wire evidence
(by design; see build/tools/test_gemini_p_audio_qualification.mjs "qualification reader refuses hash-sealed dry metadata").
build/tools/test_gemini_p_audio_audition.mjs test "identical qualified P09 calls reuse original execution and wire evidence"
still hand-writes such a record and now fails with "P09 audio qualification evidence is absent or malformed".
Fix the TEST ONLY: produce the qualification inside the test's temp root by running qualifyGeminiPAudio({live:true}) against
a temp benchmark manifest with the test's mocked globalThis.fetch (reuse the benchmark/mock helpers pattern from
test_gemini_p_audio_qualification.mjs), so the record carries genuine wire evidence. Do not weaken the validator.
Files: build/tools/test_gemini_p_audio_audition.mjs
Acceptance:
- node build/tools/test_gemini_p_audio_audition.mjs
- node build/tools/test_gemini_p_audio_qualification.mjs
No commits.
