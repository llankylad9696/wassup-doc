# W618 report (lane fixes, director-integrated 2026-10-16 12:10)

Lane (gpt-6.1-sol, Codex C) finished the adapter work and focused tests; the director stopped it during its duplicate
`test:affected` run (the batched-ship preship runs the full affected set) and integrated the diff.

| Provider | Root cause | Fix | Live result |
|---|---|---|---|
| NARA | After a protected-context merge rewrote the PASS receipt, `.live.identity.json` still hashed the old bytes, so the reuse window fell back to 4 h and the released row went stale. Class fix: the qualifier rewrites the identity after any merge. | `qualify_provider_protected_context.mjs` writes `ProviderReceiptIdentityV1` after merge; test in test_provider_probe_receipt. | Main checkout (key present): `provider_probe --live --provider nara` PASS 2026-10-16T10:05Z; protected-context re-qualification PASS merged; identity sha matches receipt bytes. Becomes eligible on release adoption. |
| LOC | Direct GET returns HTTP 403 Cloudflare "Just a moment" challenge (from lane and main checkout). | Adapter contract/receipt refreshed. | DEFERRED TRANSPORT_FAILURE: upstream bot challenge, not bypassed. |
| USGS ScienceBase | Same 403 Cloudflare challenge; adapter also missed `link.url` record URLs. | `link.url`/`link.href` + canonical id fallback, test added. | DEFERRED TRANSPORT_FAILURE: upstream bot challenge. |
| NOAA photo | Old `photolib.noaa.gov/search` JSON obsolete; current library is HTML under www.noaa.gov/noaa-collections. | Contract endpoint, registry host, spec; bounded HTML search/item parsing with item-level credit + rights checks, fixture tests. | DEFERRED TRANSPORT_FAILURE: 403 from both hosts. |

No provider removed. LOC/USGS/NOAA stay registered and INELIGIBLE until a live PASS; their material is reachable through
DPLA (LOC records) and Wikimedia Commons / commons-agency (Reclamation, USGS, NOAA public-domain collections).

Verification (main checkout): test_archival_sources PASS, test_provider_probe_receipt PASS, test_provider_contracts PASS.
Full affected set runs in the batched-ship preship.
