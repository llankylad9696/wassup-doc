# API Provider Contracts

This file is the cross-agent map for documentary sourcing. Claude and Codex use the same registry, adapters, review artifacts, and fail-closed rules. The machine-readable source of truth is `build/config/provider_contracts.json`; `npm run test:providers` refuses production when an enabled source lacks an adapter or a documented payload contract.

## LLM routing (W22-R, 2026-09-23)

Gemini media triage/review uses the exact model IDs observed from the Gemini `/v1beta/models`
catalog and independent per-key project quota pools. Limits are capped at 80% of the user-supplied
AI Studio RPM/TPM/RPD values and reset at midnight America/Los_Angeles; request image/frame caps
keep Gemma requests well below the 16K TPM/key/minute ceiling. Script, storyboard, metadata and
documentation drafts use local Claude Opus 5.5; script critique and generated images use Agent.Space
(`gpt-6-astra`, observed `gpt-image-2.5-flare` then `gpt-image-2`). DeepSeek and Alibaba/Qwen are
deprecated and disabled; any remaining reference must fail closed as `provider-deprecated`.

## Geodata acquisition contracts (W20-D)

Map treatments use the separate `geodataProviders` section in the same machine-readable contract. These routes are not media-search providers and therefore do not enter the ordinary all-provider media fan-out:

- Wikidata: call `wbsearchentities`, then `wbgetentities` for claims `P625`. Preserve the QID, exact label, description, coordinate and entity URL. Auto-accept only one exact label match whose evidence identifies a place entity; all other results are a typed `geodata_ambiguous` review requirement. Wikidata data is CC0.
- Natural Earth: acquire the official `nvkelso/natural-earth-vector` GitHub mirror at acquisition time. Use 1:110m land for the globe texture and 1:50m/1:110m admin-0/admin-1 GeoJSON for region joins. Preserve the source URL, source hash, feature identifiers (`ISO_A3` / `iso_3166_2`) and public-domain attribution.
- Protomaps: `build/tools/lib/map_tiles.mjs` remains the bounded PMTiles extractor. Its ODbL attribution (`© OpenStreetMap contributors, Protomaps`) is mandatory in every map bundle and renderer parameter set.

Geodata requests use the existing `http.mjs` deadline policy and provider-rate-limit ledger. Fixture tests inject response/tile fetchers and do not cross the network.

## Non-negotiable request flow

1. Search every relevant enabled provider and record the provider, query, returned count, total available, continuation token/page, and declared response shape.
2. Resolve direct media separately when the search result is only metadata. Library of Congress requires the item resources record; Wikimedia requires `imageinfo`; archive sources frequently require a second item/metadata request.
3. Create an immutable candidate batch hash before review. Shortlists, strips, selections, and downloaded assets must bind to that exact hash and stable `provider:id` value.
4. Review what is actually visible or audible, including usable video/audio intervals. Rights evidence is item-specific. Unknown, NC, ND, restricted, or contradictory rights fail closed.
5. Download into staging, validate magic bytes and decode/probe the media, then atomically install it and write a hashed manifest. HTML/JSON error pages, empty bodies, wrong media kinds, and partial batches are refused.
6. Zero candidates or an adapter/network error is not a successful search and cannot authorize descending the fallback ladder.

## Provider-specific points agents commonly miss

- Wikimedia: search is File namespace only; follow `continue.sroffset`; resolve originals through `imageinfo.url`; include the descriptive User-Agent and OAuth bearer configured by this project.
- Commons agency: use the existing Wikimedia Commons API for `PD-USGov-NOAA`, `PD-USGov-USGS`, `PD-USGov-NASA`, or Library-of-Congress public-domain template searches; retain the originating agency, Commons file page, and license template as rights evidence. Commons is not blanket permission.
- Library of Congress: the search response is discovery metadata. Fetch each selected item with `fo=json&at=item,resources` before deciding that direct usable media exists.
- Europeana: the API key is `wskey`; use `profile=rich`, `media=true`, and `reusability=open`; follow `nextCursor` and still verify each returned rights URI.
- Smithsonian: media is nested under `descriptiveNonRepeating.online_media.media`. Do not label a result CC0 unless its own metadata says CC0.
- NASA 3D Resources: fetch the recursive GitHub tree at runtime through the normal request/rate-limit/ledger path, cache an in-process manifest, search only glTF/GLB/STL blobs, and retain both the GitHub record URL and raw source URL. Rights are public-domain under NASA media-usage guidance, with NASA attribution and an explicit no-endorsement/no-logo-misuse restriction.
- Poly Haven: query the public `assets` indexes for models, HDRIs and textures, resolve shortlisted files through each asset's `info` response, and admit only CC0 assets. HDRI/texture rows retain their supporting asset type while using the `model3d` media class for the 3D treatment lane.
- Smithsonian 3D: accept only explicit CC0 Open Access glTF/GLB/STL media; Open Access without CC0 remains ineligible for the model3d lane.
- Internet Archive: search returns identifiers; usable files come from each identifier's metadata file list. The archival adapter uses Lucene `collection:(prelinger OR fedflix OR usgovernmentdocuments OR usgovernmentdocumentsandimages)`, the requested `mediatype` (`movies`/`image`), and public-domain/CC `licenseurl` filters; collection names alone do not prove rights.
- Openverse: image and audio routes exist, not video. For ambience audio query `/v1/audio/` with `license=cc0,pdm` by default; preserve the foreign landing page and returned license/version, and fail closed on any other rights value.
- DPLA: `docs[]` aggregates partner records. The adapter sends quoted exact rights URI filters with `exact_field_match=true`, preserves case-sensitive `sourceResource.type`, and requires full-resolution `hasView.@id`/`isShownBy` media (a media-bearing `isShownAt` is an explicit fallback); `object` is thumbnail-only and is never the asset under review. `isShownAt` remains source-page provenance; rights remain item-specific and are verified again.
- NARA: query `catalog.archives.gov/api/v2/records/search` with `x-api-key`, `availableOnline=true`, `sourceIncludes`, and a 25–50 record page; inspect up to three pages and keep only exact `useRestriction.status=Unrestricted`. Do not stack `typeOfMaterials`, `levelOfDescription`, and `objectType` by default; resolve `digitalObjects`/`objects`, preserve the item restriction fields, and reject records without explicit usable rights evidence.
- NOAA Photo / Ocean Exploration: keyless public search at `photolib.noaa.gov`; retain the item page and photographer/credit line. Federal-agency imagery maps to `public-domain` only when no contradictory third-party restriction is present.
- USGS: keyless ScienceBase catalog search at `sciencebase.gov/catalog/items`; resolve multimedia links before review, retain USGS credits, and apply the same conservative federal-agency rights rule.
- LoC, NOAA Photo, and ScienceBase bot challenges are typed `provider-blocked-bot-challenge`; preflight skips them and no browser/challenge bypass is attempted. The source ladder replacement is `commons-agency`. Official JSON-only earthquake/NCEI routes may be used when reachable, but data-only responses do not become media candidates without a direct reviewable asset.
- Archival rights mapping is explicit: RightsStatements `NoC`/no-known-copyright and agency public-domain evidence map to `public-domain`; CC0, CC-BY, and CC-BY-SA map to their corresponding engine classes; `InC`, restricted, copyright, NC/ND, missing, or contradictory evidence is typed `rights-not-usable` and omitted from candidates.
- Pexels/Pixabay: record creator and source provenance. For Pixabay video, try the largest non-empty variant and descend only to the next supplied variant.
- Unsplash: still images only. Search with the public `Client-ID` access key, `content_filter=high`, and the requested orientation. Preserve `user`, `links.html`, and the hotlinked `urls` fields; when a reviewed photo is applied, trigger its exact `links.download_location` and retain photographer/Unsplash attribution.
- Freesound: use `/apiv2/search/`, request needed fields in the search call, and use API-accessible previews. Original downloads require OAuth2 and may not be silently assumed.
- NARA has an active key-authenticated contract and executable adapter; its issued key is read only from the environment and item restrictions remain mandatory. Trove remains dormant until its pending key and v3 fixtures pass; documentation URLs are not credentials.
- AI33: v3 TTS/dialogue uses `xi-api-key`; generation creates an asynchronous task. Only final URLs from a completed task are production assets. Suno stream URLs are previews. The Imagen model must be selected from `/v1i/models`; the project must not guess a model ID.

Credential values live only in the project `.env`, which is ignored by git. `npm run credentials:status` prints readiness only and never the values.
