# W753d report — GeoNames and Sketchfab keyed adapters

**Order:** W753d · **HEAD:** `d0d882d5c0fd66f79f72c46a8400376c66198d45` · **Date:** 2026-10-25

## Implementation and live probes

- Added the GeoNames `searchJSON` and `getJSON` adapter using `GEONAMES_USERNAME`, requirement supplied name/feature/country-bias fields, exact-name matching, country-biased provider ranking, and per-value `CC-BY-4.0` / `GeoNames` attribution. GeoNames' `api.geonames.org` HTTPS alias failed certificate hostname validation during the probe; its documented secure endpoint, `https://secure.geonames.org`, passed TLS and returned the live results.
- Added the Sketchfab Data API v3 downloadable-model search and download-info adapter using `SKETCHFAB_API_TOKEN` with `Authorization: Token …`. Candidates retain the model URL, author, raw license and required attribution. The adapter accepts CC0/public domain, CC BY, CC BY-SA without NC/ND, and Sketchfab Standard; it records a rejection reason for missing, unknown, editorial, non-commercial, no-derivatives, or otherwise disallowed licenses. Download-info calls are bounded to one accepted model per probe; the probe does not fetch archive bytes and checks advertised sizes against 50,000,000 bytes.
- Credentials are read through the existing environment loader. Probe URLs redact the GeoNames username; Sketchfab authorization and temporary archive URLs are redacted. The recorded Sketchfab download-info response contains only a non-provider placeholder URL.

| Source | Live probe result |
| --- | --- |
| GeoNames | **PASS.** `Hoover Dam` resolved to GeoName `5298509` at `36.01609, -114.73804`; `Lake Mead` resolved to `6619203` at `36.03286, -114.72602`. Both values carry `CC-BY-4.0` and `GeoNames` attribution. A third live `getJSON` call resolved the Hoover Dam record by `geonameId`. Three exchanges are recorded in [geonames.recorded.json](probes/geonames.recorded.json), with results in [geonames.live-probe.json](probes/geonames.live-probe.json). |
| Sketchfab | **PASS.** Both requested searches returned downloadable, commercially usable models with author and attribution metadata. The Hoover Dam search included exact-title `Hoover dam` and `Hoover Dam - Part 1` CC Attribution candidates; the turbine search included `Pelton Turbine - Low Poly`. Non-commercial results were retained as explicit rejections. One download-info request returned glTF and USDZ archives of 11,895,836 and 13,617,220 bytes; **zero archive bytes were downloaded**. Three exchanges are recorded in [sketchfab.recorded.json](probes/sketchfab.recorded.json), with results in [sketchfab.live-probe.json](probes/sketchfab.live-probe.json). |

Sketchfab search results can include unrelated titles. This adapter reports license-eligible candidates with their query and provenance; P04's candidate relevance checks remain responsible for topical admission.

## Provider documentation checked 2026-10-25

- GeoNames search parameters (`name`, `featureClass`, `featureCode`, `countryBias`, `maxRows`): [GeoNames Search Webservice](https://www.geonames.org/export/geonames-search.html).
- GeoNames JSON endpoints and `get` by `geonameId`: [GeoNames Web Service Documentation](https://www.geonames.org/export/web-services.html), [JSON Webservices](https://www.geonames.org/export/JSON-webservices.html). GeoNames documents the secure API endpoint in its [secure endpoint reference](https://ws1.geonames.org/export/web-services.html).
- GeoNames CC BY 4.0, attribution and free limits (1,000 credits/hour and 10,000/day per username): [GeoNames data and web services](https://www.geonames.org/export/).
- Sketchfab search, `downloadable=true`, model fields and API-token header: [Data API v3](https://docs.sketchfab.com/data-api/v3/index.html).
- Temporary download manifest endpoint: [Downloading Models](https://sketchfab.com/developers/download-api/downloading-models).
- CC and Standard versus non-commercial/editorial license terms: [Downloadable model license filters](https://www.sketchfab.com/blogs/community/refine-downloadable-model-searches-with-new-license-filters/), [Sketchfab License Agreement](https://sketchfab.com/licenses).

## W753b-owned integration rows

The registry, provider contract file and router belong to W753b and were not edited here. The following are the exact target rows supported by these adapters and live probes.

### Registry policy

Enable the keyed-free route classes while keeping the current qualification requirement:

```json
{
  "enabledCostClasses": ["free", "internal", "keyed-free"],
  "enabledAuth": ["none", "api-key", "username"],
  "enabledQualification": "QUALIFIED"
}
```

### GeoNames registry row

```json
{
  "id": "geonames",
  "displayName": "GeoNames search",
  "dataKinds": ["coordinates"],
  "enabled": true,
  "disabledReason": null,
  "adapter": "geonames-search-v1",
  "contractRef": {"file": "build/config/provider_contracts.json", "path": "geodataProviders.geonames"},
  "cost": {
    "costClass": "keyed-free", "incrementalCostUsd": 0, "currency": "USD", "auth": "username",
    "credentialEnvName": "GEONAMES_USERNAME", "evidenceRef": "https://www.geonames.org/export/", "evidenceStatus": "verified"
  },
  "rights": {
    "license": "CC-BY-4.0", "attribution": "GeoNames", "commercialUse": true,
    "evidenceRef": "https://www.geonames.org/export/"
  },
  "ratePolicy": {
    "mechanism": "provider-dispatch", "providerKey": "geonames", "minIntervalMs": 1000,
    "maxConcurrent": 1, "evidenceRef": "https://www.geonames.org/export/"
  },
  "relevance": {"baseRank": 30, "geography": ["*"], "eraFromYear": null, "eraToYear": null, "channels": ["*"]},
  "qualification": {
    "status": "QUALIFIED",
    "evidence": "W753d live probe 2026-10-25: searchJSON Hoover Dam and Lake Mead with US bias, plus getJSON by geonameId; see plan/orders/W753d/probes/geonames.live-probe.json"
  }
}
```

### Sketchfab registry row

```json
{
  "id": "sketchfab",
  "displayName": "Sketchfab downloadable models",
  "dataKinds": ["model3d"],
  "enabled": true,
  "disabledReason": null,
  "adapter": "sketchfab-data-api-v3",
  "contractRef": {"file": "build/config/provider_contracts.json", "path": "model3dProviders.sketchfab"},
  "cost": {
    "costClass": "keyed-free", "incrementalCostUsd": 0, "currency": "USD", "auth": "api-key",
    "credentialEnvName": "SKETCHFAB_API_TOKEN", "evidenceRef": "https://sketchfab.com/developers/data-api/v3", "evidenceStatus": "verified"
  },
  "rights": {
    "license": "Per-model CC0, CC BY, CC BY-SA without NC/ND, or Sketchfab Standard",
    "attribution": "Per-model author, required attribution, license and model URL",
    "commercialUse": true,
    "evidenceRef": "https://www.sketchfab.com/blogs/community/refine-downloadable-model-searches-with-new-license-filters/"
  },
  "ratePolicy": {
    "mechanism": "provider-dispatch", "providerKey": "sketchfab", "minIntervalMs": 1000,
    "maxConcurrent": 1, "evidenceRef": "https://sketchfab.com/developers/data-api/v3"
  },
  "relevance": {"baseRank": 10, "geography": ["*"], "eraFromYear": null, "eraToYear": null, "channels": ["*"]},
  "qualification": {
    "status": "QUALIFIED",
    "evidence": "W753d live probe 2026-10-25: downloadable attributed commercial-license results for Hoover Dam and hydroelectric turbine; one download-info response, zero archive bytes; see plan/orders/W753d/probes/sketchfab.live-probe.json"
  }
}
```

### Provider contract rows

Add this object at `geodataProviders.geonames`:

```json
{
  "endpoint": "https://secure.geonames.org",
  "officialDocs": [
    "https://www.geonames.org/export/geonames-search.html",
    "https://www.geonames.org/export/web-services.html",
    "https://www.geonames.org/export/JSON-webservices.html",
    "https://www.geonames.org/export/"
  ],
  "auth": "GEONAMES_USERNAME query parameter; HTTPS secure endpoint",
  "operations": ["searchJSON", "getJSON"],
  "queryProfile": "name plus requirement-supplied featureClass, featureCode and countryBias; maxRows 10",
  "responseShape": "searchJSON.geonames[] and getJSON.geoname with geonameId, name, lat, lng, countryCode, fcl and fcode",
  "rightsPolicy": "CC-BY-4.0; attach license and GeoNames attribution to every value",
  "ratePolicy": "Free tier: 1,000 credits per hour and 10,000 per day per username; one request per second, one concurrent request",
  "docsCheckedOn": "2026-10-25"
}
```

Add this object at `model3dProviders.sketchfab`:

```json
{
  "endpoint": "https://api.sketchfab.com/v3",
  "officialDocs": [
    "https://docs.sketchfab.com/data-api/v3/index.html",
    "https://sketchfab.com/developers/download-api/downloading-models",
    "https://www.sketchfab.com/blogs/community/refine-downloadable-model-searches-with-new-license-filters/",
    "https://sketchfab.com/licenses"
  ],
  "auth": "Authorization: Token SKETCHFAB_API_TOKEN",
  "operations": ["GET /search?type=models&downloadable=true", "GET /models/{uid}/download"],
  "responseShape": "search.results[] model uid, name, viewerUrl, isDownloadable, license and user; download response gltf/usdz temporary URLs",
  "rightsPolicy": "Accept CC0/public domain, CC BY, CC BY-SA without NC/ND, and Sketchfab Standard; preserve author, raw license, model URL and attribution; reject all other licenses",
  "ratePolicy": "No numerical quota identified in checked API docs; serialize at one request per second and honor 429/Retry-After",
  "probeDownloadLimitBytes": 50000000,
  "docsCheckedOn": "2026-10-25"
}
```

### Router adapter imports and registration

```js
import {geonamesAdapter} from "./data_adapters/geonames.mjs";
import {sketchfabAdapter} from "./data_adapters/sketchfab.mjs";
export const DATA_SOURCE_ADAPTERS = Object.freeze({"wikidata-p625-v1": wikidataP625Adapter, "geonames-search-v1": geonamesAdapter, "sketchfab-data-api-v3": sketchfabAdapter});
```

`geonamesAdapter` accepts the common `label/source/root/transport` interface plus optional `requirement`; the router must pass the current requirement profile through for feature-class, feature-code and country-bias filtering.

## Shared gate and test-map rows

These shared files were not modified by W753d. The new files should be added to `GATE_FILES_AUTO` in `build/tools/lib/gate_file_tiers.mjs`, alongside the existing AUTO-tier `build/tools/test_p04_model3d_routing.mjs` precedent:

```js
"build/tools/lib/data_adapters/geonames.mjs",
"build/tools/lib/data_adapters/sketchfab.mjs",
"build/tools/test_w753d_keyed_adapters.mjs",
```

Add these mappings to `build/config/affected_tests.json`:

```json
{"path":"build/tools/lib/data_adapters/geonames.mjs","tests":["build/tools/test_w753d_keyed_adapters.mjs"]},
{"path":"build/tools/lib/data_adapters/sketchfab.mjs","tests":["build/tools/test_w753d_keyed_adapters.mjs"]},
{"path":"build/tools/test_w753d_keyed_adapters.mjs","tests":["build/tools/test_w753d_keyed_adapters.mjs"]},
{"path":"plan/orders/W753d/probes/**","tests":["build/tools/test_w753d_keyed_adapters.mjs"]}
```

## Validation and changed paths

- `node --check build/tools/lib/data_adapters/geonames.mjs` — pass.
- `node --check build/tools/lib/data_adapters/sketchfab.mjs` — pass.
- `node build/tools/test_w753d_keyed_adapters.mjs` — pass; offline only, through `createRecordedTransport`.
- Live provider requests were limited to the three GeoNames requests and three Sketchfab requests recorded above. No Sketchfab archive bytes were downloaded.
- The environment scan checks changed-file contents against both `GEONAMES_USERNAME` and `SKETCHFAB_API_TOKEN` values without printing either value.
- W753d changed paths are the two adapters, the named offline test, this report, and the four probe JSON records. No registry, contract, router, gate-tier, affected-test, package, rule-registry or other shared file was edited. No commit was made.
