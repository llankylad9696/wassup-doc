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
