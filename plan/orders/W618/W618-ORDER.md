# W618 Qualify LOC, NARA, USGS and NOAA photo for production (fix the adapters, never remove a provider)

Kind: diagnosis

START FROM: HEAD (after 689a9ef). Read DECISIONS "Archive-first sourcing" and the rule "fix providers, never remove".
HISTORY: (read, do not redo) EP001 2026-10-16 provider_preflight: loc INELIGIBLE, nara QUALIFIED-but-policy-ineligible,
usgs INELIGIBLE, noaa-photo INELIGIBLE (all "provider-not-qualified"). Receipts plan/orders/W287/receipts/<id>.live.receipt.json:
loc DEFERRED TRANSPORT_FAILURE, usgs DEFERRED TRANSPORT_FAILURE, noaa-photo FAIL PROVIDER_SHAPE_ERROR, nara PASS (2026-10-11) yet
lib/p_media_adapters.mjs eligibility drops it (released snapshot row status / contractHash / eligibleProviderIds mismatch).
Do: for each provider: read its current public API docs, live-probe it (never print secrets; key names only), find the root cause,
fix the adapter / query profile / contract (lib/p_media_adapters.mjs adapter section, build/config/provider_specs/<id>*,
provider_query_profiles.json rows for that provider, provider_contracts.json row) and re-run its live qualification with the same
tool that wrote the W287 receipts, so a PASS receipt exists. For NARA find why a PASS receipt is not eligible and fix that binding
class (not only NARA). Causes to check: LOC needs fo=json and a descriptive User-Agent and rate-limits bursts; USGS endpoints moved;
the NOAA photo library response shape changed.
Ownership: the four providers' adapter code paths, specs, query profiles, contracts, their tests and receipts; the eligibility
binding fix in lib/p_media_adapters.mjs if NARA's cause is there. No other providers. No live channel, no ship.
Acceptance: node --check; each provider's adapter test; a live qualification receipt PASS per provider (or a documented upstream
outage with evidence); test_rule_registry; `npm run test:affected -- --base HEAD` summary in report.md.
