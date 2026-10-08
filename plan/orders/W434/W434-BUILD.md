Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W434.astra.md

Implement order W434 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W434.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W434/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W434-READY-TO-SHIP: yes|no`.
Repo governance (failed W305/W285 before): every NEW build/config/*.json and every new test named by a package
script must be registered in exactly one tier in build/tools/lib/gate_integrity.mjs, and every new config file needs
a configCoverage entry plus a config-governance-<name> rule in build/config/rule_registry.json (copy the shape of
config-governance-supervisor-side-lane; its validator enforcement must point at the module that reads the file).
NEW tests you write use the fixture-episode helpers (build/tools/lib/fixture_episode.mjs), never a literal EP### id;
never rewrite identities in existing tests.
STRICT SCOPE: change ONLY the files listed on the schematic Files: lines; any other changed file fails verification.
Do not change test expectations, fixtures, pinned hashes, assertions, package scripts, routes or docs unless the
schematic names that exact change. Do not tidy or "improve" anything else. Follow the instructions literally.

## Original order (context)
# W434 brief - adaptive data sourcing (director design input; schematic not yet written)

User HARD RULE 2026-10-08 (DECISIONS.md "Adaptive sourcing"): every stage sources from ALL registered sources
relevant to the need (data kind, beat/storyboard context, era/place, channel niche), adapting per
episode/channel; new sources register by capability, never one hard-wired source. Coordinates: Wikidata first.

## Why now
plan/tools/rehearse_ep001_real.mjs (EP001 retained data, offline) reaches P06 and stops on 5 essential map
requirements (dataRefs coordinates + source-claim; treatments globe-corridor/map-locator/map-route): the P-era
has no source that turns a place into coordinates. Charts/comparisons are already covered by retained evidence
(inventory_summary evidenceFedTreatments, 513f947). model3d requirements will hit the same wall.

## Existing, proven pieces to carry forward (do not rebuild)
- build/tools/lib/geodata_adapters.mjs: resolveWikidataPlace (wbsearchentities + wbgetentities P625,
  disambiguateWikidataCandidates, withProviderDispatch rate policy), Natural Earth layers, rights constants.
- build/tools/lib/geodata_acquisition.mjs prepareGeodataForBeat; geodata_bundle.mjs (S-era callers).
- build/config/provider_contracts.json geodataProviders: wikidata, natural-earth, ncei-access, protomaps.
- Media provider selection is already capability based: p_provider_requests.mjs selectPProviderRoutes.

## Design to specify in the schematic
1. build/config/data_source_registry.json: sources declared by data kind (coordinates, region-geometry,
   numeric-series, paired-states, entity, model3d, ...), cost class (free only, evidenced), rate policy,
   contract ref, relevance hints (scope/era/geography/niche). Internal "retained-evidence" source included.
   Governance: gate_integrity tier + configCoverage + config-governance rule.
2. lib/data_source_router.mjs: selectDataSources({requirement, dataKind, channelProfile}) ranks every
   registered source for the kind by relevance; resolveDataKind tries them in rank order, records each
   attempt (no silent fallback), returns typed values with provenance/rights.
3. P04: for each requirement data kind not evidence-fed, call the router; emit data-source candidates and a new
   value artifact (e.g. role "data-values", DataValueSetV1: dataSourceHash -> {kind, value, provenance,
   rights}); update EXECUTION_MAP role list/gates (architecture bijection test).
4. P06 inventory_summary dataCoverage: covered when every non-evidence-fed kind has a resolved data value.
5. P10/P11: map treatments read coordinates from the P04 data-values artifact (hash-bound), not a cache.
6. Offline tests with recorded Wikidata responses; rehearsal fixture gains recorded geocode responses.
7. Audit every other stage for single hard-wired sources (fact sweep can be a Luna read-only task) and
   list follow-ups; the rule applies project-wide.

## Source inventory (user 2026-10-08: include every relevant free / keyless source; verify each live before enabling)
Verified already in place: provider fit by content class (sourcing_query_planner.providerFitsContentClass: historical
beats never go to stock sites; NASA only for space/earth-science intent) and provider-native query syntax
(provider_clients.mjs / providers/archival_sources.mjs: NARA productionDate ranges, Internet Archive Lucene
mediatype/date, Wikimedia srnamespace=6 + filetype/incategory, LoC endpoint per media, stock short terms).
To register by capability (data_source_registry for data; provider_registry + contracts + profiles for media),
each with official docs, rights class, rate policy and a live probe before enabling (never remove a provider):
- Coordinates/places: Wikidata P625 (exists, wire first); OpenStreetMap Nominatim (keyless, 1 req/s, ODbL credit).
- Measured numeric series: USBR RISE (Lake Mead / reservoir levels, keyless); USGS Water Services (keyless);
  World Bank API (keyless); Eurostat / OECD SDMX (keyless) for non-US channels.
- Museum media, CC0/open access, keyless: Metropolitan Museum Open Access API; Art Institute of Chicago API;
  Cleveland Museum of Art Open Access; Wellcome Collection Catalogue API.
- Keyed but free (ask user for keys only if wanted): Smithsonian (api.data.gov), Europeana, DPLA, Flickr Commons,
  Sketchfab downloadable CC models, GeoNames.
- Excluded: non-commercial-only collections (e.g. BBC Sound Effects RemArc licence).
Routing stays relevance-ranked per requirement: a named-landmark coordinate asks Wikidata then Nominatim; a
reservoir-level chart asks USBR RISE / USGS before World Bank; a 1930s worker photo asks LoC/NARA/IA/Wikimedia.

## W435 (parallel lane B) - re-qualify the 19 INELIGIBLE media providers (backlog W361, never done)
Only 7 providers can be used today (wikimedia, commons-agency, openverse, unsplash, nasa, nasa-svs, usgs-3dep).
LoC, NARA, Internet Archive, Pixabay, Pexels, Smithsonian, DPLA, Europeana, NOAA, USGS, Freesound, NASA-3D,
Poly Haven, Klipy, Logo.dev, Brandfetch, YouTube, Trove are INELIGIBLE. Director diagnosis 2026-10-08:
`node build/tools/provider_probe.mjs --live --provider loc` -> CAPABILITY_UNAVAILABLE because
provider_probe.mjs liveRequestError -> providerHasReviewedFreeRoute fails: contract.costPolicy is
{billingClass:"unknown", incrementalCostUsd:null, evidenceRef:null} for loc, smithsonian, dpla, noaa-photo, usgs,
trove, pexels, pixabay, freesound, logo-dev, klipy (and docs audit lacks docsUrls/sourceHashes for several).
Fix per provider (never remove): costPolicy {billingClass:"free", incrementalCostUsd:0, currency:"USD",
evidenceRef:<official free-terms/API-docs URL>}, provider_docs_audit.json entry with docsUrls containing that
URL and the queryLimitEvidence URL, status "needs-live-probe"; queryLimitEvidence reviewed (documented or
not-documented with evidenceRef). Then DIRECTOR (network): node build/tools/refresh_provider_docs.mjs (hashes),
node build/tools/provider_probe.mjs --live, promote PASS routes to QUALIFIED, extend hardEligible in
build/tools/test_w360_committed_provider_eligibility.mjs. Keys for every keyed one already exist in .env.

## Keys present in .env (names only, values never read): relevant free keyed sources
Already used/registered: PEXELS, PIXABAY, UNSPLASH, NARA, DPLA, EUROPEANA, FREESOUND, KLIPY, LOGODEV, BRANDFETCH,
IA (Internet Archive), PROTOMAPS, WIKIMEDIA (OAuth), DATA_GOV (Smithsonian via api.data.gov), GEMINI pool.
Candidates to connect: DATA_GOV_API_KEY also unlocks other api.data.gov services (e.g. NREL energy data,
FDA, Census-adjacent) for numeric series; TWELVELABS_API_KEY (video understanding/search: check free tier, could
serve P05/P12 video relevance review); NVIDIA_API_KEY / Openrouter_API_KEY (free model tiers; OmniRoute rule:
free tier only, ask user before integrating). Missing keys worth getting (free): Flickr Commons, Sketchfab
(downloadable CC 3D), GeoNames (username).

## W437 - fair-use transformative excerpt fallback (user ruling 2026-10-08, DECISIONS.md "Fair-use excerpts")
credited_excerpt_policy.json allowedRightsBasis gains "fair-use-transformative-excerpt" (no legal review id);
discovery.automatedYouTubeAudiovisualDownload true for that basis only; caps unchanged (6/12/2%). Rights gates
(lib/rights_licenses.mjs, candidate checks, materializer) admit it ONLY when the P06 coverage for that requirement
has no open-licence candidate (fallback), and P07/P10 must attach CREDIT overlay, strip audio, enforce caps and
record commentaryPurpose/claimSupported. youtube provider route needs a safe live probe (currently CAPABILITY_UNAVAILABLE).
