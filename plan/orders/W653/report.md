# W653 report

## Implementation

1. `contractFamily` now routes DPLA and Trove through the archival query builder; Wikidata remains data and USGS 3DEP remains map.
2. `buildQueryVariant` converts structured context on non-text variants to exact-query context, preserving the query and clearing structured lists.
3. Added provider-family and query-variant coverage in `test_p04_protected_kinds.mjs`. Updated the single W495 source regex to pin the new exact-query assignment.

The map case directly asserts the returned exact-query mode and query. For the archival case, this engine worktree has no adopted provider qualification projection, and `buildQueryVariant` independently requires that evidence before returning any structured variant. The test asserts archival passes the text-kind guard and reaches that qualification gate; it does not fabricate or bypass qualification evidence.

## Acceptance

| Command | Exit | Last line |
| --- | ---: | --- |
| `node --check build/tools/lib/query_builders/shared.mjs` | 0 | *(no output)* |
| `node --check build/tools/lib/provider_contracts.mjs` | 0 | *(no output)* |
| `node --check build/tools/test_p04_protected_kinds.mjs` | 0 | *(no output)* |
| `node --check build/tools/test_w495_p04_sourcing.mjs` | 0 | *(no output)* |
| `node build/tools/test_p04_protected_kinds.mjs` | 0 | `test_p04_protected_kinds: PASS` |
| `node build/tools/test_provider_protected_context.mjs` | 0 | `ℹ duration_ms 26.5455` |
| `node build/tools/test_w495_p04_sourcing.mjs` | 0 | `ℹ duration_ms 331.7938` |
| `node build/tools/test_provider_contracts.mjs` | 0 | `PROVIDER CONTRACT TEST PASS: 30 media contracts, 27 executable search adapters, 8 coverage regressions, 19 scoped-preflight regressions, 6 media-suite classification checks, 15 underused-route cases, and 8 transport/deadline/census-mode regressions verified.` |
| `node build/tools/test_query_builder_limits.mjs` | 0 | `QUERY BUILDER LIMITS PASS: protected context, exclusions, contract and cursor identity, limits, canonical keys, and bounded widening verified` |

W495 regex update: the old guard-condition source match now matches `context = {mode: "exact-query"`.
