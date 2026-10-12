# W529 P04 discovery wall clock: target minutes, not hours (per episode, across episodes and channels)

Kind: complex

START FROM: current HEAD (includes the two P04 CPU fixes of 2026-10-12: qualification read prepared once per bound-input version;
nextPageWork skips settled queries, test_p04_frontier_scale.mjs). User HARD RULE (DECISIONS.md W528 row): after every stage, find and
implement speed-ups so wall clock always goes down. EP001 P04 took 2 h 20 min and fetched only ~350 of a planned few thousand pages.
Cached pages: channel ../channels/titanic-works build/runtime/provider_pages (533 files) - read-only evidence for your measurements.

Do (report "Where the time goes" with numbers, then implement):
1. Model P04 wall clock from code + the cached pages: total planned pages for EP001 (queries x pagesPerQuery x providers), per-provider
   page counts, each provider's declared rate limit / min interval (build/config/provider_registry.json, provider_contracts.json), and
   the resulting serial-per-provider lower bound. Name the critical-path provider.
2. Remove avoidable work: duplicate/near-duplicate queries across shots (same wire query hash -> one request, fan results to all
   requirements), pages that cannot change allocation (stop paging a query once its requirement has enough qualified candidates),
   per-page synchronous checkpoint fsync costs, any remaining per-page O(n) scans.
3. Use allowed concurrency: within a provider, run up to the provider's documented concurrent-request limit (registry field; default 1
   when undocumented), respecting rate limits/circuits exactly; across providers already concurrent.
4. Cross-episode / cross-channel reuse (metadata only, never media - no local media library rule): a shared provider search-result
   cache keyed by provider + contract hash + exact wire query + cursor, with the existing providerSearchCache maintenance policy TTL,
   located so every channel of this engine can reuse it (e.g. under the engine's git common dir tqp-cache like
   lib/verified_release_cache.mjs repositoryCacheDirectory, or a documented engine-level runtime dir). Identity-bound and fail closed.
5. Tests for each change (dedupe fan-out exactness, early-stop correctness, concurrency never exceeding the limit, shared cache
   identity/TTL/fail-closed) and a projected before/after wall clock for EP001 with the evidence.
Ownership: build/tools/lib/provider_frontier.mjs, build/tools/p04_discovery.mjs, lib/provider_contracts.mjs (query identity only),
build/config/provider_registry.json (concurrency fields only, with doc citations), a new lib/shared_provider_cache.mjs, maintenance
policy entry, lib/gate_integrity.mjs, tests. Do NOT call live providers beyond what an existing $0 probe already allows.
Acceptance (run all, report each): node --check; your tests; test_p04_frontier.mjs; test_p04_frontier_scale.mjs; test_p04_*.mjs;
test_w495_p04_sourcing.mjs; test_w358_p04_p06_real.mjs; test_provider_contracts.mjs; test_source_query_contract.mjs;
test_architecture_regressions.mjs. Report header lists exact files changed. Commit naming W529 (if the sandbox blocks git, leave the diff).
