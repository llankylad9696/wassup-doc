# Provider API notes (W30-PROV)

This note records the documentation sources that back the executable provider contracts. The
machine-readable audit is `build/config/provider_docs_audit.json`; compact fetched snapshots are
under `build/config/provider_specs/`; the daily watch report is
`build/runtime/provider_watch/latest.json`.

## Archive and aggregation routes

- NARA: the Catalog API v2 Swagger document (`https://catalog.archives.gov/api/v2/api-docs/?urls.primaryName=Api%20Docs%20V2`) is authoritative for `x-api-key`, `availableOnline`, `sourceIncludes`, nested `hits.hits`, and digital-object URLs. U.S. federal provenance is retained as evidence, not blanket rights proof.
- DPLA: the API Codex and API basics (`https://pro.dp.la/developers/api-codex`, `https://pro.dp.la/developers/api-basics`) require `api_key`, quoted rights URIs, exact field matching, and JSON-LD `docs[]`. `object` is a thumbnail; final candidates require `hasView`/`isShownBy` or a partner resolver. Calisphere IIIF, Digital Commonwealth `/manifest`, CONTENTdm `/digital/api/singleitem/.../file`, NARA object IDs, and item IIIF manifests are recorded as resolution paths; a geometry target requires verified dimensions before final use; partner and resolution counts are returned in diagnostics.
- Internet Archive: Advanced Search and metadata schema (`https://archive.org/advancedsearch.php`, `https://archive.org/developers/metadata-schema/`) are separate search/detail calls. Collection names are hints only; item rights and a descriptive User-Agent remain required.
- LoC: JSON/YAML API docs (`https://www.loc.gov/apis/json-and-yaml/`) define `fo=json`, `results[]`, `pagination`, and item-resource resolution. Search summaries are never treated as downloads.
- Commons agency route: MediaWiki Search and Imageinfo docs define continuation and `imageinfo.url`/`extmetadata`; agency public-domain templates are checked per item.

## Non-archive routes

The audit links the official docs/spec or discovery document for every key-bearing route, including
Gemini (`x-goog-api-key`), Agent.Space Responses/images, AssemblyAI transcript submit/get,
AI33 metadata, Twelve Labs, NVIDIA NIM, Europeana (`X-Api-Key`), Freesound token search,
Pexels/Pixabay/Unsplash, Logo.dev/Brandfetch, KLIPY, Openverse, NASA Images/NASA 3D,
Smithsonian Open Access, Poly Haven, Natural Earth, Wikidata, USGS FDSN, Protomaps,
Wikimedia Enterprise, and the local OmniRoute OpenAI-compatible endpoint. Pollinations is
explicitly disabled for production images; only the approved Agent.Space image routes may create
image residuals. Deprecated DeepSeek, Alibaba/DashScope and router gateways are documented but
not probed unless a routing policy explicitly qualifies an overflow lane.

## Watch behavior

The contract watch hashes the fetched spec/changelog/documentation source, compares a normalized
structural snapshot, validates a free canary response, and writes a typed result. Optional fields
are accepted; endpoint/version/header/limit changes may be auto-applied only from the allow-list
and only when the canary passes. Rights, licence, attribution, provenance and disclosure rules
are never auto-relaxed. Breaking changes produce a director repair order under
`plan/orders/auto/`; bot challenges are recorded as `provider-blocked-bot-challenge` and the route
is degraded so preflight skips it unless it is the sole required capability.

## W70 newly-used capabilities

- `nasa-svs` is a distinct search/detail provider from NASA Images. It supplies Earth-science visualization candidates while preserving per-item credit, release dates, available resolutions, and frame-sequence metadata. `usgs-3dep` is a geodata route: path profiles and The National Map DEM products are returned under `geodataArtifacts`, never counted as visual-media candidates. Requested resolution and reported vertical datum remain separate evidence fields.
- Freesound `freesound` search accepts bounded `duration`, `brightness`, `pitch`, and `bpm` ranges and `similarTo` sound IDs. The sound list includes those descriptors and its own license on every candidate; the adapter never substitutes an original download for an API preview.
- AssemblyAI navigation metadata is opt-in on `transcribeArchiveWindow` for `source-interview`, `source-audio`, or credited excerpts: `speaker_labels`, `entity_detection`, and `auto_highlights` (key phrases). The supported CLI form is `node build/tools/transcribe_aai.mjs <window.wav> --source-interview-navigation --speaker-labels --entity-detection --key-phrases --output_dir <navigation-dir>`. It writes `*.navigation.json` with `navigationOnly:true` and never writes the narration `audio.json`; the source adapter sends no options for narration. Tests use only mocked runners/transcribers.
- SOT locating can use `fetchYoutubeCaptions` for manual/automatic JSON3/VTT subtitles, match the requested quote, then pass the exact padded window to `extractSotSection` (`yt-dlp --download-sections "*start-end"`). A persistent YouTube cooldown recorder is required before caption dispatch; 429/challenge results are recorded and stop that request.
- Competitor snapshots for vidIQ/NexLev use `schemaVersion: 1`, `kind: "competitor-snapshot"`, ISO `capturedAt`, `snapshotDate`, `channel`, `providers`, `sampleCount`, and `samples[]` with unique `videoId` values and numeric `metrics` keyed by channel-standard metric path. At least five videos are required to propose a median. `npm run channel:standards -- --channel <slug> --competitor-snapshot <project-relative-json>` writes only a hash-bound `standards_proposals/competitor-*.json`; it never changes `channel_standards.json`. Applying one always needs exact-hash Astra/Opus director approval.

Official references: [AssemblyAI speech understanding](https://www.assemblyai.com/docs/speech-understanding/getting-started), [yt-dlp README](https://github.com/yt-dlp/yt-dlp/blob/master/README.md), [Freesound API v2](https://freesound.org/docs/api/resources_apiv2.html), and [NASA SVS API help](https://svs.gsfc.nasa.gov/help/).
