# Work order W268-PROVIDER-QUERY-INTELLIGENCE: build each provider its own query, the way its 2026 docs recommend

Kind: implementation

Worker: gpt-6-astra. Work ONLY in `.worktrees/W268` (fresh at HEAD). ORDER = W268. Network allowed.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W258, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Programme
This is part of the full-system readiness pass: read `plan/READINESS_20261002.md` (plan of record, including the Astra review) first. The user's authorisation (2026-10-02, verbatim): "Find everything that needs to be adresssed you can do live calls to make sure all is fixed and working exactly as intended I give you the budget to do so not synthetic tests real tests." Live calls to configured providers/models are allowed (network on); stay inside free tiers and existing credits, never top up or start paid spend, and never print or persist secret values. Live evidence must be recorded in your report (request counts, outcomes, timings), not only fixture tests.

## Common rules
- Work ONLY in your worktree. Never write `../channels/*` (copy what you need to a temp dir under `.tmp/`), `.worktrees/ENG-rel`, or another lane worktree. No commits.
- Never remove or disable a provider or capability; never weaken quality floors, rights checks, proofs or gates; HARDCODED gate files may be edited in the worktree (list them).
- Fix classes, not instances: every finding gets a structural fix plus a test that would have caught it.
- Report: findings table (finding, evidence, fix, test, live proof), remaining risks, and exactly one final line `W268-READY-TO-SHIP: yes` or `<ORDER>-READY-TO-SHIP: no`.
- Acceptance always includes `node --check` on changed files, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, plus focused tests.

## User (2026-10-02, verbatim)
"when we search each provider we also need to be intelligent, long specific strings to each provider that are super specific will hardly ever yield results. We have to be very intelligent and intentional. Each key should get optimized for itself query not one query across all keys they expect different searches and hold different assets ... I am sure each provider recommends how to call or search on it and that is what we should do also being aware on each providers strengths and weaknesses and specific use cases as is recommended by their 2026 docs. We need to detrmine how to do this for best results always. Queries need to be built alot more intelligently and intentionally."
Also: "It needs to be context aware always so "workers" doesn't show people in the office when it means construction workers".

## Evidence
- W249 (`plan/orders/W249/W249-S12-YIELD-ANALYSIS.md`): 14,112 S12 jobs for about 2,363 unique requests; zero-hit rates by provider and pass.
- W253A (merged): DPLA and NASA long narrative queries overconstrained and returned nothing; subject-anchor terms fixed part of it.
- W257 (running, separate worktree, do not touch) audits adapters against docs. This order owns QUERY STRATEGY, not adapter transport.
- Planner: `build/tools/lib/sourcing_query_planner.mjs`, `source_query_contract.mjs`; profiles: `build/config/provider_capabilities.json`.

## Tasks
1. For every media provider (Wikimedia Commons, Commons Agency, Europeana, Smithsonian, Internet Archive, NARA, DPLA, NASA Images, NASA SVS, NASA 3D, Poly Haven, Openverse, Freesound, Pexels, Pixabay, Unsplash, Logo.dev, Brandfetch, Klipy, YouTube excerpt lane), read its current official search docs and record a strategy card in `build/config/provider_query_strategies.json` (schema-validated, versioned):
   - query syntax (keywords vs phrase vs boolean vs fielded, e.g. CirrusSearch keywords, Europeana `who:`/`what:`/`when:`/`where:` fields, DPLA `sourceResource.*`, Smithsonian `q` + `online_media_type`, IA `mediatype:` + collection, NARA fields);
   - best query length and term count;
   - filters and facets (media type, date ranges, licence, orientation, minimum resolution), sort and relevance options, paging;
   - the kinds of content where it is strong or weak (eras, subjects, media types);
   - the documented recommendations, each with a docs URL.
2. Requirement-to-query builder: from a context-resolved requirement, build provider-specific queries. That requirement carries:
   - the subject sense;
   - entities;
   - era, place and visual intent;
   - exclusions and the supported claim.

   Each builder:
   - sends short anchor terms where the index is keyword-based, and uses fielded filters for era, place and media type instead of stuffing them into text;
   - expands synonyms and period terms appropriate to the provider (e.g. "high scalers" vs "construction workers 1930s");
   - applies negative terms or filters where supported;
   - runs a provider-specific query ladder (most precise first, then broader within the same context; never drifting off-sense).

   Deterministic: same requirement + strategy version gives the same queries; versioned in the request identity.
3. Context safety: candidates are scored against the requirement (sense, era, place, exclusions), not the query string; ambiguous-term fixtures (workers, plant, crane, cell, current, bank, shot, model, chip, power, dam/damn) must not admit off-sense results.
4. Live A/B on real Video 1 requirements (read-only copy of `../channels/titanic-works` media plan/beats/script): for 15-20 requirements across eras/media types, compare current queries vs new strategies per provider: hits, relevant hits (requirement-judged), rights-usable hits, requests used. Record in the report.
5. Tests: strategy file schema; per-provider builder fixtures; determinism; ambiguity fixtures; no long-sentence queries to keyword indexes.

## Rules
Never remove a provider. Acceptance adds `node build/tools/test_sourcing_query_planner.mjs`, `node build/tools/test_provider_profiles.mjs`, `node --test engine/tests/pool_harvest.test.mjs`.

## Resume note (2026-10-02 19:35)
The previous run of this order failed on infrastructure (elevated Windows sandbox account lockout, error 1909, and/or Agent.Space 429). Lanes now run the unelevated sandbox. Any changes already in this worktree are yours: review them, finish every task, run the acceptance checks, and write the full report.


## Astra takeover (2026-10-02 19:50)
This order is complex work and now runs on gpt-6-astra (user hard rule: complex work goes to Astra, not Luna). Any changes already in this worktree were made by a Luna worker and are UNREVIEWED drafts: review them critically, keep only what is correct and complete, redo what is not, then finish every task and write the full report.

## Reasoning effort (user, 2026-10-02)
Astra and every model call use medium or high effort only. Do not add or keep xhigh, max or ultra anywhere (lanes, production engine calls, decision records). Earlier drafts recommending max/xhigh are superseded.
