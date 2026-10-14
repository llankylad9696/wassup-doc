# W566 P05 judge bake-off on live EP001 pairs: Luna vs Gemini Flash-Lite (batched per beat) vs Gemma (per pair), free tier only

Kind: complex

START FROM: current HEAD.
HISTORY: (read, do not redo) build/config/llm_routing.json (productionLunaTransport tasks incl. p05-relevance;
media-triage-visual = gemma-4-26b-a4b-it, mayAccept:false; media-review = gemini-3.5-flash-lite; geminiModelLimits +
geminiLive), build/config/provider_rate_limits.json geminiPerKeyModels, the existing Gemini multi-key client/rotation
(build/tools/lib/llm_client.mjs / llm_limits.mjs; free-tier per-key pools, 19 keys), the P05 relevance prompt/rubric and
CandidateCheckV1 contract (p05_checks.mjs, candidate_checks.mjs, p_actual_media_review.mjs), W557, concurrent W564 (P05 batching -
do not edit its files). User 2026-10-14 asked whether Gemma/Gemini on the 19 free-tier keys can make P05 faster than Luna.

Do (measurement only, no production route change):
1. Sample 60 EP001 requirement/candidate pairs from the live run (read-only: ../channels/titanic-works, current run's P04
   motion options + candidates + any P05 checks_cache verdicts), stratified: video/image, open/fair-use, providers, and
   include pairs Luna already judged in checks_cache (use those verdicts as the Luna reference; judge the rest with the
   existing Luna path only if cheap - else Luna reference = cached ones).
2. Judge with (a) gemini-3.5-flash-lite: ONE call per requirement containing all its sampled candidates' frames/thumbnails
   (use already-materialized media/thumbnails; do not download new media beyond thumbnails) and (b) gemma-4-26b-a4b-it per pair
   (frame + requirement), same rubric, same verdict schema. Free-tier keys only via the existing rotation; respect the
   configured RPM/TPM/RPD; zero paid spend (abort if any call would bill).
3. Report: agreement with Luna (accept/reject), false-accepts (Gemini accepts what Luna rejects), false-rejects, calls,
   tokens/call, measured latency and achievable calls/min across keys, quota used, and projected EP001 P05 minutes for
   each option + the hybrid (Gemini filter/rank, Luna confirms top 2-3 per beat).
Write outputs under plan/orders/W566/ only (results JSON + report). Network: Gemini API only (free tier). No other providers.
Do NOT change routes/config. Do NOT run a ship. Do NOT write to the live channel. Never print keys.
Acceptance: the report above with raw numbers; node --check on any script you add (keep scripts under plan/orders/W566/).
