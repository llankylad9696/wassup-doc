# W606 P12 (and P09 audio) review on the upgraded P05 setup: Gemini 3.5 Flash-Lite bulk + 3.8 Flash escalation

Kind: complex

START FROM: current HEAD (after ship 135; W602 = P05 Gemini-first judge in Google's request format is integrated - read
build/tools/lib/p05_claude_judge.mjs createP05ClaudeBatchJudge + llm_client.mjs buildGeminiRequestBody/googleRequestFormat first).
HISTORY: (read, do not redo) DECISIONS row W606, user 2026-10-15 (verbatim): "so p12 should use the same setup us our upgraded
p005 if it is suitable on the models with lots of allowance and 3.8flash for specific use cases".
Facts measured 2026-10-15 (do not re-derive):
- gemini-3-flash-preview (current P12 actual-media observer, P12 watch-through audio, P09 audio): 503 "high demand" twice in a row
  on the live qualification, then QUALIFIED on the next retry; 16-23 s per call when it answers.
- gemini-3.5-flash-lite on the same benchmark frame+WAV (build/qualification/benchmarks/gemini_actual_media_v1/frame_a.jpg +
  audio_a.wav): HTTP 200 in 1.9 s, correct frame description and audio content. Free tier per key/project: 15 RPM, 500 RPD;
  19 keys (one project each). gemini-3.8-flash: 5 RPM, 20 RPD per key - escalation only.
- P12 watch-through image half runs on Codex Luna (codex-subscription); its live requalification failed to launch
  (codex.ps1 "Cannot process argument because the value of argument name is not valid").
- W602 lesson: a one-schema Gemini request cannot echo per-item const hashes; answer only what the model judges and let the
  engine bind identity fields (bindProtectedContextAssessment pattern). Prove the FULL production path (request -> parser ->
  validator -> receipt) live, not just the HTTP call.
Where the model is pinned today (verify every hit with grep "gemini-3-flash-preview" and "codex-subscription"):
build/tools/lib/gemini_actual_media_observer.mjs (MODEL), gemini_actual_media_qualification.mjs (MODEL), gemini_p_audio_qualification.mjs
(GEMINI_P_AUDIO_MODEL), p_actual_media_review.mjs (GROUP), p_pipeline_policy.mjs (ACTUAL_MEDIA_GROUP/TASK, FINAL_WATCHTHROUGH_GROUP),
final_watchthrough.mjs (receipt checks), p_delivery_adapters.mjs (~650 frame authoredBy codex-subscription), p_media_observation_packets.mjs
(default model), p_stage_gates/P12.mjs (route provider check), llm_client.mjs (~102-103 actual-media route validation),
build/config/llm_routing.json, provider_rate_limits.json, provider_capabilities.json.

Do:
1. Bulk observer -> gemini-3.5-flash-lite for: P12 actual-media chapter/final observation, P12 final watch-through image AND audio
   samples (replace the Codex Luna image half), P09 audio observation. Opt each route into googleRequestFormat (systemInstruction,
   each medium after its own label, media_resolution HIGH on image parts only - never on audio, instruction after media, JSON schema,
   thinkingLevel low). Keys paced per project through the existing llm_client key ledger (no fan-out of retries across keys:
   at most 3 attempts with backoff, stop on daily quota - same as the W602 bake-off fix).
2. Escalation -> gemini-3.8-flash only when the Flash-Lite observation is UNCERTAIN, or before a FAIL/defect verdict triggers a
   repair. Hard per-episode cap in config (start 40 calls). Receipt records first pass + escalation outcome
   (confirmed/overridden/unconfirmed). 3.8 unavailable (429/503) -> Flash-Lite verdict stands as "unconfirmed" (typed, recorded,
   never silent); a misconfigured route fails closed (route-config-invalid), as in W602.
3. Identity: every model/route/request-format change is bound into the P12/P09 review identities (no stale reuse of
   preview-model or Luna verdicts); qualification records bind the new model + implementation hashes.
4. Requalify live (director runs it after merge - you prepare and dry-run): actual-media benchmark (4 cases) and the image
   watch-through benchmark on Flash-Lite; P09 audio benchmark manifest (6-8 real-audio cases per the tool's --help) on Flash-Lite.
   Dry runs must report DRY_VALID.
5. Live contract check (DECISIONS wrap-up step 4): one script that sends 2 real benchmark items per route (P12 actual-media,
   watch-through image, watch-through audio, P09 audio, and one forced escalation) through the FULL production path
   (request builder -> llm_client -> parser -> validator -> receipt) and asserts a VALUE verdict, not UNKNOWN/malformed.
   Add a rule_registry row "model-route-live-contract-check" naming this script + its test, and run it live once (free keys).
Ownership: the files listed above, their tests, new qualification/benchmark manifests under build/qualification/,
lib/gate_file_tiers.mjs + build/config/affected_tests.json for new files (keep existing line endings),
build/config/rule_registry.json (rows for W606 + the live contract check). Do NOT touch p05_* or P00-P08 stage code.
No live channel, no ship.
Acceptance (run all, report PASS/FAIL each): node --check every changed file; every changed test alone; test_rule_registry;
test_architecture_regressions; test_w602_gemini_request_format; P12/P09 gate tests; `npm run test:affected -- --base HEAD` summary;
the live contract check output (per route: model, latency, verdict status); dry-run results of each requalification.
Report: before/after per route (model, transport, request format), escalation cap + where configured, every place the old model
or Codex image route was removed, and any route you left unchanged with the reason.

RESUME (director 2026-10-15 23:40): the first run stopped at the Codex usage limit. This worktree already holds your partial diff - read `git diff` and `git status` first, keep what is correct, finish the remaining Do items, then run every Acceptance line. Do not restart from scratch.
DIRECTOR OVERRIDE (user 2026-10-15, verbatim "just use it on high for p05 and p012 that should get us best results surely" and "give it the maximum budget allowed by the system we built and allowed by google rate limits"): every P12/P09 Gemini route you add or change uses googleRequestFormat thinkingLevel "high" and maxTokens 48000 (the largest request that fits outputTokenLimit 65536 after llm_limits OUTPUT_HEADROOM_RATIO 0.35), exactly like p05-gemini-judge; any "low" in this order is superseded.
