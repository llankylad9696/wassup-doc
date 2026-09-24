# W33-ARCH follow-up (director notes, 2026-09-24 18:40) — fold into docs/ARCHIVE_API_NOTES.md after W33 lands

- ScienceBase (www.sciencebase.gov/catalog): Cloudflare managed challenge for every client from this network,
  including the official sciencebasepy `SbSession().find_items` (403 "Just a moment"), curl, and a real browser (the
  user also gets "verify you are human"). No documented unchallenged route. Not essential: data-only for us.
  Official status (USGS "ScienceBase updates winter 2026"): new FastAPI + Globus API, current API operational
  through FY26, deprecation starting calendar 2027; new Python/R clients planned.
- Successor catalog, public and NOT challenged: USGS Science Data Catalog API, OpenAPI at
  https://data.usgs.gov/datacatalog/api/openapi.json (v3.1.0). Useful public endpoints:
  - `GET /datacatalog/api/dcat/?page=&size=&start_date=&end_date=` → DCAT-US records (title, description, keyword,
    theme, spatial, distribution[] with metadata XML + DOI landing pages). Live 200 on 2026-09-24.
  - `GET /datacatalog/api/search/{record_id}`; `GET /datacatalog/api/harvest/sources`.
  - `POST /datacatalog/api/data-release/search` uses Globus Search syntax ({"q": ..., "limit": ...}); returned 0
    public results for "earthquake" — appears scoped to the new data-release system.
  Candidate future adapter (data discovery for earth-ocean-science), low priority; many file downloads still
  resolve to sciencebase.gov.
- USGS imagery alternatives that answer normally: Wikimedia Commons `hastemplate:PD-USGov-USGS` (commons-agency,
  already integrated); https://www.usgs.gov/products/multimedia-gallery/images (200; candidate adapter).
  The USGS Denver Library Photographic Collection (library.usgs.gov/photo) loads but fetches its data from
  sciencebase.gov, so it is challenged too.
- Internet Archive: our adapter already matches the official About Search docs (advancedsearch.php, Lucene q,
  fl[], rows ≤ 50, output=json); the cursor scrape API (services/search/v1/scrape) is only for > 10,000 results.
