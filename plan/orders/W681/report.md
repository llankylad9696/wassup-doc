# W681 report

## Steps

1. **Done.** Short profile shapes now source prefixes only from an entity or place anchor. Plan literal/location phrases cannot seed `1word` or `2words` profile variants.
2. **Done.** Plan and profile variants prepend the ranked place, then entity, when a requirement has named anchors and the query names none. The selected anchor is retained in protected context; a variant is dropped when the anchored query exceeds the effective query limit. Requirements without place/entity anchors preserve exact plan queries.
3. **Done.** Added the two optional QueryLedgerV2 fields `query` and `queryKind`. Frontier ledger entries and replay projections record the resolved provider-native query when present and the query variant kind. Page and candidate identity keys are unchanged.
4. **Done.** Added `test_w681_query_anchors.mjs` for ranked anchoring, entity/place-only short profile shapes, exact unanchored plan queries, and query-ledger fields on fresh and replayed pages. Added the enforced registry row and tiered the test. Updated only the affected short-source assertions in `test_p04_variant_admission.mjs`.

## Acceptance

- `node --check build/tools/lib/query_builders/shared.mjs` — **PASS** (exit 0)
- `node --check build/tools/lib/provider_frontier.mjs` — **PASS** (exit 0)
- `node --check build/tools/test_w681_query_anchors.mjs` — **PASS** (exit 0)
- `node --check build/tools/test_p04_variant_admission.mjs` — **PASS** (exit 0)
- `node build/tools/test_w681_query_anchors.mjs` — **PASS**
- `node build/tools/test_p04_variant_admission.mjs` — **PASS**
- `node build/tools/test_p04_frontier.mjs` — **PASS**
- `node build/tools/test_p04_discovery_routing.mjs` — **PASS**
- `node build/tools/test_rule_registry.mjs` — **PASS** (314 rules, all config files tiered)
- `node build/tools/test_architecture_regressions.mjs` — **PASS**
- `git diff --check` — **PASS** (clean)
