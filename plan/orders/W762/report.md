# W762 report — P05 embedding cascade

## Work order and execution

- Requested model/effort: `gpt-6-luna` / `xhigh`.
- Returned model/effort: unavailable in this host session's metadata.
- Protocol: direct workspace execution through Codex tools; no lane transport identifiers available.
- Authority: user-provided W762 order at HEAD `13a76b91d502ae300bc2902d78d8dbcccb10670f`.
- Request/response identifiers and exact token usage: unavailable.
- Completion: implementation and requested regression coverage are in place. The bake-off gate did not pass, so the three runtime switches remain OFF and no model was pinned.
- Next permitted action: director review; enabling a cascade requires a passing bake-off under a new bounded tuning/model order.

## EP001 bake-off

Command: `node build/tools/p05_embed_bakeoff.mjs --channel ../channels/titanic-works --episode EP001`

The channel artifacts were read only. Runtime model cache files were written under this W762 worktree. The benchmark joined `2,377` judged pairs to verified preview sheets from run `run-v1-090ef25f989dbb5dcbe94c8b2386a40a13cacf87b8b879fc30d506db89c2fccd`. This included `156` IDEAL/SUBSTITUTE pairs across `102` positive beats and `1,037` unique previews. Of `3,101` observation/review pairs, `724` had no sheet that could be bound to its stored judgement; none were assigned inferred labels.

Times are embedding wall-clock per thousand unique previews after model load. The table reports global positive-pair recall, mean and minimum per-beat recall, and the number of positive beats at or above ninety-five percent. DML and CPU were both measured where the runtime loaded.

| Model and pinned revision | Device | Seconds / 1,000 previews | k=2 global / mean / min; beats >=95% | k=3 | k=4 | k=5 | k=6 | k=7 | k=8 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `Xenova/clip-vit-base-patch32` @ `d15189d7028b43f1d3e65039190477f6af591c2a` | DML | 121.4 | 42.9% / 40.1% / 0.0%; 32/102 | 61.5% / 57.4% / 0.0%; 54/102 | 72.4% / 68.5% / 0.0%; 65/102 | 79.5% / 75.7% / 0.0%; 72/102 | 84.6% / 80.3% / 0.0%; 79/102 | 88.5% / 83.8% / 0.0%; 84/102 | 91.0% / 87.7% / 0.0%; 88/102 |
| `Xenova/clip-vit-base-patch32` @ `d15189d7028b43f1d3e65039190477f6af591c2a` | CPU | 181.5 | 46.2% / 43.2% / 0.0%; 34/102 | 62.2% / 57.2% / 0.0%; 53/102 | 71.2% / 67.1% / 0.0%; 64/102 | 78.8% / 74.0% / 0.0%; 71/102 | 84.0% / 78.2% / 0.0%; 78/102 | 88.5% / 84.3% / 0.0%; 85/102 | 92.3% / 89.7% / 0.0%; 91/102 |
| `Xenova/clip-vit-base-patch16` @ `342fdf2f67aded64d138ff074745fb4a5d2bba5f` | DML | 243.6 | 48.7% / 46.3% / 0.0%; 39/102 | 64.7% / 62.3% / 0.0%; 58/102 | 73.1% / 69.4% / 0.0%; 67/102 | 82.1% / 77.5% / 0.0%; 76/102 | 86.5% / 81.9% / 0.0%; 82/102 | 89.1% / 85.8% / 0.0%; 86/102 | 91.0% / 88.2% / 0.0%; 89/102 |
| `Xenova/clip-vit-base-patch16` @ `342fdf2f67aded64d138ff074745fb4a5d2bba5f` | CPU | 296.5 | 44.9% / 42.7% / 0.0%; 36/102 | 62.8% / 58.8% / 0.0%; 54/102 | 71.8% / 68.1% / 0.0%; 65/102 | 80.8% / 76.9% / 0.0%; 73/102 | 86.5% / 82.5% / 0.0%; 82/102 | 89.7% / 85.8% / 0.0%; 87/102 | 92.9% / 90.7% / 0.0%; 92/102 |
| `Xenova/siglip-base-patch16-224` @ `4649052661e53c7000355844105f8a1792088239` | DML (model load failed) | — | — | — | — | — | — | — | — |
| `Xenova/siglip-base-patch16-224` @ `4649052661e53c7000355844105f8a1792088239` | CPU | 678.3 | 47.4% / 43.3% / 0.0%; 35/102 | 63.5% / 58.5% / 0.0%; 53/102 | 76.9% / 73.1% / 0.0%; 70/102 | 82.7% / 78.6% / 0.0%; 76/102 | 88.5% / 85.0% / 0.0%; 85/102 | 91.0% / 88.2% / 0.0%; 89/102 | 94.9% / 92.6% / 0.0%; 94/102 |

No result reached the sixty-second-per-thousand-preview ceiling. No result retained at least ninety-five percent of all positive judgements by `k=8`, and the minimum per-beat recall was zero percent for every model/device result. The bake-off selected no model. Config stays `cascade.enabled=false`, `closeOnGoodEnough.enabled=false`, and `warmIndex.enabled=false`; no episode runtime behavior is switched on without the gate passing.

## Implementation

- Added local image/text embedding runtime, deterministic cosine ranking, content-hash vector cache, and top-k cascade window with widening only after all sent pairs reject.
- Added good-enough closure for one IDEAL or SUBSTITUTE video durations covering the beat.
- Added a channel-local metadata-only warm verdict index bound to requirement, candidate, rights, transfer recipe, content hash, and judge policy. Secret-bearing recipes are rejected.
- Wired the features into P05 behind validated config switches. OFF preserves the existing first-wave pair selection.
- The bake-off writes its model cache under the supplied worktree root, not the channel. CLI output is compact and omits per-beat IDs.

## Validation

`node build/tools/test_w762_p05_cascade.mjs` passed, covering injected embeddings/judging, top-k judging, widening after all rejects, closure, warm-index identity hit/miss, secret-bearing recipe refusal, and OFF behavior. `node --check` passed for the new runtime, warm-index, and bake-off modules; `git diff --check` passed.

All twenty-two existing tests importing `p05_checks.mjs`, `p05_demand.mjs`, or `p05_replenish.mjs`, plus the new W762 regression, passed:

- `test_coverage_sections.mjs`
- `test_fair_use_fallback.mjs`
- `test_p_stage_reuse_ledger.mjs`
- `test_p03_p06_pipeline.mjs`
- `test_p05_batch_relevance.mjs`
- `test_p05_budget_carry.mjs`
- `test_p05_claude_judge.mjs`
- `test_p05_demand.mjs`
- `test_p05_ladder_retry.mjs`
- `test_p05_pair_checkpoint.mjs`
- `test_perf_invariants.mjs`
- `test_production_routing.mjs`
- `test_stage_retry_store.mjs`
- `test_w497_p05_visual_judge.mjs`
- `test_w510_p05_moment_index.mjs`
- `test_w581_p05_pair_content_error.mjs`
- `test_w582_p05_sheet_content_error.mjs`
- `test_w722_media_process_pool.mjs`
- `test_w725_p05_unjudged_pairs.mjs`
- `test_w730_remote_moments.mjs`
- `test_w754_p05_search_ahead.mjs`
- `test_w762_p05_cascade.mjs`
- `test_wikimedia_media_policy.mjs`

## Changed paths and evidence

Changed paths are limited to the W762 files in the order plus this report. Shared files `gate_file_tiers.mjs`, `affected_tests.json`, and `rule_registry.json` were not edited. No commit, production run, or channel write was made.

The first `npm install` attempt used npm's default cache outside W762 and failed with an operating-system permission error. It created no successful outside write; the successful install redirected npm cache and logs into this worktree. These ignored runtime caches remain inside `build/runtime`: about 2.29 GB of model files, 307 MB of npm cache, and 131 KB of logs. A PowerShell recursive cleanup targeting only those paths was rejected by automatic command review as blocked by policy, so the directories were left in place.

SHA-256 evidence (source/config):

- `build/config/p05_demand.json`: `361c78d2e339932074d9f11f107f6b82bcc2dff822ce12e3d7bfec311839be4e`
- `build/tools/lib/p05_demand.mjs`: `4149c5a793eb1ec780c91ec0271dbd3d7b459185d2f2331ca309253415e92850`
- `build/tools/p05_checks.mjs`: `b302e2ba2d34bed2326a53f98adc5d964fe94f10ba524eb55f1f20d6acadf80d`
- `build/tools/lib/p05_embed_rank.mjs`: `bf2b6c97f78b5a1305a17fd756e1f61b5e98cdf7988f051cacfa7698885e7901`
- `build/tools/lib/p05_warm_index.mjs`: `5bc67f2c7fa3fef5a23cd1e2f32f836b50ff0f6230720110f658528bf0bea439`
- `build/tools/p05_embed_bakeoff.mjs`: `8b37ae41921c59d2fa301b74d1f85cbf2a7f80726df4bba3fe86fb8cc5128e98`
- `build/tools/test_w762_p05_cascade.mjs`: `8ce30c2228f04e818c66da1f5a26d38bb63cab35305100fe1262f15fc022cd87`
- `package.json`: `519b7508fe8dca4f48a661d930a5fa68522596eaa539599516d5a969d896d2fe`
- `package-lock.json`: `a5c1954802bed301985f138bb1c0502839df4da2188efd96be0ab63771566efb`

SHA-256 evidence (read-only EP001 inputs from the benchmark run):

- `checks/observations.json`: `79eb42bcfe994caf5cc9f65b7d22387ed790e117c0748cee692a6773f349c452`
- `checks/review_receipts.json`: `35985a4ecab249b8f7971deffb33e99a3aded2c7948894c0c87a43aa1b88a958`
- `checks/candidates.json`: `075c32083ea32c17b3ba02315348f5b84d82169dcbc812b1f2fbe135f38ec046`
- `opportunities.json`: `58e3cf29586df292d54278f7ef7da479647934d90fcb632803711d094d9c3a7e`
