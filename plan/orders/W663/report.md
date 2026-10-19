# W663 implementation report

## Steps

1. Updated the four requested subject-class tier orders in `provider_capabilities.json`; added the specified `people-events` and `maps-documents` strengths. Preserved two-space JSON indentation, LF line endings, and the trailing newline.
2. Expanded named-landmark provider fit to all profiles that declare that strength and exported `providerTierRankForClass`.
3. Excluded candidates with tier rank four or higher from expected accepts for the four subject classes, sorted discovery stages by tier before mix priority, and sorted query pages breadth-first within a tier. Preserved the W617 provider-yield and archive-before-stock assertions; updated the query-order expectation and the mix-order expectation affected by tier-first ordering.
4. Added `test_p04_sourcing_order.mjs` and registered it in the AUTO gate tier. `test_p04_demand.mjs` is not listed in `build/config/affected_tests.json`, so that file required no change.
5. Added the `sourcing-order-archives-first` rule registry entry, enforced by the planner tier-rank function and the new regression test.

## Acceptance

- `node --check build/tools/lib/sourcing_query_planner.mjs` — PASS
- `node --check build/tools/lib/p04_demand.mjs` — PASS
- `node --check build/tools/test_p04_sourcing_order.mjs` — PASS
- `node --check build/tools/test_p04_demand.mjs` — PASS
- `node -e "JSON.parse(require('fs').readFileSync('build/config/provider_capabilities.json','utf8'));JSON.parse(require('fs').readFileSync('build/config/rule_registry.json','utf8'))"` — PASS
- `node build/tools/test_p04_sourcing_order.mjs` — PASS (5 tests)
- `node build/tools/test_p04_demand.mjs` — PASS (15 tests)
- `node build/tools/test_p04_protected_kinds.mjs` — PASS
- `node build/tools/test_p04_frontier.mjs` — PASS
- `node build/tools/test_w529_p04_speed.mjs` — PASS
- `node build/tools/test_rule_registry.mjs` — PASS (305 rules)
- `node build/tools/test_architecture_regressions.mjs` — PASS
- `git diff --check` — PASS

The changed paths are limited to the W663 file list. No commit was created.
