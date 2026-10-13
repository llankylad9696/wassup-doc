# W536 Provider-native querying and traversal: use every provider the way its own docs say, so no candidate is missed

Kind: complex

START FROM: current HEAD (includes 60154db W535 per-provider query profiles, NARA filter fix). Read first:
plan/ONE_SHOT_BUILD/DECISIONS.md row "Per-provider query profiles (W535)" (user, verbatim: "I never want us to miss out on
potential candidates and media because we didn't query properly"), build/tools/lib/provider_query_profiles.mjs,
build/config/provider_query_profiles.json, plan/orders/W535/probe_*.json (live evidence), and 60154db's NARA fix (filters
were written into q as field clauses and matched nothing; they are URL parameters per NARA's docs).

Official docs are saved as text in plan/orders/W536/docs/<provider>.<n>.txt (URLs in docs/urls.tsv). No network in the lane.
DPLA's site refused the fetch; use what you know of the DPLA v2 API (sourceResource.* fields, page/page_size limits).

Providers: commons-agency, wikimedia, nara, internet-archive, europeana, dpla, smithsonian, nasa, nasa-svs, openverse, pexels,
pixabay, unsplash, youtube, loc (loc search/metadata is behind a Cloudflare challenge from this IP; tile.loc.gov media is
reachable - note what DPLA or Commons can find for LOC items).

Do, per provider:
1. Audit: from its docs, list the documented search capabilities that matter for finding media: fielded search (title,
   subject, place/spatial, creator), phrase/boolean syntax, category/collection/subject/record-group traversal, filters
   (media type, rights, date), sort, page size and maximum pagination depth, and rate limits. Compare with our adapter
   (build/tools/lib/provider_clients.mjs, build/tools/lib/providers/archival_sources.mjs) and formatProviderNativeQuery
   (build/tools/lib/sourcing_query_planner.mjs). Record every place where we send something the docs do not support or
   leave a documented capability unused (the NARA defect is the model case).
2. Fix adapter defects (wrong parameter names, filters in the wrong place, wrong response paths, page depth cut short)
   with a fixture test each.
3. Add provider-native shapes to the W535 profile vocabulary (PROFILE_SHAPES in lib/provider_query_profiles.mjs) and
   implement them in that provider's adapter only, for example: Commons/Wikimedia category traversal (Category:<place>
   members and subcategories to a bounded depth); Internet Archive collection: and subject: fields; NARA
   recordGroupNumber / title / subject parameters; Europeana fielded who:/what:/where: queries; DPLA
   sourceResource.subject.name / sourceResource.spatial; Smithsonian fielded q; one-keyword and two-keyword variants
   where a provider's ranking favours short queries. A shape must be selectable per provider through
   build/config/provider_query_profiles.json "shapes"; do not change which shapes any profile selects (the director
   chooses from live probes). Keep admission intact: a variant names exactly the anchors its query carries.
4. Write plan/orders/W536/PROBE_MATRIX.md: per provider, the exact shapes and example wire requests the director should
   live-probe with real EP001 beats, and the documented page depth worth traversing.
Ownership: the two adapter modules, sourcing_query_planner.mjs, lib/provider_query_profiles.mjs, lib/query_builders/shared.mjs,
plan/tools/provider_query_probe.mjs (add the new shapes to its shape list), their tests/fixtures, and PROBE_MATRIX.md.
Do NOT edit build/config/provider_query_profiles.json or provider_contracts.json. No live network calls. Do NOT run a ship.
Acceptance (run all that the sandbox allows, report each): node --check on every changed file; your new tests;
test_w535_provider_query_profiles.mjs; test_archival_sources.mjs; test_sourcing_query_planner.mjs; test_provider_contracts.mjs;
test_w495_p04_sourcing.mjs; test_w512_fallback_ladder.mjs; test_query_builder_limits.mjs; test_architecture_regressions.mjs.
Report header lists exact files changed, then the per-provider audit table. Commit naming W536 if git works in the sandbox.
