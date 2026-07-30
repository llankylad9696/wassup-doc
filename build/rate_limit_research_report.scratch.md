# Provider Rate-Limit Research (draft, 2026-07-30)

Draft data: `build/config/provider_rate_limits.draft.json`. Research only, nothing wired into gates.

## Hard documented numeric limits found
- **loc**: 20 req/min, 1hr block on breach.
- **smithsonian**: DEMO_KEY 30/hr,50/day; registered key 1,000/hr (api.data.gov gateway).
- **freesound**: 60 req/min, 2000 req/day (standard read tier).
- **pexels**: 200 req/hour AND 20,000 req/month (both apply).
- **pixabay**: 100 req/60s burst AND 5,000 req/hour sustained (per key, not IP).
- **unsplash**: 50 req/hour (demo/unreviewed) vs 5,000 req/hour (approved production) -- confirm which tier UNSPLASH_ACCESS_KEY is on.
- **logo-dev**: 500,000 req/month hard cap, no sub-monthly burst limit.
- **nara**: 10,000 calls/month (already recorded in this project's own provider_contracts.json).
- **deepseek**: not RPM-based -- account-level concurrency ceiling, 2,500 (v4-flash) / 500 (v4-pro).
- **brandfetch**: partially documented but inconsistent across Brandfetch's own product lines (Logo/Search API vs Brand API); UNCONFIRMED which applies to this project's actual usage -- flagged in the draft JSON, needs a dashboard check, not just docs.

## No publicly documented numeric limit (must stay adaptive/backoff-only)
wikimedia, europeana, internet-archive (disabled), dpla, trove (disabled), openverse, nasa (images-api.nasa.gov specifically), klipy, youtube (yt-dlp, no API/quota at all -- IP-reputation throttling instead), gpt-image-2-codex (internal, N/A), ai33 (disabled, no indexed public docs), **gemini** (Google's own rate-limits page explicitly says current numbers only show in the AI Studio dashboard, not static docs -- confirms the assumption already in this project's CLAUDE.md).

## Current hardcoded constants vs. what was found
- `SEARCH_CONCURRENCY=6` (fetch_history_media.mjs): concurrency, not RPS. Given the tightest hard numeric ceilings found (loc 20/min, pexels 200/hr, pixabay 100/60s, unsplash 50/hr demo), a concurrency of 6 simultaneous in-flight *search* requests across providers is comfortably under all of these as long as each provider's own per-call pacing/backoff (already in http.mjs) prevents a burst of 6 hitting the *same* provider simultaneously and repeatedly. Low risk provider-by-provider; main residual risk is unsplash if the project's key is still on the 50/hr demo tier and multiple episodes run same-day.
- `REVIEW_CONCURRENCY=8` (llm_limits.mjs): applies to LLM review calls (deepseek/gemini), not the media-search providers above. DeepSeek's documented concurrency ceilings (2,500 / 500) make 8 concurrent review calls trivially safe. Gemini has no documented ceiling at all -- 8 concurrent could exceed an undocumented free-tier RPM if the account is on a low free tier (some third-party trackers report free-tier RPM as low as 5-15 for certain models); this is a real at-risk spot given the total absence of an official number. Recommend keeping the existing 429/backoff handling as the actual safety net here, since no static concurrency number can be proven safe for Gemini.
- DeepSeek `2500/500` constants in llm_limits.mjs: these numbers match DeepSeek's own documented v4-flash/v4-pro concurrency ceilings almost exactly. Verify build/config/llm_routing.json actually maps to the same model tier these numbers assume (flash vs pro differ 5x) -- a mismatch there (e.g. using the 2500 number while actually routed to the pro model with a 500 ceiling) would be an at-risk gap worth checking, though it may already be intentionally correct.

## Recommendation for weekly re-verification (no live provider hammering)
Extend `build/tools/refresh_provider_docs.mjs` (already runs weekly, already fetches each provider's auth/endpoint) rather than adding a second scraper:
1. Add a `rateLimitDocUrls` array per provider (the `source` URLs already collected in the draft JSON) to the existing per-provider config it reads.
2. On the same weekly cadence it already uses, fetch each provider's *rate-limit doc page* (not the live API endpoint) via a single GET, respecting `robots.txt` for that host, with a fixed delay (e.g. 2-5s) between hosts -- this piggybacks on a job that already runs once a week rather than creating a new schedule.
3. Rather than trying to auto-parse the number out of prose (fragile, these pages change wording often), just diff the fetched page's text hash against the previously stored hash in `provider_docs_audit.json` and flag "rate-limit doc text changed since last audit -- human re-read needed" when it differs. This keeps the job cheap and avoids brittle regex-scraping of numbers that WebSearch/WebFetch itself sometimes garbles (e.g. Brandfetch above).
4. For the "no documented limit" providers (wikimedia, gemini, dpla, etc.), skip numeric tracking entirely and instead assert the adaptive-backoff code path (http.mjs's existing Retry-After handling) is still present/untouched -- that's the actual mitigation for these, not a number.
5. Never increase check frequency beyond weekly and never call the *search* endpoints themselves for this purpose -- only the static docs page, which satisfies "verify without hammering."
