# W537 Media-provider pacing: stay inside every documented limit, never stall, never wait longer than the limit requires

Kind: complex

START FROM: current HEAD (includes W535/W536 per-provider profiles and adapters). User 2026-10-13: nothing may fail for want
of rate limiting; a provider at its limit cools down and resumes as soon as the window resets; no unnecessary waits that add
wall clock. Read: build/config/provider_rate_limits.json (mediaAcquisition.searchConcurrency: today a flat 1 per provider),
build/tools/lib/provider_frontier.mjs (makeFailure RATE_LIMIT -> BACKOFF, per-provider circuit with nextEligibleAt, deferral),
build/tools/lib/host_rate_limiter.mjs (the LOC pacer is the model: documented limit, safety margin, durable state),
build/tools/lib/provider_rate_limits.mjs, and the saved official docs plan/orders/W536/docs/*.txt + PROBE_MATRIX.md.

Today media providers are only reactive: they run until a 429, then the circuit defers them. LLM routes already have
proactive admission (gemini_admission.mjs); media search does not.

Do:
1. From each provider's docs, record its documented limits (per second/minute/hour/day/month, per key or per IP, page-size
   caps, Retry-After behaviour) in build/config/provider_rate_limits.json under a new "mediaProviderLimits" section with the
   doc URL per row, and a safe effective rate (documented minus a margin). Providers: wikimedia, commons-agency, nara,
   internet-archive, europeana, dpla, smithsonian, nasa, nasa-svs, openverse, pexels, pixabay, unsplash, youtube (yt-dlp:
   no documented API limit - use a conservative observed pace), loc (keep host_rate_limiter).
2. Proactive pacing in the P04 frontier: before each provider request take a token from a durable per-provider bucket
   (generalise host_rate_limiter, do not duplicate it). When a bucket is empty, that provider's next query is scheduled for
   the exact refill time while every other provider keeps running; the frontier never sleeps while any provider has work it
   may issue now. When only waiting work remains and the earliest refill is within the stage's run deadline, wait exactly
   until that refill (no fixed sleeps); otherwise end DEFERRED with nextEligibleAt = that refill so the supervisor resumes it
   then (verify the supervisor honours nextEligibleAt without extra delay and say where).
3. Concurrency per provider = the documented safe level (replace the flat 1 where docs allow more), still capped by maxGlobal.
4. A 429/Retry-After still wins over the bucket: the circuit defers to the stated time; the bucket is drained to match.
Tests (fixtures, fake clock): a provider at its hourly cap defers only itself and resumes at the refill; other providers
continue meanwhile; no request exceeds the documented rate; the frontier ends DEFERRED with the exact refill time when only
waiting work is left past the deadline; Retry-After overrides the bucket.
Ownership: provider_frontier.mjs, host_rate_limiter.mjs (generalised), provider_rate_limits.mjs, build/config/provider_rate_limits.json,
new tests. Do NOT edit adapters or profiles. No live network. Do NOT run a ship.
Acceptance (run all the sandbox allows, report each): node --check; new tests; test_p04_frontier.mjs; test_p04_frontier_scale.mjs;
test_w532_p04_admission.mjs; test_p04_transient_classification.mjs; test_provider_contracts.mjs; test_rule_registry.mjs;
test_architecture_regressions.mjs. Report header lists exact files changed, then the per-provider limits table with doc URLs.
