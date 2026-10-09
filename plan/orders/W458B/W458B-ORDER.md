# W458B provider cost/docs evidence for the six blocked providers (director, 2026-10-10)

Kind: implementation

Continue in the existing W458 worktree (its adapter fixes stay; do NOT commit or touch plan/orders/W287/receipts —
the director refreshes receipts from the main checkout, which holds the credentials).

Root cause (director diagnosis): provider_probe.mjs liveRequestError() refuses dpla, freesound, klipy, noaa-photo,
pexels, usgs because providerHasReviewedFreeRoute() fails: their contracts have costPolicy.billingClass "unknown"
and build/config/provider_docs_audit.json marks them "blocked" with no fetched cost-evidence hash. Fix it the
documented way, never by guessing:
1. For each provider, fetch its CURRENT official pricing/terms/API-limits page(s) (use build/tools/refresh_provider_docs.mjs
   if it covers this; otherwise its exact conventions) so provider_docs_audit.json gets docsUrls + sourceHashes rows
   (status "fetched", real sha256 of fetched bytes) for the cost evidence page and the query-limit evidence page,
   and status "needs-live-probe".
2. Set costPolicy {billingClass:"free", incrementalCostUsd:0, currency:"USD", evidenceRef:<the fetched pricing URL>}
   ONLY where the fetched official page states free API use for our read-only search use; quote the sentence in your
   report. If a provider is not free, leave it blocked and say so (do not mark it free).
3. If a provider needs an API key, make sure provider_probe.mjs AUTH has its {key, header|query} entry matching the
   registry key name and the documented auth scheme (dpla api_key query, freesound "Authorization: Token", klipy key
   query, pexels Authorization header). Never print secrets.
Files: build/config/provider_docs_audit.json, build/config/provider_contracts.json (these six rows),
build/tools/provider_probe.mjs (AUTH table only), build/tools/test_w458_provider_repairs.mjs.
Acceptance: node build/tools/test_w458_provider_repairs.mjs ; node build/tools/test_provider_contracts.mjs ;
node build/tools/test_architecture_regressions.mjs . Report per provider: pricing URL, quoted free-use sentence,
auth scheme, final docs status.
