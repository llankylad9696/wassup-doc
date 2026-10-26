# W778 implementation report

## Result

Implemented the provider contract watch changes in `build/tools/lib/provider_contract_watch.mjs` and added regression coverage in `build/tools/test_provider_contract_watch.mjs`. No data adapter changes were needed: each adapter already accepts an injected transport and can run its frozen query profile with the router-shaped source input.

The seven geodata canaries now invoke their production adapter and preserve its generated request URL. Adapter outcomes classify shape and not-found errors as failures, HTTP 429/5xx and timeouts as transient, and missing GeoNames credentials as credential-missing. Credentials are redacted from URLs and errors. The generic default canary leaves unresolved endpoint placeholders intact and reports `canary-request-incomplete` without degrading a provider.

## Live canary results

Documentation fetches were stubbed for this check; the seven adapter canary requests used the live network path. The GeoNames request was not sent because `GEONAMES_USERNAME` is absent.

| Provider | Request URL (credentials redacted) | HTTP | Outcome | Degraded |
| --- | --- | ---: | --- | --- |
| Eurostat | `https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/nama_10_gdp?lang=EN&freq=A&unit=CLV10_MEUR&na_item=B1GQ&geo=DE&time=2020&time=2021&time=2022&time=2023&time=2024` | 200 | passed | no |
| OECD SDMX | `https://sdmx.oecd.org/public/rest/data/OECD.SDD.STES,DSD_STES@DF_CLI/.M.LI...AA...H?startPeriod=2023-02&endPeriod=2024-02&dimensionAtObservation=AllDimensions&format=jsondata` | 500 | transient | no |
| World Bank Indicators | `https://api.worldbank.org/v2/country/USA/indicator/NY.GDP.PCAP.CD?date=2020%3A2024&format=json&per_page=100` | 200 | passed | no |
| USGS Water Services | `https://waterservices.usgs.gov/nwis/iv/?format=json&sites=09380000&parameterCd=00060&startDT=2024-01-01&endDT=2024-01-02&siteStatus=all` | 200 | passed | no |
| USBR RISE | `https://data.usbr.gov/rise/api/result?locationId=3514&parameterId=2&dateTime%5Bbefore%5D=2024-01-04&dateTime%5Bafter%5D=2024-01-01&itemsPerPage=10&catalogItem.isModeled=false` | 200 | passed | no |
| GeoNames | No request URL; not sent because `GEONAMES_USERNAME` is missing. | n/a | credential-missing | no |
| Nominatim | `https://nominatim.openstreetmap.org/search?format=jsonv2&q=Hoover%20Dam&limit=1` | 200 | passed | no |

## Validation

- `node build/tools/test_provider_contract_watch.mjs` — PASS, including all seven adapter URLs, 404 degradation, 503 transient handling, missing GeoNames credential, and unresolved placeholder behavior.
- `node build/tools/test_provider_contracts.mjs` — PASS.
- `node build/tools/test_provider_contract_schema.mjs` — PASS.
- `node --check build/tools/lib/provider_contract_watch.mjs` — PASS.
- `node --check build/tools/test_provider_contract_watch.mjs` — PASS.
- `npm run test:affected -- --base HEAD` could not start because PowerShell blocks `npm.ps1` under the machine execution policy. The equivalent `npm.cmd run test:affected -- --base HEAD` passed: five tests, zero failures (`test_architecture_regressions`, `test_channel_projects`, `test_maintenance_digest`, `test_provider_contract_watch`, `test_w766b_compliance_integration`). No pending-requalification failures were reported.
- `git diff --stat` lists only the two implementation files named above. No adapter files changed.

## Protected shared-file rows (reported only; not edited)

- `build/tools/lib/gate_file_tiers.mjs`: existing entries already cover `build/tools/lib/provider_contract_watch.mjs` and `build/tools/test_provider_contract_watch.mjs`; no row is needed.
- `build/config/affected_tests.json`: the existing source mapping is `build/tools/lib/provider_contract_watch.mjs` → `build/tools/test_provider_contract_watch.mjs`. Add a self-mapping row for `build/tools/test_provider_contract_watch.mjs` → itself when the shared map is next authorized for update.
- `build/config/rule_registry.json`: the existing `w545-adaptive-sourcing` rule remains enforced by `sourcing_policy.mjs` and `test_provider_profiles.mjs`. Suggested W778 row for a later authorized registry update: `w778-provider-contract-canary-outcomes`; statement: “Provider contract canaries execute each data adapter’s frozen profile; incomplete requests and transient or missing-credential outcomes do not degrade providers, while provider shape failures do.” Enforcement: `build/tools/test_provider_contract_watch.mjs`, covering adapter profile URLs and typed outcomes.

## Changed paths

- `build/tools/lib/provider_contract_watch.mjs`
- `build/tools/test_provider_contract_watch.mjs`
- `plan/orders/W778/report.md`
