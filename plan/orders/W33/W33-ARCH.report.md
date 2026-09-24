## Changes

- **LoC API:** Added a persistent, cross-process limiter: JSON 15/min (official 20), media 100/min (150), MARCXML 25/min (30). It records typed cooldowns on 429/challenges, honors longer `Retry-After`, and refuses requests until `until`. Searches request up to 100 results in one call, use facets, and avoid per-result item fetches. Rights statements are retained verbatim.
- **LoC Labs:** Added weekly conditional package caching and local keyword/date/location search. Free-to-use and stereographs are cached; incomplete package refreshes are reported in diagnostics. Tile image GETs have a rate-limited helper.
- **NCEI:** Added the data-only GET adapter, parameter validation, structured 400 parsing, and dataset/station/date/request provenance. The canary uses station `USW00094728`.
- **ScienceBase / NOAA:** Watch status remains `challenge-no-documented-alternative`; imagery routes through Commons agency search. Details and official URLs are in [ARCHIVE_API_NOTES.md](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/docs/ARCHIVE_API_NOTES.md>).

## Live smoke

- LoC JSON: **1 GET**, 403 HTML challenge; cooldown recorded until **2026-09-24 18:44:58Z**. The watch recorded `cooldown`, `degraded:false`, and dispatched no second request.
- Labs: **2 packages indexed** (2,610 free-to-use; 39,532 stereographs). Sanborn’s 86,352,964-byte file timed out on two full GETs (90s and 240s); a range GET confirmed its size, but no cache was published. The Labs canary passed.
- Tile media: **5 JPEGs verified** with 200 responses; one additional attempt failed in transport.
- NCEI: **3 GETs**—one structured 400 when stations were omitted, then two 200 responses with one annual row each.

## Verification and limits

`test_archival_sources`, `test_provider_contract_watch`, `test_niche_presets`, `test_host_rate_limiter`, and `test_ncei_access` pass. `plan/tools/regress.sh` passed its other groups; `test:engine` ended 71/72 because the sandbox denied creation under `.git/worktrees`.

Changed files include [archival_sources.mjs](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/build/tools/lib/providers/archival_sources.mjs>), the new [host_rate_limiter.mjs](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/build/tools/lib/host_rate_limiter.mjs>) and [ncei_access.mjs](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/build/tools/lib/providers/ncei_access.mjs>), watch/config/domain strategy, gate registration, docs, and related tests.

Sanborn is not yet indexed. A distinct `loc-labs` router ID and wiring the generic downstream media downloader to the tile limiter would require files outside this order’s allowed-write list; Labs currently runs through the existing `loc` route.