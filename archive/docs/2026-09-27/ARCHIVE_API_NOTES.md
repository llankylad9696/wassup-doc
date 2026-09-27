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

## Library of Congress JSON/YAML API (available when not challenged)
- Limits: [official rate limits](https://www.loc.gov/apis/json-and-yaml/working-within-limits/): keyless JSON/YAML API 20 requests/minute; image services, text services, and `/storage-services/` media 150/minute; MARCXML 30/minute. Exceeding JSON/media limits can block for one hour; MARCXML can block for 72 hours, and a request made during that MARCXML block resets its countdown. LoC warns that traffic load can lower limits and return 429 or HTML CAPTCHA pages below the listed ceilings.
- This project uses shared persistent per-class token buckets at 15/minute for JSON, 100/minute for media, and 25/minute for MARCXML. A 429 or HTML challenge records a typed host-class cooldown (normally one hour; 72 hours for MARCXML), honors a longer `Retry-After`, and prevents all requests in that class until the recorded `until` time. There is no retry or global sleep.
- Search with `fo=json&at=results,pagination`, `c` sized to need and at most 100, `fa=online-format:image`, `fa=access-restricted:false` where supported, and `dates=` facets. Use `fa=`/date facets rather than deep paging; the API caps search results at 100,000. The API search result's `image_url` is enough to build a full-size `tile.loc.gov/image-services/iiif/.../full/pct:100/0/default.jpg` URL in most cases. Do not fetch item detail for each result; retrieve `{url}?fo=json&at=item,resources` only for final candidates whose rights evidence is incomplete. Retain the rights statement verbatim and use only explicit no-known-restrictions, public-domain, or free-to-use statements.
- A direct `www.loc.gov` request returned a Cloudflare “verify you are human” page during the 2026-09-24 check. Stop on that response and retain a cooldown; never automate or bypass the challenge. `tile.loc.gov` `/storage-services/` and IIIF media GETs returned 200 `image/jpeg` in the director's smoke evidence.

## LoC Labs bulk packages (offline local search)
- Package catalog: https://data.labs.loc.gov/packages/ . Refresh package metadata at most weekly with ETag and Last-Modified conditionals, then keyword/date/location search locally. Package records carry rights and source URLs; retain their rights text verbatim.
- `free-to-use`: https://data.labs.loc.gov/free-to-use/metadata.jsonl (2,609 curated free-to-use records per the 2026-09-24 source audit). Preview media is on `tile.loc.gov`.
- `stereographs`: https://data.labs.loc.gov/stereographs/metadata.jsonl (39,532 records, 1850s–1924 per source audit).
- `sanborn`: https://loc-sanborn-maps.s3.amazonaws.com/metadata.jsonl (50,600 records / 440,000 images per source audit).
- Metadata cache is under ignored `build/runtime/loc-cache/packages/`; image requests must use the shared `loc-media` budget. These packages remain searchable while the separate `www.loc.gov` JSON class is cooling down. Each package is published only after a full validated fetch; a failed package is reported separately and is not retried for one week, while complete sibling-package caches remain searchable with `complete:false` diagnostics.

## NOAA NCEI Access Data Service (data only)
- Official user documentation: https://www.ncei.noaa.gov/support/access-data-service-api-user-documentation . GET endpoint: https://www.ncei.noaa.gov/access/services/data/v1 .
- Supported documented parameters include `dataset` (required), `stations`, `startDate`, `endDate`, case-sensitive `dataTypes`, `bbox` in north,west,south,east order, `format` (`csv`, `ssv`, `json`, `pdf`, `netcdf`), `includeAttributes`, `includeStationName`, `includeStationLocation`, and `units` (`metric` or `standard`). ISO timestamps with timezone `+` are URL-encoded. Parse structured JSON error bodies on HTTP 400. The adapter returns data plus dataset/station/date/request-URL provenance and never returns media.
- Free canary: `dataset=global-summary-of-the-year&stations=USW00094728&format=json&startDate=2024-01-01&endDate=2024-12-31` returned HTTP 200 with one annual station row on 2026-09-24. Omitting `stations` returned structured HTTP 400 (`A station is required`), so the canary names its station explicitly.

## ScienceBase and NOAA Digital Library challenge status
- ScienceBase official API docs: https://www.usgs.gov/sciencebase-instructions-and-documentation/api-and-web-services . Documented catalog route is `https://www.sciencebase.gov/catalog/...?...format=json`; checked catalog paths, including `/catalog/status`, returned Cloudflare 403 challenge pages. `beta.sciencebase.gov` returned 500. No documented alternative was identified. Classify as `challenge-no-documented-alternative`, recheck daily, and use `commons-agency` for USGS imagery.
- NOAA Photo Library `https://photolib.noaa.gov/` redirects to https://www.noaa.gov/digital-library, which returned Human Verification / CAPTCHA responses (405/403). No documented direct alternative was identified. Classify as `challenge-no-documented-alternative`, recheck daily, and use `commons-agency` with `PD-USGov-NOAA` evidence.
- Never solve or evade CAPTCHA, Cloudflare, or Akamai challenges; a challenge is a back-off signal.

## W70 source-adapter extensions

- NARA search composes keyword terms with fielded filters and inclusive `productionDate` ranges, requests type/record-group/series facets, and bounds digital-object/OCR metadata on each ARC candidate. The Catalog API prohibits caching returned content, so `searchProvider("nara", ...)` bypasses the provider-search cache. Keep ARC IDs, exact restriction text, object URLs, and the required non-endorsement attribution.
- LoC image derivatives use the IIIF image service path `{id}/{region}/{size}/{rotation}/{quality}.{format}`; `fetchLocIiifInfo` reads `info.json`, and `locIiifCropUrl` makes pixel or percentage crops. Document searches can call the word-coordinates service with `segment`, `full_text=1`, `q`, and `relevant_snippet=1`. Both share the persistent `tile.loc.gov` limiter/cooldown.
- NASA SVS is a separate route from NASA Images: `GET https://svs.gsfc.nasa.gov/api/search/?search=...` then `GET https://svs.gsfc.nasa.gov/api/{id}/`. Keep per-item credit, release/publication dates, available media resolutions, and frame-sequence metadata. Candidate rights remain review-required where item-specific or third-party rights may apply. Docs: https://svs.gsfc.nasa.gov/help/ .
- USGS 3DEP profiles use `nldi-xsatendpts` once per adjacent path leg and preserve ordered samples. TNM DEM tile search returns source product/download metadata; keep requested and reported resolution separate and state vertical datum as `not-reported` unless a response/product field supplies it. Profile arrays are geodata, not reviewable media candidates. Docs: https://api.water.usgs.gov/docs/nldi-pygeoapi/xsatendpts/ and https://www.usgs.gov/the-national-map-data-delivery/gis-data-download .
- Freesound API v2 accepts `filter` ranges for `duration`, `brightness`, `pitch`, and `bpm`, returns descriptors when named in `fields`, and supports `/sounds/{id}/similar/`. Preserve each sound's own license and uploader. Docs: https://freesound.org/docs/api/resources_apiv2.html#search-resources .
