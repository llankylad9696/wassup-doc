# W786 implementation report

## Result

The Commons agency adapter now retains page-level PD-USGov template names, relevant hidden license/agency categories, external upstream source URLs, and NOAA/Flickr identifiers on each accepted candidate. Agency attribution includes the upstream ID when one is known. Rights normalization and rejection criteria are unchanged.

## Changes

- `build/tools/lib/providers/archival_sources.mjs`: the existing info request now batches `imageinfo`, hidden `categories`, and namespace-ten `templates`. Candidate provenance is parsed from those results and extmetadata Credit/Source; Commons/Wikipedia links are excluded. Missing provenance values are `null`.
- `build/tools/test_archival_sources.mjs`: verifies the single batched info request, template/category parsing, source URL filtering, NOAA and Flickr IDs, attribution, and null behavior.
- `build/tools/fixtures/w786/commons_api_responses.json`: eight compact metadata-only cases. Five are excerpts from this W786 live run; three are recorded W783 Commons API examples for the NOAA `r00imm61` / `wea00741` and Flickr `11171485533` identities. No media bytes are stored.

## Live Commons check

The bounded run used the six ordered queries with a five-candidate limit and no query retries. Its retained detail records contain ten candidates from `NOAA dam reservoir` and `USGS aerial survey river`. Retry-After was honored by the request runner when supplied. The retained capture has no detail response for the other four query strings, so their no-hit versus request-error status is unavailable.

| Query | Commons file | Template | Agency | License categories | Upstream URL | Upstream ID | Attribution |
|---|---|---|---|---|---|---|---|
| NOAA dam reservoir | Reservoir Filling Behind the Grand Ethiopian Renaissance Dam (CIRA 2025-09-15 - 20200).png | `PD-USGov-NOAA` | NOAA | `PD US NOAA` | `https://satlib.cira.colostate.edu/weather_media/reservoir-filling-behind-the-grand-ethiopian-renaissance-dam` | null | NOAA |
| NOAA dam reservoir | Reservoir Filling Behind the Grand Ethiopian Renaissance Dam (CIRA 2025-09-15 - 20210).png | `PD-USGov-NOAA` | NOAA | `PD US NOAA` | `https://satlib.cira.colostate.edu/weather_media/reservoir-filling-behind-the-grand-ethiopian-renaissance-dam` | null | NOAA |
| NOAA dam reservoir | Reservoir Filling Behind the Grand Ethiopian Renaissance Dam (CIRA 2025-09-15 - 20230).png | `PD-USGov-NOAA` | NOAA | `PD US NOAA` | `https://satlib.cira.colostate.edu/weather_media/reservoir-filling-behind-the-grand-ethiopian-renaissance-dam` | null | NOAA |
| NOAA dam reservoir | Reservoir Filling Behind the Grand Ethiopian Renaissance Dam (CIRA 2025-09-15 - 20240).png | `PD-USGov-NOAA` | NOAA | `PD US NOAA` | `https://satlib.cira.colostate.edu/weather_media/reservoir-filling-behind-the-grand-ethiopian-renaissance-dam` | null | NOAA |
| NOAA dam reservoir | Reservoir Filling Behind the Grand Ethiopian Renaissance Dam (CIRA 2025-09-15 - 20250).png | `PD-USGov-NOAA` | NOAA | `PD US NOAA` | `https://satlib.cira.colostate.edu/weather_media/reservoir-filling-behind-the-grand-ethiopian-renaissance-dam` | null | NOAA |
| USGS aerial survey river | USGS employee prepares unmanned aerial vehicle for takeoff.jpg | `PD-USGov-USGS` | USGS | `PD USGS` | `https://www.usgs.gov/media/images/usgs-employee-prepares-unmanned-aerial-vehicle-takeoff` | null | USGS |
| USGS aerial survey river | NASA Worldwind, USGS imagery map, Tinsley Island, California.png | `PD-USGov-USGS` | USGS | `PD USGS` | null | null | USGS |
| USGS aerial survey river | NASA Worldwind, USGS imagery map, Rough and Ready Island, California.png | `PD-USGov-USGS` | USGS | `CC-BY-SA-4.0`; `PD USGS` | null | null | USGS |
| USGS aerial survey river | USGS aerial photograph of the Prairie Chapel Ranch.jpg | `PD-USGov-USGS` | USGS | `PD USGS` | null | null | USGS |
| USGS aerial survey river | Mississippi River at Pointe a La Hache, Louisiana 1997 - aerial view.jpg | `PD-USGov-USGS` | USGS | `PD USGS` | `https://www.umesc.usgs.gov/aerial_photos/b/bs1e7_1997ob.html` | null | USGS |

The Prairie Chapel Ranch credit only linked to Wikipedia, so it correctly has no upstream URL. The stored W783 cases separately verify `PD-USGov-DOC-NOAA` → NOAA / `r00imm61`, `PD-USGov-NOAA` / `wea00741`, and `PD-USGov-USGS` / Flickr `11171485533`.

## Validation

- `node build/tools/test_archival_sources.mjs` — PASS.
- `npm run test:affected -- --base HEAD` — FAIL, 353 passed and 14 failed out of 367 tests. The run emitted load and input-race diagnostics; the worker budget was eleven (six general, three git-heavy, two filesystem-heavy). The failures recorded by the run were:
  - `build/tools/test_affected_tests_pool.mjs` — failed; detailed diagnostic not retained.
  - `build/tools/test_p_data_values.mjs` — failed; detailed diagnostic not retained.
  - `build/tools/test_pool_slice_stream.mjs` — failed; detailed diagnostic not retained.
  - `build/tools/test_provider_profiles.mjs` — failed; detailed diagnostic not retained.
  - `build/tools/test_provider_qualification_genesis.mjs` — truncated-output miss.
  - `build/tools/test_ship_fast_path.mjs` — truncated-output miss.
  - `build/tools/test_treatment_fixture_qa.mjs` — failed; detailed diagnostic not retained.
  - `build/tools/test_treatment_ranking.mjs` — exit one; output was truncated from the retained transcript.
  - `build/tools/test_undefined_identifiers.mjs` — exit one; output was truncated from the retained transcript.
  - `build/tools/test_w358_p00_p03_real.mjs` — exit one; output was truncated from the retained transcript.
  - `build/tools/test_w593_lineage_incremental.mjs` — timed out (`ETIMEDOUT`).
  - `build/tools/test_w751a_catalog_index.mjs` — assertion failure: no derived data slot.
  - `build/tools/test_w769_remotion_catalog.mjs` — timed out (`ETIMEDOUT`).
  - `build/tools/test_w777_chapter_motion_intent.mjs` — temporary cleanup failed with `EBUSY` while unlinking a test temp file.

Three tests initially failed in the worker pool and passed alone: `test_engine_release_comparison_reuse.mjs`, `test_w722_media_process_pool.mjs`, and `test_w771_catalog_harness.mjs`. Three input-race reruns were reported for `test_p_audio_sourcing.mjs`, `test_provider_qualification_release.mjs`, and `test_w358_p04_p06_real.mjs`; they are not in the final failure list.

## Authority and execution metadata

- Work order: W786 under the supplied standing user authority; no control-packet governance edit, commit, release, upload, or publication was made.
- Requested model/effort: `gpt-6-luna` / `xhigh`. Returned model/effort metadata: unavailable from the local Codex execution host.
- Protocol: local edits and validation in the named W786 checkout; Commons requests were read-only. Request/response IDs and exact token usage: unavailable.
- Next permitted action: director review of this report and the W786 diff. The failed affected tests need their owning validation order before any separate repair.

## Changed paths and evidence hashes

Changed paths:

- `build/tools/lib/providers/archival_sources.mjs`
- `build/tools/test_archival_sources.mjs`
- `build/tools/fixtures/w786/commons_api_responses.json`
- `plan/orders/W786/report.md`

The shared gate/config files were not edited. The hash table covers the implementation, test, and fixture; it omits this report's self-referential hash.

| Path | SHA-256 |
|---|---|
| `build/tools/lib/providers/archival_sources.mjs` | `CBEC5ADDF24599CF71FC91A3610998B42EB6903AEDBA781A3A76B9E98CC954B0` |
| `build/tools/test_archival_sources.mjs` | `44D2A2C677791C314BE145A7FD9560312A769BA0B97248DA8C6EB7A7F0142493` |
| `build/tools/fixtures/w786/commons_api_responses.json` | `7673B4C38D760F0AE91F8AC99B5F092E91C9CB0E93835E68816667CD6C2345E1` |
