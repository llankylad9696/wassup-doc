# AI33 (OpenSpeaker) API facts, 2026-10-08

Source: official docs pasted by the user 2026-10-08 (OpenSpeaker API Documentation, base https://api.ai33.pro).
Live director checks the same day: GET /v1/credits -> 200 {"credits": 6307399};
GET /v1/health-check -> suno "good", elevenlabs "good", minimax "good", edge "good", gemini "overloaded".

- Auth: header `xi-api-key: <key>` (v3 also accepts raw `Authorization: <key>`). Our lib/ai33_client.mjs already uses xi-api-key.
- Rate limits: headers X-RateLimit-Limit/Burst/Remaining/Scope (create|poll|read|upload|command); on 429 honour
  Retry-After then exponential backoff + jitter; HTTP 503 code `server_busy` is temporary and retryable. Task-detail
  poll costs 1 token, task-list 2. Limits are per user, shared by all keys.
- Async flow: create returns {success, task_id, ec_remain_credits}; poll GET /v1/task/{task_id} (status, progress,
  credit_cost, metadata, type) or pass receive_url. Full text: GET /v1/task/{id}/full.
- Suno: POST /v1s/task/music-generation. Simple mode: create_mode "simple", gpt_description_prompt (1-500 chars),
  make_instrumental (simple mode only). Custom mode: title (<=80), lyrics (<=5000) and/or tags (<=1000), vocal_gender f|m
  (no make_instrumental in custom mode; instrumental needs tags only, no lyrics - verify live).
  Done task: type "suno_music", metadata.audio_url, metadata.all_audio_urls[], metadata.suno_result.clips[]
  {id, title, audio_url, image_url, duration, tags}, metadata.major_model_version (e.g. v4.5-all).
  Example done task shows credit_cost 3600.
- Sound effect: POST /v1/task/sound-effect {text, duration_seconds, prompt_influence, loop, model_id
  "eleven_text_to_sound_v2"}; cost 200 credits auto duration, else 50 credits/s (min 50).
- Credits: GET /v1/credits. Every generation consumes prepaid AI33 credits; whether prepaid credits count as zero
  incremental USD cost (PAudioPolicyV1.maxIncrementalCostUsd = 0) is a USER decision (asked 2026-10-08).
