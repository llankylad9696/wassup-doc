# W561 Provider pages keep the normalizer input, so a normalizer change re-normalizes saved pages instead of refetching them

Kind: complex

START FROM: current HEAD (98b82da or later: W559 edges, W560 per-run budget).
HISTORY: (read, do not redo) build/tools/lib/p_media_adapters.mjs p04DiscoveryReuseIdentity (comment: "Page identity already
binds the provider adapter, request, contract and normalizer"), provider_frontier.mjs page checkpoints / readPageCache /
readSharedPage / writePageCache (pageResponse holds normalized candidates, no raw responses), provider_clients.mjs
providerAdapterFingerprint, candidate_normalizer.mjs normalizeCandidateV2 + 80f014b reprojectCandidateRights, W538 reuse
finished work, W195/W197 reuse identity HARD RULE (stale = wrong identity, every reuse bound to its real inputs), W541.

Evidence (live EP001, 2026-10-14): 80f014b changed candidate_normalizer.mjs (rights evidence + licence list). Because page
identity binds the normalizer, every saved page of the run became a cache miss. P04's rerun re-fetched 453 pages (youtube
273, pexels 180, ...) for 61 minutes and never reached wikimedia / commons-agency / smithsonian / unsplash (previously ~3,500
of the candidates): 73 requirements went from 4+ candidates to 0. A pure re-projection fix cost an hour of provider calls.

Do:
1. Split page identity: the FETCH identity (provider, adapter request/transport code, contract, wire request, cursor,
   credentials fingerprint) keys the saved provider response; the NORMALIZER version is a separate projection identity.
   Persist per candidate the exact normalizer input the adapter produced (provider metadata record, no media bytes;
   small JSON, metadata only - allowed under the no-local-media rule).
2. On replay, if the normalizer identity differs, re-run normalization from the stored inputs (no network) and record
   projection hit/miss + reason (W456 style). If the stored input is missing (old pages), the page is a fetch miss as today.
3. Normalizer-version changes must never trigger provider requests; adapter/request/contract changes still must.
4. Size check on the live EP001 page store: report bytes before/after for the stored inputs.
Ownership: build/tools/lib/provider_frontier.mjs (page checkpoint + page cache read/write), build/tools/lib/p_media_adapters.mjs
(p04DiscoveryReuseIdentity only), build/tools/lib/provider_clients.mjs (fingerprint split only), schemas for the page
checkpoint if any, new test build/tools/test_page_renormalize.mjs (register in gate_integrity.mjs if required), existing tests
you must update. Do NOT edit candidate_normalizer.mjs, p04_discovery.mjs, p04_demand.mjs, p05 files. No network. Do NOT run a
ship. Do NOT write to the live channel (read-only size check is fine).
Acceptance (run all, report each): node --check changed files; new test (page fetched once; normalizer source changed ->
replay re-normalizes, zero provider calls, new fields present; adapter request change -> refetch); test_page_resume (if
present) and every test_provider_frontier*/test_p04_* test; test_architecture_regressions.mjs; test_rule_registry.mjs;
`npm run test:affected -- --base HEAD` summary line (if it cannot spawn git in your sandbox, say so).
