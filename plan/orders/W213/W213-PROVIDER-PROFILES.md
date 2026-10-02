# Work order W213-PROVIDER-PROFILES: route each query only to providers that can hold that content, in each provider's documented query format

Worker: gpt-6-luna. Work ONLY in `.worktrees/W213` (fresh at HEAD). ORDER = W213. Network is allowed: read each provider's CURRENT official API documentation, and make a few read-only probe calls per provider. Never write the live channel. No commits.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W212, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## User request (2026-10-01, verbatim)
"as you query to each key are you also doing queries in the format for each provider as is recommended for by their platform? Check their latest docs and make sure you are also you should not be sending every query to every key you should know which keys to search what like pixabay will obvioulsy not have historical footage it is just generic b roll but wikimedia might so you would skip searching pixabay for that particular query and so on for the rest of the system that is more efficient"

## Current state
`build/tools/lib/sourcing_query_planner.mjs` `providerFitsContentClass` filters only brand, 3D and NASA providers; every other provider returns `true`. As a result, Pixabay, Pexels, Unsplash and Openverse receive 1930s archival queries, and NARA, Internet Archive and Europeana receive generic modern b-roll queries. Every provider gets the same compact keyword string, whatever its query syntax or filters. W209 (now in main) fixed five archive adapters; W210 (running in parallel) adds review-gated tiers that read tier membership from config/planner roles.

## Tasks
1. **Provider capability profiles in config.** Add `build/config/provider_capabilities.json` (generic, channel-independent). Register it in the gate tier, `configCoverage` and a rule, as `render_backends.json` was in W207. One profile per registered media provider:
   - content strengths: historical/archival period coverage (era ranges), modern generic b-roll, named places/landmarks, people/events, scientific/space, maps/documents, 3D/HDRI, brands;
   - media types it holds (video, image, audio, model3d);
   - typical licence classes;
   - its query syntax and filters taken from its current official docs. Cite the doc URL and the date read. Examples to verify, not assume:
     - Wikimedia Commons CirrusSearch: `filetype:`, `incategory:`, namespace 6;
     - Internet Archive advancedsearch: `mediatype:movies`, `date:[A TO B]`, field queries;
     - NARA Catalog API v2: `q`, `typeOfMaterials`, date filters;
     - Europeana Search API: `query`, `qf=TYPE:VIDEO`, `reusability=open`, year facets;
     - DPLA: `sourceResource.date.begin/end`, `sourceResource.type`;
     - Smithsonian Open Access: `online_media_type`, `unit_code`;
     - Library of Congress (if registered);
     - Openverse: `q`, `license_type`, `category`;
     - Pexels and Pixabay: short keyword, the Pixabay video endpoint, `category`;
     - Unsplash.
2. **Content-class routing.** Replace the permissive default in `providerFitsContentClass` with profile matching against the slot's content class, which the planner derives from the plan:
   - a historical/period subject with an era (e.g. 1930s construction) goes to archives only;
   - modern generic b-roll (water, desert, turbines today) goes to stock first, with archives allowed only when the subject is named or historical;
   - named landmark, present day: stock plus Commons/Openverse.
   - Every skip is recorded with its reason in the job plan, so the routing decision is auditable. Never route to zero providers: fall back to the broadest fitting class.
3. **Provider-native query building.** Add a per-provider formatter that turns the planner's compact query into that provider's documented format, using era, media type and licence filters as native filters where supported, instead of words in the free text. Keep rights filtering strict.
4. **Tiers.** Expose the profiles as the per-class provider order that W210's review-gated tiers consume: tier 1 is the best-fit providers for the class. Coordinate through config only; do not edit W210's scheduler code.
5. **Tests.**
   - Routing table tests: a 1930s archival slot never reaches Pixabay, Pexels or Unsplash; a modern generic slot never reaches NARA.
   - A formatter test per provider against its documented parameters.
   - A recorded-response fixture per provider where a probe succeeds.
   - Report the expected job-count reduction on the live Video 1 plan, using `../channels/titanic-works/build/media_plan.json` read-only.

## Rules
- No hardcoded episode ids or channel-specific terms in code; niche vocabulary goes in config.
- Never loosen rights or quality floors.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, `node build/tools/test_rule_registry.mjs`, and `node build/tools/affected_tests.mjs --base HEAD`.
- Report a table: provider | strengths | native query format (doc URL) | routed classes.
- End with exactly `W213-READY-TO-SHIP: yes` or `W213-READY-TO-SHIP: no`.
