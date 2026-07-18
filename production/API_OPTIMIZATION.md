# API and AI implementation

Verified against current official documentation on 2026-07-18. The detailed
provider document ledger remains `build/config/provider_docs_audit.json`.

## Grocery routing

- Exact product/package: owned library, retailer/manufacturer source, Logo.dev or
  Brandfetch identity, then visually verified still. Never generate package evidence.
- Recall/safety evidence: FDA page/openFDA for FDA-regulated foods; FSIS for meat,
  poultry, and egg products after its adapter fixture is activated.
- Ingredient/nutrient identity: USDA FoodData Central, then verify against the
  package used in the episode because formulations change.
- Action/context footage: Pexels, Pixabay, Unsplash, Openverse, then archival/open
  sources where the story requires them.
- Generated imagery: last resort for non-evidentiary generic context or explanation.
- YouTube: Data API metadata discovery only. The current official developer policy
  forbids downloading or caching YouTube audiovisual content without prior written
  approval. Short competitor-style excerpts therefore enter only as a local,
  separately rights-reviewed asset through `media:excerpt-register`; the pipeline
  never installs or hides a YouTube ripper.

## Implemented optimizations

- Provider searches use a 24-hour content-addressed result cache keyed by provider,
  query, media type, result limit, and orientation.
- Unchanged media-plan allocations reuse the prior candidate record with zero network
  calls.
- Pexels now requests landscape/medium results, uses descriptive alt/URL text for
  relevance, and selects the rendition nearest 1080p instead of the largest file.
- Pixabay now requests horizontal photo/film results at 1280x720 minimum and selects
  the closest under-cap 1080p rendition rather than blindly choosing `large`.
- Unsplash now requests a 1920-pixel transformed image and still triggers the required
  `download_location` event only when the image is selected.
- Candidate ranking uses concrete-term coverage. One shared word in a multi-term
  query is a weak match and cannot outrank a strong topical match.
- Internal tokens such as episode IDs, item IDs, `selected`, `api`, or `rung` are
  rejected before an external search.
- A candidate ID may not be selected for two allocations.
- 429 and rate-limit-flavored 403 responses honor retry/backoff; provider failures are
  not converted into false zero-result misses.

## Official-doc constraints preserved

- Pexels: Authorization header, maximum 80 results per page, orientation/size filters,
  rate-limit headers, attribution.
- Pixabay: 100 requests per 60 seconds by default, 24-hour request caching, safe search,
  no systematic mass downloads, permanent files stored locally.
- Unsplash: maximum 30 results per page, high content filter, attribution, dynamic
  image sizing, and selection-time download tracking.
- Openverse: license-filtered open media, pagination, and rate-limit handling.
- FoodData Central: data.gov key, Branded search, CC0 data, source attribution.
- openFDA: fielded query syntax, maximum 1,000 per call, primary-source verification,
  and no medical-decision use.
- YouTube Data API: `search.list` is metadata discovery with quota cost; audiovisual
  acquisition is outside this provider route and must not be automated.

## AI tools

- Codex uses the connected image generator; Claude uses the configured AI33 route.
- AI imagery cannot be used for a real package, label, certification, recall, test,
  lawsuit, or source document.
- AI outputs require prompt provenance, independent review, artifact/readability
  review, alpha/cutout checks when applicable, and full-beat disclosure when used as
  a reconstruction.
