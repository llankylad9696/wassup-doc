# W488 qualify loc / usgs / pexels media providers (W287 live probes DEFERRED/FAIL -> "source-incomplete")

Kind: complex

START FROM: HEAD (6b6780c or later). Read plan/orders/W287/ (order + tooling) and API_PROVIDER_CONTRACTS.md first.
User rule: fix providers, never remove them (audit adapter vs current official docs + live probe + fix).

Facts: the adopted provider qualification (16 qualified) marks loc, usgs, pexels (also dpla, freesound, noaa-photo,
klipy, logo-dev) invalid "source-incomplete". Live receipts plan/orders/W287/receipts/*.live.receipt.json, 2026-10-09:
- loc (www.loc.gov): verdict DEFERRED (responseHash present) - likely rate limit / bot challenge / response shape.
- pexels (api.pexels.com): FAIL, responseHash null (no response: credential not passed, header shape, or endpoint).
- usgs (www.sciencebase.gov): FAIL, responseHash null.
LOC matters most: the channel's domain strategy history order uses loc (HAER LOC) for Hoover Dam history.

Do: for loc, usgs, pexels (then dpla, noaa-photo if time remains): read the adapter + contract
(build/config/provider_contracts.json, build/config/provider_registry.json, the adapter module), compare with the current
official API docs, run the W287 live probe for that provider (net is enabled), find the cause, fix adapter/contract
(rate-limit pacing, headers, endpoint, response parsing) and re-record its live receipt via the W287 tool. Never print or
write secret values (keys come from the environment/.env loader; report only presence). Do not edit .env.

Files: provider adapters for these ids, build/config/provider_contracts.json and provider_registry.json (these rows
only), build/config/provider_docs_audit.json (these rows), plan/orders/W287/receipts/<id>.* (re-recorded by the tool),
unit tests for changed adapters.

Acceptance: node --check; the adapter unit tests; node build/tools/test_provider_contracts.mjs;
node build/tools/test_architecture_regressions.mjs; each fixed provider's live probe verdict PASS (report the receipt).
Report: per provider root cause, fix, live verdict; anything needing a user action (e.g. a missing key).
