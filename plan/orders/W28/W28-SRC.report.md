Implemented the W28-SRC repairs.

Changes:
- DPLA accepts rights-usable thumbnail + HTML record items, tracks preview-only status, resolves IIIF/partner/full `hasView` media, and uses exact HTTP rights URIs.
- IA uses valid `collection:(prelinger OR fedflix)` + `mediatype:(movies)` Lucene filters, allows metadata-established rights, and surfaces API errors as `provider-request-failed`.
- Commons smoke diagnostics now include rejection/error details.
- Added documented fixtures/tests for IIIF, preview-only DPLA, IA errors, rights filtering, and empty Commons results.

Live smoke: [.tmp/archival_smoke.json](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.tmp/archival_smoke.json)

| Provider | Usable | Rights | Notes |
|---|---:|---|---|
| NARA | 5 | 5 public-domain | Target met |
| DPLA | 5 | 5 public-domain | 5 preview-only; 0 full-res resolved |
| Internet Archive | 2 | 2 public-domain | 2 rejected: rights-not-usable |
| Commons NOAA | 5 | 5 public-domain | Target met |
| Commons USGS | 5 | 5 public-domain | Target met |
| LoC / NOAA / ScienceBase | 0 | — | Typed bot-challenge skips |
| USGS FDSN | 1 event | — | JSON data-only route passed |

Tests:

- `node build/tools/test_archival_sources.mjs` — PASS
- `node build/tools/test_source_query_contract.mjs` — PASS
- `node build/tools/test_provider_contracts.mjs` — PASS
- `node build/tools/test_architecture_regressions.mjs` — blocked by unrelated concurrent `package.json` route failure (`channel:init`), owned by W24-A.

Required package scripts/commands: `npm run test:providers`, `npm run test:architecture`; the archival/source tests currently require the direct Node commands above.

Targets unmet: DPLA full-resolution resolution and IA ≥5 usable items.