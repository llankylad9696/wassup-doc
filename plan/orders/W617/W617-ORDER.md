# W617 P04 archive-first demand: per-provider expected accepts, archives before stock for named and historical beats

Kind: implementation

START FROM: HEAD (after DECISIONS row "Archive-first sourcing", 689a9ef). Read that DECISIONS row and handoff UPDATE 350.
HISTORY: (read, do not redo) EP001 2026-10-16 P04 pool: 3662 candidates = 2785 pexels, 543 youtube, 334 commons-agency; P05 rejected
94%. demand.json marked ~3800 wikimedia/smithsonian/commons-agency/dpla query variants "not-needed requirement-met" because
lib/p04_demand.mjs needForRequirement uses ONE pooled accept rate per media class (acceptRateForClass ignores providerId) and
demandSnapshot counts raw reviewable candidates (have >= need). provider_capabilities.json gives pexels named-landmark tier 1, ahead
of every archive (tier 2), so stock is queried first for named places.
Do:
1. build/config/provider_capabilities.json: stock-api providers (pexels, pixabay, unsplash) named-landmark tierOrder 3 (after the
   archives at 1-2, before youtube 4). Do not change other classes.
2. lib/p04_demand.mjs: accept rate per (providerId, contentClass) from the channel P05 ledger (same verdict de-duplication), falling
   back to the class rate, then config.defaultAcceptRate; the floor config.minimumHistoricalAcceptRate stays. demandSnapshot computes
   expectedAccepts = sum over distinct reviewable candidates of rate(provider, class); a requirement is met only when
   expectedAccepts >= slots * config.expectedAcceptsPerSlot (new, 1.5) AND the required-kind rule still holds. Keep `have` and add
   `expectedAccepts` to each snapshot row (schema + artifact).
3. build/config/p04_demand.json: expectedAcceptsPerSlot 1.5; the loader validates it (finite, >= 1). Update the rule text.
4. Tests (test_p04_demand*): 20 pexels candidates at a 0.04 measured rate do NOT meet a 1-slot requirement while 3 wikimedia at 0.5
   do; tier order puts archives before stock for named-landmark; a legacy ledger without providerId falls back to the class rate.
5. rule_registry row p04-archive-first-expected-accepts (enforcement: the tests above).
Ownership: build/config/provider_capabilities.json (tierOrder only), lib/p04_demand.mjs, build/config/p04_demand.json, the P04
demand schema it writes (P04DemandSetV1, add expectedAccepts), their tests, rule_registry (one row), gate_file_tiers if a new test.
No live channel, no ship.
Acceptance: node --check on changed files; changed tests alone; test_rule_registry; test_architecture_regressions;
`npm run test:affected -- --base HEAD` summary in report.md.
