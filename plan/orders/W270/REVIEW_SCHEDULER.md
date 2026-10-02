# Request: write ONE lane order (W299) for the Gemini review scheduler (Astra, build-time)

User (2026-10-02): "gemini key rotation and integration for review including the large gemma and live models however best it
can work to speed things up and use the correct model and rate limits at the correct time".

Facts: 19 independent free Gemini API keys (GEMINI_API_KEY, _2.._23 with gaps; each key = its own project quota pool, daily
reset midnight America/Los_Angeles, safetyFactor 0.8). Configured per-key limits (build/config/llm_routing.json and
build/config/provider_rate_limits.json geminiPerKeyModels): gemma-4-31b-it / gemma-4-26b-a4b-it rpm 24, tpm 12800, rpd 11520;
gemini-3.5/3.1-flash-lite rpm 12, tpm 200000, rpd 400; gemini-3.x-flash rpm 4, rpd 16; embedding rpm 80 rpd 800.
Live: geminiLive preferredModel gemini-3.8-live (fallbacks gemini-3.8-live-extended-thinking, gemini-3.1-flash-live-preview);
today used ONLY as video-review fallback when all flash-lite keys are exhausted (contract gemini-live-media-review-v1).
Existing code: build/tools/lib/llm_rate_tracker.mjs, host_rate_limiter.mjs, provider_rate_limits.mjs, gemini_live_client.mjs,
gemini_live_temporal.mjs, gemini_flash_temporal.mjs, build/tools/qualify_gemini_live.mjs, qualify_gemini_flash_temporal.mjs.
Gemini only OBSERVES (mayAccept=false); decisions are Opus (production) per CONSTRAINT_PRODUCTION_MODELS.md.
Image token math: ~700+ tokens per image/frame, so Gemma's 12.8K TPM (not RPM) is the real per-key ceiling for image work.

The order must deliver:
1. Live qualification (real calls, tiny payloads): per key x model, confirm real RPM/TPM/RPD behaviour, 429 body/retry info,
   which keys are valid; Live model session limits/concurrency and whether Live quota is separate from flash-lite.
   Update the config from evidence (never guess).
2. One cross-process review scheduler: persistent per key x model token buckets (RPM, TPM, RPD with LA-midnight reset),
   least-loaded key selection, 429 -> cooldown with retry-after, daily exhaustion markers, no key ever over its limit.
3. Task -> model tiering at the right time: stills/contact strips -> Gemma (batch frames per request sized to TPM);
   video/audio clips -> flash-lite; Live as a first-class concurrent lane for video/temporal review if qualification shows
   separate capacity (not only after exhaustion); 3.x-flash (16 RPD) reserved for final watch-through only; embeddings for
   dedupe/similarity. Explicit throughput plan for a 25-min episode (number of review requests by type vs capacity).
4. Concurrency set from total capacity (sum over keys), streaming per candidate as P05 produces work.
5. Typed errors, metrics (per key/model usage, latency), tests (direct node files), and integration-time suites.
Return the order starting with `=== ORDER W299 ===`, Kind: implementation, Worker: gpt-6-astra, 40-80 lines.
