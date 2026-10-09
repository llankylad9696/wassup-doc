# W458 fix the eight providers that failed live qualification (director, 2026-10-10)

Kind: implementation

Authority: user HARD RULE "fix providers, never remove" and DECISIONS "Reuse enforced at every step (W456)": check
official docs, never guess. Run 23 live probes (plan/orders/W287/receipts/<id>.live.receipt.json):
- dpla, freesound, klipy, noaa-photo, pexels, usgs: CAPABILITY_UNAVAILABLE "contract does not define a safe live
  probe request" -> add the documented minimal read-only search probe to each contract in
  build/config/provider_contracts.json, in exactly the shape the qualified providers use (copy the pattern from a
  passing provider such as openverse or wikimedia). Use each provider's CURRENT official API docs (fetch them; cite
  the URL per provider in your report). No new credentials: use keys already configured in .env names the registry
  lists; never print secrets.
- logo-dev: PROVIDER_SHAPE_ERROR -> compare the live response to the declared shape against current docs; fix the
  adapter/contract shape (not the validator).
- loc (Library of Congress): TRANSPORT_FAILURE -> reproduce, read docs (loc.gov JSON API), fix endpoint/params/
  headers/user-agent/rate handling as documented.
Then run the existing live probe/qualification refresh for exactly these 8 providers (find the command used by
plan/tools/bootstrap_qualification_lineage.sh --refresh-receipts / provider_probe.mjs) and include each new receipt
status. Do not change any passing provider. Files: build/config/provider_contracts.json,
build/config/provider_registry.json (only these 8 rows), build/tools/lib/provider_clients.mjs or the specific
adapter files for these providers, their focused tests. Run node build/tools/test_provider_contracts.mjs and
node build/tools/test_architecture_regressions.mjs before reporting.
