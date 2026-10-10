# W475 P09 audio benchmark (GeminiPAudioBenchmarkV1) from real audio, ready for director approval (director, 2026-10-10)

Kind: implementation

START FROM: W467 (merged 8546686: lib/gemini_p_audio_qualification.mjs validateGeminiPAudioBenchmark + qualify_gemini_p_audio.mjs),
W468 (test_gemini_p_audio_audition genuine evidence pattern), W457A synthetic actual-media benchmark
(build/qualification/benchmarks/gemini_actual_media_v1/README.md: exact generation/adjudication documentation style).
No benchmark for P09 audio exists yet; P09 refuses to run without its live qualification (p09_audio_plan.mjs:49).

Build build/qualification/benchmarks/gemini_p_audio_v1/ satisfying validateGeminiPAudioBenchmark EXACTLY:
- source "real-audio" (NOT synthetic/fixture): derive every WAV from real recorded audio already on disk, read-only:
  the EP001 narration audio of ../channels/titanic-works (find it via build/intake/current_input_binding.json there) and
  real SFX in assets/sfx/*.mp3 of this repo. Derivations (trim, level change, inserted silence/dropout, clipping) are allowed
  and documented; each case's sourceRef points at a derivation record (JSON) binding source path+sha256, the exact ffmpeg
  command (node_modules/ffmpeg-static) and output sha256.
- 6 cases (one per OBSERVER/REVIEWER x positive/negative/uncertain), short WAVs (<= 8 s, mono 16 kHz), episode "EP001",
  intendedUse, criteria per case, expected.answers for all five questions (audible-content, rhythm-timing, speech, silence,
  audible-defects) using the exact answer vocabulary of the audition request/response schema (find it in
  lib/gemini_p_audio_audition.mjs / build/schemas/GeminiPAudioAuditionV1.schema.json and the qualification request builder),
  several acceptable phrasings per answer where the schema is free text, requiredFindingCodes from the real finding-code set,
  REVIEWER verdicts PASS/FAIL/UNCERTAIN. Make cases unambiguous: positive = clean narration; negative = obvious defect
  (hard clipping or 1 s dropout mid-word); uncertain = genuinely borderline (e.g. very low level speech under noise).
- Leave approvedBy/approvedAt/expiresAt as "director"/<placeholder>/<placeholder> in a manifest.unapproved.json; write a
  README.md documenting every case, its listening/measurement evidence (ffmpeg volumedetect/astats/silencedetect numbers) and
  why the expected answers are correct.
- Add build/tools/test_w475_p_audio_benchmark.mjs: copies the manifest, stamps a test approval, and asserts
  validateGeminiPAudioBenchmark passes and every WAV/sourceRef hash matches. Register nothing else.
Files: build/qualification/benchmarks/gemini_p_audio_v1/** (new), build/tools/test_w475_p_audio_benchmark.mjs (new).
Acceptance:
- node build/tools/test_w475_p_audio_benchmark.mjs
- node build/tools/qualify_gemini_p_audio.mjs --root . --manifest <a temp copy with test approval> --max-requests 8 --max-usd 0   (dry run, NO --live: must report ready with zero provider calls)
No network, no provider calls, no commits. Work only in .worktrees/W475; channel files read-only.
