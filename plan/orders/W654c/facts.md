## 1. Commits, changed engine paths, and hash

The rebind ledger row records `fromEngineCommit=7564c173ced5017c54764bd1d9c69172b1a80d5f` and target `engineCommit=15d16c112fa1c335bd223cf5878ee06409354288` (channel artifact `channels/titanic-works/build/runtime/pipeline/EP001/runs/run-v1-c24dca111a8d1e06f13065b07316e26e947feaac33a29ae542bd189858730ef7/engine_rebinds.jsonl`, keys `fromEngineCommit`, `engineCommit`; the same row has `changedPathCount=33`, `changedPathsSha256=sha256:4ffdb3622ff22525108e63a1db3e6e9edf284004c46f88db12a941d7571755a0`).

I ran this read-only reproduction command from the engine checkout:

```text
node .tmp/W654c/repro.mjs
```

The script runs `git diff --name-only -z <from>..<target>`, normalizes and deduplicates paths, applies `isEngineOwnedPath(path, root)`, and sorts them, matching `p_engine_rebind.mjs:366-367`. That produces these 33 engine-owned paths:

```text
build/config/llm_routing.json
build/config/local_vision_models.json
build/config/provider_rate_limits.json
build/config/rule_registry.json
build/qualification/gemini_actual_media_v1.json
build/qualification/gemini_actual_media_v1_live_20261019b/qualification.json
build/qualification/luna_image_watchthrough_v1.json
build/tools/affected_tests.mjs
build/tools/lib/gate_file_tiers.mjs
build/tools/lib/gemini_actual_media_observer.mjs
build/tools/lib/gemini_actual_media_qualification.mjs
build/tools/lib/p_inventory_recovery.mjs
build/tools/lib/p_route_identity.mjs
build/tools/lib/provider_clients.mjs
build/tools/lib/provider_frontier.mjs
build/tools/lib/siglip_scorer.mjs
build/tools/lib/storyboard_variety.mjs
build/tools/p07_allocate.mjs
build/tools/p07_base_allocation.mjs
build/tools/siglip_score.py
build/tools/test_canonical_test_reuse.mjs
build/tools/test_gemini_actual_media_observer.mjs
build/tools/test_gemini_actual_media_qualification.mjs
build/tools/test_p06_production_recovery.mjs
build/tools/test_page_renormalize.mjs
build/tools/test_pool_priority.mjs
build/tools/test_production_model_routes.mjs
build/tools/test_provider_frontier_admission_message.mjs
build/tools/test_provider_rate_limits.mjs
build/tools/test_route_implementation_identity.mjs
build/tools/test_siglip_scorer.mjs
build/tools/test_storyboard_variety.mjs
build/tools/test_w466_p11_p12_contracts.mjs
```

Applying the additional `codeChangedPaths` exclusions at `p_engine_rebind.mjs:417-418` removes `build/config/llm_routing.json` (explicit exclusion), `build/config/provider_rate_limits.json` (semantic input difference), and no `build/gate_manifest.json` (it is absent from this set), leaving 31 paths. The ledger hash is over the full 33 sorted paths, before those attribution-only exclusions: `p_engine_rebind.mjs:581-582` hashes `canonicalizeForHash(plan.changedPaths)`, and `stage_input_fingerprint.mjs:343` defines the canonical serialization. The reproduced canonical-array SHA-256 is `sha256:4ffdb3622ff22525108e63a1db3e6e9edf284004c46f88db12a941d7571755a0`, equal to the ledger value. A newline-joined sorted-string hash is different (`sha256:fcf06b411fb62af9da372acd70f66a1291dcd6c3ae30c0b805c28605822e155e`); the implemented method is the canonicalized array hash, not newline joining.

## 2. P01, P02, and P03 identities and matching paths

The rebind archived these identities and receipts under `channels/titanic-works/build/runtime/pipeline/EP001/runs/run-v1-c24dca111a8d1e06f13065b07316e26e947feaac33a29ae542bd189858730ef7/rebind_archive/1/files/build/runtime/pipeline/EP001/`. The corresponding `code_identity/P0x.json` and `receipts/P0x.json` files exist there (artifact paths); the ledger `archive` key points to `rebind_archive/1`. Identity unsafe reasons and path arrays are from each archived `code_identity/P0x.json` keys `unsafeReasons`, `reads`, `probes`, `lists`, and `trees`. Counts below are array lengths. Matching used the read/probe exact-path, listed-parent, and tree-prefix rules in `p_engine_rebind.mjs:105-124` over the 31 `codeChangedPaths` above.

- **P01** (`.../code_identity/P01.json`): `unsafe=false`, `unsafeReasons=[]`; reads 404, probes 0, lists 3, trees 0. `lists=["production/completed","production/jobs","production/reservations"]`; `trees=[]`. Matching changed paths, all by exact `read`: `build/tools/affected_tests.mjs`; `build/tools/lib/gemini_actual_media_observer.mjs`; `build/tools/lib/gemini_actual_media_qualification.mjs`; `build/tools/lib/p_inventory_recovery.mjs`; `build/tools/lib/p_route_identity.mjs`; `build/tools/lib/provider_clients.mjs`; `build/tools/lib/storyboard_variety.mjs`; `build/tools/p07_allocate.mjs`; `build/tools/p07_base_allocation.mjs`.
- **P02** (`.../code_identity/P02.json`): `unsafe=true`, reason `git-metadata-read`; reads 401, probes 0, lists 3, trees 0. `lists=["production/completed","production/jobs","production/reservations"]`; `trees=[]`. It matches the same nine paths listed for P01, each by exact `read`; its unsafe identity independently matches the unsafe-identity rule. The implementation treats `git-metadata-read` as commit-sensitive/unsafe (`p_engine_rebind.mjs:105-113`).
- **P03** (`.../code_identity/P03.json`): `unsafe=false`, `unsafeReasons=[]`; reads 399, probes 0, lists 3, trees 0. `lists=["production/completed","production/jobs","production/reservations"]`; `trees=[]`. Matching changed paths, all by exact `read`: `build/tools/affected_tests.mjs`; `build/tools/lib/gemini_actual_media_observer.mjs`; `build/tools/lib/gemini_actual_media_qualification.mjs`; `build/tools/lib/p_inventory_recovery.mjs`; `build/tools/lib/p_route_identity.mjs`; `build/tools/lib/provider_clients.mjs`; `build/tools/lib/storyboard_variety.mjs`; `build/tools/p07_allocate.mjs`; `build/tools/p07_base_allocation.mjs`.

Thus the earliest affected completed stage is P01: its recorded identity matches nine engine paths by exact read, and the stage scan stops at the first affected completed receipt (`p_engine_rebind.mjs:424-430`). P02 also has an unsafe identity, but it is later in that scan. No list-parent or tree-prefix match occurs for these three identities.

## 3. Missing identity behavior

The archived P01 receipt has its matching archived code identity (`.../rebind_archive/1/files/build/runtime/pipeline/EP001/receipts/P01.json` and `.../code_identity/P01.json`); this reproduction therefore did not find P01 identity missing. If an identity were missing, `safeIdentityRecord` returns `null` when the identity file cannot be read (`p_engine_rebind.mjs:239-240`), `validIdentityForReceipt` returns false for a null record (`p_engine_rebind.mjs:242-244`), and the completed-stage scan classifies an invalid identity as affected and sets that stage as `firstCompletedAffected` (`p_engine_rebind.mjs:424-430`).
