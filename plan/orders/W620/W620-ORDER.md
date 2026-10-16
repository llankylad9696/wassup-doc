# W620 Coverage: abstract beats filled by data/map treatments, hero scene reuse, requirement-fair P05 budget

Kind: complex

START FROM: HEAD after W617 (8774c6a) and W619 (c451569). Read DECISIONS rows "Archive-first sourcing" and "W619 as built".
HISTORY: (read, do not redo) EP001 2026-10-16: P05 stopped on its wall budget after 494 pairs covering only 161 of 466 requirements
(demand.json summary met 10, unmet 456, reason budget); P06 then blocked COVERAGE_BLOCK and the existing W515 loop
(lib/p_coverage_reopen.mjs, cause P06_COVERAGE -> P03 re-plan of the fresh replanRequests only, bounded by
maxReplanAttemptsPerShot) reopened P03. That loop already IS the judged-only widen loop: do NOT build a second one. W619 gives every
requirement claimLevel (lib/p03_visual_plan.mjs claimLevelOf; 34 of EP001's 463 are abstract = data/map roles). The retention contract
(lib/adaptive_contract.mjs) caps exactAssetReuseMax at 2; P05 verdicts carry bestScenes for long videos.
Do:
1. Abstract beats: P06 inventory gate (and P08 gap resolution) count an abstract requirement as covered when a qualified data, chart or
   map catalog treatment fits it (its candidateTreatmentIds / fit catalog), so it never raises a footage replan request; literal and
   representative beats are unchanged. Generated media rules (fallback_ladder generatedEligibility) are NOT relaxed.
2. Requirement-fair P05 budget: within the P05 wall budget every requirement gets its first wave judged before any requirement gets
   a second wave (lib/p05_demand.mjs selectP05Wave ordering); abstract requirements with a catalog fit are judged last. Record per
   requirement judged/unjudged in demand.json so P06 replan requests distinguish "judged, nothing fits" from "never judged".
3. Hero scene reuse: a verified accepted long video counts distinct bestScenes (non-overlapping time ranges) as distinct shots for
   allocation; the same range is reused at most exactAssetReuseMax times with callbackMinSpacingSec spacing; a still serves several
   beats only through distinct crops/motion recorded in the allocation.
4. Fixture tests for 1-3; rule_registry rows p06-abstract-catalog-coverage, p05-requirement-fair-budget, hero-scene-reuse.
Ownership: p06_inventory_gate.mjs + lib/p_gap_recovery.mjs (coverage predicate only), p08_gap_resolution.mjs (abstract predicate only),
lib/p05_demand.mjs (wave ordering + judged flag), P05 demand schema field, p07_allocate.mjs / its allocation lib (scene identity), their
tests, rule_registry (three rows), gate_file_tiers for new tests. Do not touch lib/p04_demand.mjs, provider adapters, p03 files or
lib/p05_claude_judge.mjs. No live channel, no ship.
Acceptance: node --check; changed tests alone; test_p05_demand; test_p06*; test_p07*; test_p08*; test_rule_registry;
test_architecture_regressions; `npm run test:affected -- --base HEAD` summary in report.md.
