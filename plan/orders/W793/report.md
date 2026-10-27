# W793 implementation report

**Worktree:** `.worktrees/W793`  
**Base HEAD:** `6e560f7a67c325c5d98a07c3fc1d2611724da749`  
**Commit:** none

## Execution metadata

- Requested route: `gpt-6-luna`, effort `xhigh` (per W793 order); director: Opus; Codex was the execution host.
- Returned model/effort, protocol request/response identifiers, and exact token usage: unavailable in this worktree host context. No external model call was made by the implementation.
- The pinned HyperFrames CLI (`0.8.200`) was used to capture the three `add --json` recipes. W793 conformance tests use fixtures and an injected fake runner, with no network or CLI spawn.

## Implemented

- P07 now ranks eligible HyperFrames catalog items by the pinned `catalog --query --type --json` result. It records the envelope's actual `words` or `on-device` tier, bounded results, dropped/unindexed counts, and `report_gap`; it never runs suggested feedback commands. Identity-cached searches spawn nothing on a cache hit. Empty/sanitized queries skip with `no-searchable-words`; CLI failures use labelled word-overlap fallback.
- Catalog query text comes only from the unit's visual intent, cue, and asset class fields after removing digits, symbols, and quoted claims. Integrated treatments and channel `preferItems` retain precedence. Returned choices carry `rankSource`.
- P07 loads configured HyperFrames registry/search skill sections verbatim, bounded to two thousand characters, with file/heading hashes and citations. The aggregate hash participates in P07 request and reuse identity. If a temporary fixture root has no route config, the engine-owned route config is used; a missing configured skill file or heading still fails with `SKILL_SECTION_MISSING`.
- Catalog mounts now emit declared values in `data-variable-values`, including channel colour/font tokens, and keep declared content data-driven. Any remaining undeclared content substitutions are recorded with selector, before/after hashes, and reason. A legacy cached item with no registry manifest or variable declarations keeps its prior episode-cache path; CLI installs follow the captured `add` paste path.
- P11 invokes pinned `snapshot --review --composition … --json` after the chapter check for catalog chapters, records the envelope and relative sheet paths, and records sanitized failures without failing the render.
- P12 supplier package input includes catalog snapshot evidence and verified sheet paths when present.
- Replaced retired labels in the storyboard revision example with current official skill names. Added fixture-only conformance tests and captured `add --json` recipes.

### Parity fixtures

| Kind | Captured item |
|---|---|
| Block | `ai-answer-rank` |
| Component | `agent-cursor` |
| Component with chart/data variables | `animated-bar-chart` |

The captures contain no machine-local absolute paths. SHA-256 evidence:

| Artifact | SHA-256 |
|---|---|
| `build/tools/test_w793_catalog_selection.mjs` | `4e03c4e17f027b87035f4e476d523b1a6f951625ab746676dda4e06140f42b06` |
| `build/tools/fixtures/w793/add-block-ai-answer-rank.json` | `6c6ccb5b4194ebcc818dbb91ba47c31c1cda1530879b18f9123ba5b9afafb89f` |
| `build/tools/fixtures/w793/add-component-agent-cursor.json` | `46225539fb5f60970701f992c205ebb9e8ff17ccf05bfe6c76b53d232f3dc0b0` |
| `build/tools/fixtures/w793/add-component-animated-bar-chart.json` | `b28391d1ab04744a3036717f0e949919aa3a0ed94d33fa8ddb9a27233dbf26fb` |

## Verification

All requested focused checks pass:

- `node build/tools/test_w793_catalog_selection.mjs`
- `node build/tools/test_hyperframes_catalog.mjs`
- `node build/tools/test_p07_base_allocation.mjs`
- `node build/tools/test_p08_gap_resolution.mjs`
- `node build/tools/test_p11_render_route.mjs`
- `node build/tools/test_architecture_regressions.mjs`
- `node build/tools/test_upstream_conformance.mjs` — 93 integration files, 78/78 uncited baseline

The P07 fixture regressions also pass in `test_w473_unit_reuse.mjs` and `test_w583_p07_p08_unit_errors.mjs`; legacy catalog behavior checks pass in `test_w751b_catalog_treatments.mjs` and `test_w751c_registry_native_emission.mjs`.

`npm.cmd run test:affected -- --base HEAD` completed with **281 passed, 5 failed** (286 selected). `test_p11_render_route.mjs` timed out in the pool and passed its isolated rerun. Remaining failures:

| Test | Result / cause |
|---|---|
| `test_qualification_identity.mjs` | Current committed treatment qualification identity is stale against its qualification inputs. Requalification is outside this order. |
| `test_treatment_ranking.mjs` | Four assertions rely on currently qualified map/numeric treatment rows; current qualification state does not provide the expected rows. W792 facts record zero current PASS catalog qualifications. |
| `test_w358_p00_p03_real.mjs` | `CAPABILITY_UNAVAILABLE`: no qualified profile treatment for a primary visual (`NOT_QUALIFIED: 62`); pending requalification. |
| `test_rule_registry.mjs` | Existing `preship-pool-cpu-bounded-budget` assertion locator expects `Math.min(budget.general, queue.length)` in `test_pool_worker_budget.mjs`, but that locator is absent. Shared rule/tier files were not edited in this order. |
| `test_w769_remotion_catalog.mjs` | Child `spawnSync` timed out (`ETIMEDOUT`) with no test output. |

## P12 handoff limit

The P12 supplier package now contains `reviewerEvidence` with the snapshot sheet paths, but the actual chapter-media reviewer is dispatched earlier through `build/tools/lib/p_delivery_adapters.mjs`, which is outside W793's allowed file list. This order therefore does **not** establish that the actual P12 chapter reviewer consumed these paths. A follow-up order must wire that adapter and test the reviewer receipt before the full P12 reviewer handoff can be claimed.

## Shared-file rows for the integrating order

These files were explicitly reserved for shared integration; no rows were added here.

### `build/config/rule_registry.json`

Add config-governance coverage for `build/config/catalog_search_policy.json` at `HARDCODED`, plus these behavior rules (the existing `upstream-conformance` rule remains applicable):

| Suggested ID | Statement | Gate / test evidence |
|---|---|---|
| `catalog-intent-search-evidence` | Catalog selection uses the pinned official query envelope and records its answered tier; search-miss instructions remain evidence and are never executed. | `catalog_intent_search.mjs:searchCatalog`; `test_w793_catalog_selection.mjs` assertion `report_gap is evidence only and is never run`. |
| `catalog-declared-variable-mounts` | Declared catalog variables are passed as `data-variable-values` using the upstream CLI mount recipe; content substitution is limited to undeclared content and is hash-evidenced. | `generic_catalog_emission.mjs:buildCatalogVariableValues`; W793 test assertion `block variable JSON matches the captured add --vars recipe`. |
| `p07-official-skill-reuse-identity` | P07 includes configured official skill sections verbatim, with bounded section hashes in reuse identity. | `official_skill_sections.mjs:skillSections`; W793 test assertion `a changed official skill section invalidates P07 reuse`. |

Do not register a rule claiming that the actual P12 media reviewer consumes snapshot sheets until the out-of-scope adapter handoff is implemented and verified.

### `build/config/affected_tests.json`

Add or extend these path mappings:

| Changed path | Tests to map |
|---|---|
| `build/config/catalog_search_policy.json` | `test_w793_catalog_selection.mjs`, `test_hyperframes_catalog.mjs`, `test_p07_base_allocation.mjs` |
| `build/tools/lib/catalog_intent_search.mjs` | `test_w793_catalog_selection.mjs`, `test_hyperframes_catalog.mjs`, `test_p07_base_allocation.mjs`, `test_p08_gap_resolution.mjs` |
| `build/tools/lib/official_skill_sections.mjs` | `test_w793_catalog_selection.mjs`, `test_p07_base_allocation.mjs`, `test_w473_unit_reuse.mjs`, `test_w583_p07_p08_unit_errors.mjs` |
| `build/config/skill_routing.json` | `test_w793_catalog_selection.mjs`, `test_p07_base_allocation.mjs`, `test_w473_unit_reuse.mjs`, `test_w583_p07_p08_unit_errors.mjs` |
| `build/tools/lib/hyperframes_catalog.mjs` | extend existing mapping with `test_w793_catalog_selection.mjs`, `test_w751b_catalog_treatments.mjs` |
| `build/tools/lib/generic_catalog_emission.mjs` | extend existing mapping with `test_w793_catalog_selection.mjs`, `test_w751c_registry_native_emission.mjs` |
| `build/tools/p07_allocate.mjs` | extend existing mapping with `test_w793_catalog_selection.mjs`, `test_w473_unit_reuse.mjs`, `test_w583_p07_p08_unit_errors.mjs` |
| `build/tools/p07_base_allocation.mjs` | `test_w793_catalog_selection.mjs`, `test_p07_base_allocation.mjs`, `test_p08_gap_resolution.mjs`, `test_w751b_catalog_treatments.mjs` |
| `build/tools/p11_render_chapters.mjs` | extend existing mapping with `test_w793_catalog_selection.mjs` |
| `build/tools/lib/p12_delivery_supplier.mjs` | `test_w793_catalog_selection.mjs`, `test_p12_supplier_contract.mjs` |
| `build/tools/test_w793_catalog_selection.mjs` and `build/tools/fixtures/w793/**` | `test_w793_catalog_selection.mjs` |

### `build/tools/lib/gate_file_tiers.mjs`

Add `HARDCODED` rows for `build/config/catalog_search_policy.json`, `build/tools/lib/catalog_intent_search.mjs`, `build/tools/lib/official_skill_sections.mjs`, `build/tools/lib/p12_delivery_supplier.mjs`, `build/tools/test_w793_catalog_selection.mjs`, and the three `build/tools/fixtures/w793/add-*.json` captures. Existing `skill_routing.json`, `hyperframes_catalog.mjs`, `generic_catalog_emission.mjs`, and their established tests are already `HARDCODED`; `p07_allocate.mjs`, `p07_base_allocation.mjs`, and `p11_render_chapters.mjs` are already `AUTO`.

## Changed paths and diff

Tracked diff: **14 files changed, 335 insertions(+), 77 deletions(-)**. Seven new implementation/config/test/fixture files are untracked additions, plus this report; `git diff --stat` does not include untracked files. All changed paths are within W793's listed file scope or the required report path. No shared registration file was changed.

Next permitted action: integrate the shared-file rows and issue a separate scoped order for the actual P12 reviewer adapter handoff. Requalification remains separately authorized work.
