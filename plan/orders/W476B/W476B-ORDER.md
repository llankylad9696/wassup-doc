# W476B P09 audio response schema: answers as a per-question object (Gemini 400 on the W476 array+shared-enum schema) (director, 2026-10-10)

Kind: implementation

START FROM: W476 (merged in 267b591). Design is decided by the director (Opus) and live-probed; implement exactly.

Live evidence (director 2026-10-10 22:40, gemini-3-flash-preview, text-only probes, plan/orders/W476B/gemini_schema_probe.mjs):
- W476 response schema (answers = array minItems 5/maxItems 5 of {questionId enum, answer enum of 23 shared labels, detail})
  -> HTTP 400 INVALID_ARGUMENT (the live qualification failed: bad-request, observer-positive, 1 of 8 attempts used).
- Removing min/maxItems OR any one enum -> 200 (Gemini schema-complexity limit).
- answers = {type:object, additionalProperties:false, required:[5 question ids], properties:{<questionId>:{type:object,
  additionalProperties:false, required:["answer"], properties:{answer:{type:string, enum:<that question's own enum>},
  detail:{type:string,maxLength:2048}}}}} -> 200 for OBSERVER and REVIEWER.

Implement that shape everywhere it is defined or read:
- lib/gemini_p_audio_audition.mjs responseSchema (both roles), the response validation at ~l.66-67 (ids from Object.keys),
  prompt text (questions still list each enum), any answers consumer.
- lib/gemini_p_audio_qualification.mjs scoreGeminiPAudioCase (answers[questionId].answer), verifyCase, benchmark validation
  unchanged (expected.answers is already keyed by question id).
- p09_audio_plan.mjs and build/schemas/GeminiPAudioAuditionV1.schema.json + PAudioAuditionV2.schema.json (embedded copies),
  any pinned schema hash constants.
- Tests: test_gemini_p_audio_qualification.mjs, test_gemini_p_audio_audition.mjs, test_w475_p_audio_benchmark.mjs,
  test_w467_p09_readiness.mjs — add an assertion that each role's response schema has no array of shared-enum objects
  (answers is an object with one small enum per question).
- Add to build/tools/lib/gemini_p_audio_qualification.mjs (or the CLI) nothing else; the director resets
  build/qualification/gemini_p_audio_v1.progress.json himself.
Files: build/tools/lib/gemini_p_audio_audition.mjs, build/tools/lib/gemini_p_audio_qualification.mjs, build/tools/p09_audio_plan.mjs,
build/tools/qualify_gemini_p_audio.mjs, build/schemas/GeminiPAudioAuditionV1.schema.json, build/schemas/PAudioAuditionV2.schema.json,
the four tests above.
Acceptance:
- node build/tools/test_gemini_p_audio_qualification.mjs
- node build/tools/test_gemini_p_audio_audition.mjs
- node build/tools/test_w475_p_audio_benchmark.mjs
- node build/tools/test_w467_p09_readiness.mjs
- node build/tools/test_undefined_identifiers.mjs
- node build/tools/qualify_gemini_p_audio.mjs --root . --manifest build/qualification/benchmarks/gemini_p_audio_v1/manifest.json --max-requests 8 --max-usd 0  (dry; ignore a stale progress file if it refuses — report it)
No network, no provider calls, no commits. Work only in .worktrees/W476B.
