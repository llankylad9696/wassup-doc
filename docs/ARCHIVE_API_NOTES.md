# Archive API notes — verified against official docs and live calls (2026-09-24)

Verified by the director from the official documentation plus live requests from an unsandboxed shell. Adapters in build/tools/lib/provider_clients.mjs / lib/providers/* must follow these.

## NARA — National Archives Catalog API v2 (works)
- Docs: https://catalog.archives.gov/api/v2/api-docs/ (Swagger), https://www.archives.gov/research/catalog/help/api-getting-started
- Base `https://catalog.archives.gov/api/v2/`, header `x-api-key: <NARA_API_KEY>`. Quota: 10,000 queries/month per key by default.
- Search `GET /records/search` — params: `q` (boolean AND/OR/NOT, wildcards, "phrases"), `page`, `limit` (default 20), `searchAfter` (deep paging), `sourceIncludes` (e.g. `naId,title,useRestriction.status,digitalObjects.objectUrl,digitalObjects.objectType`), `availableOnline=true`, `levelOfDescription` (recordGroup|collection|series|fileUnit|item), `typeOfMaterials` (exact: `Photographs and other Graphic Materials`, `Moving Images`, `Textual Records`, `Architectural and Engineering Drawings`, `Data Files`, `Maps and Charts`, `Sound Recordings`, `Artifacts`), `objectType` (e.g. `JPG,PDF`), `startDate`/`endDate`, `geographicReference`, `creators`, `[field]_exists`, `[field]_is_not`.
- Response: `body.hits.total.value`, `body.hits.hits[]._source.record` → `digitalObjects[].objectUrl|objectType|objectFilename|objectFileSize`, `useRestriction.status` ("Unrestricted" | "Restricted - Possibly" | "Restricted - Fully" | "Restricted - Partly"), `accessRestriction.status`.
- Live: `q=Hoover Dam construction&availableOnline=true&limit=50` → 32,070 total; page of 50 = 42 Unrestricted, 7 Restricted-Possibly, 1 Restricted-Fully. Use limit 25-50 and keep only `Unrestricted` (treat Restricted-* as not usable). Combining typeOfMaterials+levelOfDescription+objectType narrows heavily (1 result) — apply typeOfMaterials only when the plan needs a specific media class.

## DPLA — API v2 (works)
- Docs: https://pro.dp.la/developers/requests (field search, pagination, facets).
- `GET https://api.dp.la/v2/items?api_key=<DPLA_API_KEY>`; `page_size` max 500, `page` max 100.
- Field filters use the field name as the parameter; exact values must be QUOTED and combined with `exact_field_match=true`. Rights filter that works: `rights=%22http://rightsstatements.org/vocab/NoC-US/1.0/%22&exact_field_match=true`. Unquoted URL returns 0; wildcard on rights returns HTTP 400.
- `sourceResource.type` is case-sensitive (`image`, `moving image`). Media: `object` (thumbnail/preview), `isShownAt` (source page), `hasView.@id` when present.
- Live rights facet for "Hoover Dam": NoC-US 897, CNE 197, InC 102, PDM 51, InC-EDU 18, UND 15, CC-BY … → usable classes: NoC-US, PDM (publicdomain/mark), CC0, CC-BY(-SA); reject InC*, CNE, UND, NoC-CR, NoC-NC.
- Note: DPLA `object` is often only a 150px thumbnail; full-resolution media must be resolved from `isShownAt`/`hasView` at the contributing institution — record that a full-res fetch is needed and review the full-res file, never the thumbnail.

## Internet Archive — advancedsearch + metadata (works)
- `https://archive.org/advancedsearch.php?q=...&fl[]=identifier&fl[]=title&fl[]=licenseurl&fl[]=mediatype&fl[]=collection&rows=50&page=1&output=json`; metadata `https://archive.org/metadata/<identifier>`; files `https://archive.org/download/<identifier>/<file>`.
- Lucene syntax: `collection:(prelinger OR fedflix)`, `mediatype:(movies OR image)`, `licenseurl:*publicdomain*`.

## Wikimedia Commons agency route (works) — use for NOAA / USGS / NASA / LoC-derived PD media
- `https://commons.wikimedia.org/w/api.php?action=query&list=search&srsearch=<terms> hastemplate:PD-USGov-NOAA&srnamespace=6&format=json` (also PD-USGov-USGS, PD-USGov-NASA, PD-USGov). Live: "deep sea submersible" + PD-USGov-NOAA → 84 files. Then `prop=imageinfo&iiprop=url|size|mime|extmetadata` for URL + licence evidence.

## USGS earthquake FDSN (works, data not media)
- `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=...&endtime=...&minmagnitude=...` → GeoJSON (for maps/data viz).

## Blocked for all programmatic clients (do NOT attempt bypass)
- loc.gov JSON API, tile.loc.gov — Cloudflare challenge on first request for every client incl. headless browsers; open issue https://github.com/LibraryOfCongress/data-exploration/issues/88 (2026-09-08, no staff reply). data.labs.loc.gov and id.loc.gov respond. Use Commons (LoC-sourced PD files) or data.labs.loc.gov bulk datasets instead.
- photolib.noaa.gov / noaa.gov digital collections — HTTP 403. sciencebase.gov (USGS) — Cloudflare challenge. Use the Commons agency route.
