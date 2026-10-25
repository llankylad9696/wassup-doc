# W753b completion report

## Execution

- Order: W753b, live data adapters for the registered-but-empty sources.
- Authority: Opus director under the user’s standing authorization; bounded implementation order W753b.
- Requested route: `gpt-6-luna`, effort `xhigh`.
- Returned model and effort: unavailable in this execution context. Execution host: Codex.
- Protocol: dispatched work order through `plan/tools/lane.sh`; no provider request/response IDs or exact token usage were exposed to the worktree. Provider usage: unavailable; no paid provider calls were made.
- Completion: eight provider-specific adapters and contracts registered; eight official-source live probes recorded; offline replay tests added. None of the eight sources is enabled because the acceptance gate requires safe production routing as well as a successful probe, and those conditions are not met for these rows.

## Source results

All official documentation was reviewed on **2026-10-25**; those dates are recorded in the provider contract rows.

| Source | Enabled | Live probe evidence | Official documentation | Result and exact blocker |
| --- | --- | --- | --- | --- |
| USBR RISE | No | `plan/orders/W753b/probes/usbr-rise.recorded.json` | [RISE API help](https://data.usbr.gov/help/a608cbaa-3a2a-41b5-8c6b-10df27ed0b93) | Lake Mead elevation observations returned. Disabled because `numeric-series` is in `EVIDENCE_FED_DATA_KINDS` and `routedDemands` skips it; this order does not include the router-contract change needed to enable it. |
| USGS Water Services | No | `plan/orders/W753b/probes/usgs-water-services.recorded.json` | [Instantaneous Values API](https://waterservices.usgs.gov/docs/instantaneous-values/instantaneous-values-details/) | Lees Ferry discharge observations returned. Disabled for the same `numeric-series` routing blocker. The service page also announces retirement on 2027-02-22. |
| NOAA NCEI Access | No | `plan/orders/W753b/probes/ncei-access.recorded.json` | [Access Data Service API guide](https://www.ncei.noaa.gov/support/access-data-service-api-user-documentation) | Central Park daily precipitation observations returned. Disabled for the same `numeric-series` routing blocker. |
| World Bank Indicators | No | `plan/orders/W753b/probes/world-bank-indicators.recorded.json` | [Indicators API](https://datahelpdesk.worldbank.org/knowledgebase/articles/889392-about-the-indicators-api) | USA GDP-per-capita observations returned. Disabled for the same `numeric-series` routing blocker. |
| Eurostat | No | `plan/orders/W753b/probes/eurostat.recorded.json` | [Eurostat API access guide](https://ec.europa.eu/eurostat/en/web/user-guides/data-browser/api-data-access/api-getting-started/api) | Germany GDP JSON-stat observations returned. Disabled for the same `numeric-series` routing blocker. |
| OECD SDMX | No | `plan/orders/W753b/probes/oecd-sdmx.failure.json` | [OECD API explainer](https://www.oecd.org/en/data/insights/data-explainers/2024/09/api.html) | Official SDMX data query returned HTTP 500, `Internal server error`. Disabled pending a successful live response; `numeric-series` is also excluded from routed P04 resolution. The offline adapter test uses a labelled synthetic SDMX fixture, not a live-success claim. |
| Natural Earth | No | `plan/orders/W753b/probes/natural-earth.recorded.json` | [Natural Earth downloads](https://www.naturalearthdata.com/downloads/) | Germany’s Natural Earth polygon returned. Disabled because P04 `DataValueSetV1` and `validateDataValueSet` accept resolved coordinates and paired-media only; they reject resolved `region-geometry` values. |
| Nominatim | No | `plan/orders/W753b/probes/nominatim.recorded.json` | [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/) | Exact Hoover Dam result returned. Disabled because the public policy prohibits systematic queries and treats recurring app requests as bulk; unattended episode use is not qualified. The adapter sends an identifying User-Agent and enforces one request per second. |

## Implementation and validation

Added one adapter per source, each with its own query profile, typed adapter errors, request policy, attributable output, and recorded-exchange support. The router registers the eight adapters. Registry and provider-contract rows include adapter/contract references, rights and attribution, rate policy, official documentation URL and review date, qualification state, and probe evidence. The OECD failure is retained as a failure record. The Natural Earth probe records the source response used to select the exact Germany polygon.

Acceptance checks:

- `node build/tools/test_w753b_data_adapters.mjs` — passed, 10/10.
- `node build/tools/test_data_source_router.mjs` — passed, 12/12.
- `node build/tools/test_p_data_values.mjs` — passed, 8/8.
- `git diff --check` — passed.

## Probe evidence hashes

SHA-256 hashes of the recorded probe files:

| Evidence | SHA-256 |
| --- | --- |
| `eurostat.recorded.json` | `2839c41bf2cf138ab14bc16972b03d6885566d4b6a53a58099e54bd959d4f620` |
| `natural-earth.recorded.json` | `1f9302efc590d848488dc5145cf26c958bfc2a52ab76a3605393f622b85765d9` |
| `ncei-access.recorded.json` | `ccf455e73df995a5ae2c4866d7450c341240112acb8add2b063029c1ecffc11c` |
| `nominatim.recorded.json` | `40eb7c6faf6ac97402c33fe11f3b4ab3e15063bd28a6d62a067a668f59cba9fd` |
| `oecd-sdmx.failure.json` | `5e1fcc39140553a7a5ffca9d28f37351c377ad8d7549653acdf1b014508e4199` |
| `usbr-rise.recorded.json` | `526ba642bffd78f5138d38f01123009ae74693d6d1e4ecbc4097d9ee52819ec7` |
| `usgs-water-services.recorded.json` | `8c7c7f72b0e4be4c4dcb5ac6555d975230249935a3e455083d9b58a631ee9adf` |
| `world-bank-indicators.recorded.json` | `6c60a8c7dbdd21645f3a901536e64e30d0cb3a1932fea622bb725a3a0d98ae37` |

## Changed paths

- `build/tools/lib/data_adapters/usbr-rise.mjs`
- `build/tools/lib/data_adapters/usgs-water-services.mjs`
- `build/tools/lib/data_adapters/ncei-access.mjs`
- `build/tools/lib/data_adapters/world-bank-indicators.mjs`
- `build/tools/lib/data_adapters/eurostat.mjs`
- `build/tools/lib/data_adapters/oecd-sdmx.mjs`
- `build/tools/lib/data_adapters/natural-earth.mjs`
- `build/tools/lib/data_adapters/nominatim.mjs`
- `build/tools/lib/data_source_router.mjs`
- `build/config/data_source_registry.json`
- `build/config/provider_contracts.json`
- `build/tools/test_w753b_data_adapters.mjs`
- `plan/orders/W753b/probes/eurostat.recorded.json`
- `plan/orders/W753b/probes/natural-earth.recorded.json`
- `plan/orders/W753b/probes/ncei-access.recorded.json`
- `plan/orders/W753b/probes/nominatim.recorded.json`
- `plan/orders/W753b/probes/oecd-sdmx.failure.json`
- `plan/orders/W753b/probes/usbr-rise.recorded.json`
- `plan/orders/W753b/probes/usgs-water-services.recorded.json`
- `plan/orders/W753b/probes/world-bank-indicators.recorded.json`
- `plan/orders/W753b/report.md`

## Blockers and next permitted action

The successful probes establish adapter behavior, but do not satisfy the production routing gate. A separate authorized engine order would need to extend numeric-series routing and the P04 data-value contract for region geometry, then validate those changes. Nominatim requires a policy-compliant usage path before qualification for unattended episode work. OECD requires a new live probe after the official SDMX endpoint returns a valid data response. No gate, shared file, or production state was changed by this order.
