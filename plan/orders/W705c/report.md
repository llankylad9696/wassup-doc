# W705c — Preship reruns for ship 20261021l

Evidence was read from `plan/orders/W705c/preship_l.txt`, the Git common-directory `canonical_test_results.json` and matching `canonical_test_traces/<sha>.json`, and source at this checkout. The cache rows for this run carry `sourceCommit=b8b3f0ab6c9938ae30eb1f445a4c02fef1055bd5`; the preceding ship-k rows carry `sourceCommit=d47a7463ae9f81bb36c273140b1e6510b533c06d`.

## 1. The 25 harness/source-closure reruns

The cache has closure digests and trace-set digests, while each trace-set JSON has only `inputPaths`. It does **not** retain per-path hashes. Therefore the artifacts identify added/removed paths and which of the five committed files are in each trace closure, but cannot establish a list of content-hash-different paths for the unchanged members of any closure. In the table, “same path set” means the old and ship-l trace-set JSONs have identical path lists; it is not evidence that all file hashes were the same. Changed closure and identity digests are in the cache rows.

The five files changed between the cited ship-k and ship-l commits are the files named in the order. Of those, the trace closures visibly include:

| Test | Changed order file(s) present in closure | Trace path-set delta |
|---|---|---|
| `test_affected_tests_pool_runner.mjs` | `plan/tools/ship_release.sh` | removed `@external` probe for `...engine-tree-3787c1ce...json`; added probe for `...engine-tree-bdba50de...json` |
| `test_audio_source_classes.mjs` | `plan/ONE_SHOT_BUILD/DECISIONS.md` | none |
| `test_autopilot_drain.mjs` | `plan/tools/ship_release.sh` | none |
| `test_p_supervisor.mjs` | none | removed probe for engine-tree `3787c1ce...`; added probe for `bdba50de...` |
| `test_pending_adoption.mjs` | `plan/tools/ship_release.sh` | none |
| `test_provider_qualification_genesis.mjs` | none | none |
| `test_provider_qualification_release.mjs` | none | none |
| `test_provider_revalidation.mjs` | none | none |
| `test_qualification_refresh.mjs` | `plan/tools/ship_release.sh` | none |
| `test_resume_anytime.mjs` | `plan/tools/ship_release.sh` | none |
| `test_reuse_guard_hardening.mjs` | `plan/tools/ship_release.sh` | removed probe for engine-tree `3787c1ce...`; added probe for `bdba50de...` |
| `test_route_requalification.mjs` | `plan/tools/ship_release.sh` | none |
| `test_rule_registry.mjs` | `plan/tools/ship_release.sh`, `plan/tools/test_release_traceset_paths.mjs` | none |
| `test_ship_fast_path.mjs` | `plan/tools/ship_release.sh` | none |
| `test_w358_p00_p03_real.mjs` | none | removed probe for engine-tree `3787c1ce...`; added probe for `bdba50de...` |
| `test_w358_p04_p06_real.mjs` | none | none |
| `test_w467_p09_readiness.mjs` | `plan/ONE_SHOT_BUILD/DECISIONS.md` | removed probe for engine-tree `ede6eeae...`; added probe for `bdba50de...` |
| `test_w593_lineage_incremental.mjs` | none | none |
| `test_workspace_hygiene.mjs` | `plan/tools/ship_release.sh` | none |
| `test_w07_a_resume_intake.mjs` | none | none |
| `test_w07_b_narrative_evidence.mjs` | none | none |
| `test_w07_c_media_planning.mjs` | none | none |
| `test_w07_d_storyboard_audio_bridge.mjs` | none | none |
| `test_claude_desktop_only.mjs` | none | none |
| `test_transcript_path.mjs` | none | none |

`test_w07_c_media_planning.mjs` is at `engine/tests/test_w07_c_media_planning.mjs`; all other names above are under `build/tools/`. For the unchanged path sets, neither the cache rows nor their trace JSONs expose the per-path hash values needed to identify any additional changed content. This includes the 13 rows whose closure digest changed but whose path set has none of the five order files. I cannot assign a specific changed input path to those rows from these artifacts alone.

The test execution contract called `harnessContractSha256` is the stable serialization/hash of `testTimeoutMs(test)` and the source text of `quietTestEnvironment` plus `testChildEnvironment` (`build/tools/affected_tests.mjs:409-419`). The traced harness input list is the trace preload, `build/tools/lib/contained_temp.mjs`, `package-lock.json`, and `node_modules/.package-lock.json` (`affected_tests.mjs:409-412`). Neither `quietTestEnvironment`, `testChildEnvironment`, nor this harness-input list is one of the five files changed between ship k and l. The ledger's component named `harness` is a different value: it is the path/hash list for `identity.fileHashes`, while `sourceClosure` is `inputClosureSha256` (`affected_tests.mjs:701-712`). Thus the `identity-changed:harness,identity-changed:sourceClosure` label does not itself say that `harnessContractSha256` changed.

## 2. Causes and read/scan call sites

**(a) Direct reads of an order file.** The trace closures and test source show direct source reads in these tests:

- `test_audio_source_classes.mjs`: reads `plan/ONE_SHOT_BUILD/DECISIONS.md` at `build/tools/test_audio_source_classes.mjs:30`.
- `test_autopilot_drain.mjs`: reads `plan/tools/ship_release.sh` at `build/tools/test_autopilot_drain.mjs:24`.
- `test_pending_adoption.mjs`: reads `plan/tools/ship_release.sh` at `build/tools/test_pending_adoption.mjs:126`.
- `test_qualification_refresh.mjs`: reads `plan/tools/ship_release.sh` at `build/tools/test_qualification_refresh.mjs:45`.
- `test_resume_anytime.mjs`: reads `plan/tools/ship_release.sh` at `build/tools/test_resume_anytime.mjs:165`.
- `test_route_requalification.mjs`: reads `plan/tools/ship_release.sh` at `build/tools/test_route_requalification.mjs:56`.
- `test_ship_fast_path.mjs`: reads `plan/tools/ship_release.sh` at `build/tools/test_ship_fast_path.mjs:178`; its required-file list also names it at `:105`.
- `test_w467_p09_readiness.mjs`: reads `plan/ONE_SHOT_BUILD/DECISIONS.md` at `build/tools/test_w467_p09_readiness.mjs:65`.
- `test_workspace_hygiene.mjs`: reads `plan/tools/ship_release.sh` at `build/tools/test_workspace_hygiene.mjs:202`.

`test_rule_registry.mjs`'s trace closure includes the two plan files listed in the table, but the source is binary/NUL-containing and the readable cache/trace artifacts do not retain the read call site. No direct-read line is evidenced here for it.

**(b) Directory traversal / existence probes.** `test_resume_anytime.mjs` recursively snapshots the checkout using `fs.readdirSync(root, {recursive:true})` and hashes each file (`build/tools/test_resume_anytime.mjs:23`); this makes the five changed plan files part of that test's read set. `test_p_supervisor.mjs` recursively walks its fixture tree and reads each file (`build/tools/test_p_supervisor.mjs:59-66`). The cache trace sets for `test_affected_tests_pool_runner.mjs`, `test_p_supervisor.mjs`, `test_reuse_guard_hardening.mjs`, `test_w358_p00_p03_real.mjs`, and `test_w467_p09_readiness.mjs` also record the old/new verified-release-evidence paths as `@external` observations. These are external-path observations, not the five changed tracked files; `testInputDigest` handles the encoded `@external` family in `build/tools/lib/canonical_test_cache_inputs.mjs:46,189-205`. The test/source rows do not prove an existence-probe call site for each such marker.

**(c) Harness contract.** The hash inputs and distinction between `harnessContractSha256` and the ledger's `harness` component are described in section 1. None of the five changed files feeds the `harnessContractSha256` function-source serialization.

**(d) Other / not attributable from retained per-path evidence.** The remaining closure digests changed while trace path lists were unchanged and no order file was present in the trace set: `test_provider_qualification_genesis`, `test_provider_qualification_release`, `test_provider_revalidation`, `test_w358_p04_p06_real`, `test_w593_lineage_incremental`, `test_w07_a_resume_intake`, `test_w07_b_narrative_evidence`, `test_w07_c_media_planning`, `test_w07_d_storyboard_audio_bridge`, `test_claude_desktop_only`, and `test_transcript_path`. For these, the canonical cache records the changed closure digest but not member hashes; assigning the changed input file would exceed the retained evidence.

## 3. Five reruns without the harness/source-closure reason

The preship log reports these exact reasons (`preship_l.txt:171,328,404,469,618`):

- `test_p_stage_trace_paths_only.mjs`: `trace-foreign,trace-missing-child`. The collector rejects a trace with a root outside the test root at `build/tools/affected_tests.mjs:539-540` (or a foreign trace with outside observations/reasons at `:577-580`), and adds `trace-missing-child` when a launched Node child has no accepted trace body at `:619`. This test launches a traced child at `build/tools/test_p_stage_trace_paths_only.mjs:19` and a nested `git` child in its generated script at `:17`.
- `test_w538_trace_tools.mjs`: `trace-foreign,trace-missing-child`, same collector checks (`affected_tests.mjs:539-540,577-580,619`). The fixture script invokes a nested child with `childProcess.spawnSync` and `git -C sub ls-files` (`build/tools/test_w538_trace_tools.mjs:35-43`); its root is a generated temporary Git fixture (`:23-25`).
- `test_title_safe_containment.mjs`: `shell-exec`. The preload marks any `exec` or `execSync` use as `shell-exec` (`build/tools/lib/test_input_trace.mjs:525`). The preship row does not name which call site in the imported `runPinnedCompositionCheck` path invoked it; `test_title_safe_containment.mjs:54` is the call into that path.
- `test_still_motion.mjs`: `tool-python-untraced-reads:build/tools/still_focus.py`. Python tool reads are marked untraced at `build/tools/lib/test_input_trace.mjs:462`; the test invokes `analyzeStill` at `build/tools/test_still_motion.mjs:33` (and again at `:38-40`), which reaches `still_focus.py`.
- `engine/tests/pool_first_w103_offline.test.mjs`: `unchanged-identity-cache-miss` (`preship_l.txt:469`). There is no trace-failure reason for this row; it is the cache lookup miss label emitted when prior reuse components are unchanged (`build/tools/affected_tests.mjs:719-721`).

## 4. Rerun durations and critical path

The log's `PRESHIP_SLOWEST` rows give the first 25 durations; the five omitted from that top-25 list are supplied by their matching ship-l PASS cache rows (`recordedAt` shown). Seconds below preserve the log's precision where present.

| Test | Seconds | Critical path? |
|---|---:|---|
| `test_provider_qualification_genesis.mjs` | 449.29 | no |
| `test_w593_lineage_incremental.mjs` | 402.75 | no |
| `test_provider_qualification_release.mjs` | 394.51 | yes |
| `test_affected_tests_pool_runner.mjs` | 241.80 | no |
| `test_p_supervisor.mjs` | 51.19 | no |
| `test_resume_anytime.mjs` | 124.50 | no |
| `test_w358_p00_p03_real.mjs` | 123.00 | no |
| `test_provider_revalidation.mjs` | 103.33 | yes |
| `test_w07_c_media_planning.mjs` | 92.91 | no |
| `test_w358_p04_p06_real.mjs` | 86.13 | no |
| `test_w467_p09_readiness.mjs` | 72.39 | no |
| `test_ship_fast_path.mjs` | 62.39 | no |
| `test_route_requalification.mjs` | 53.43 | no |
| `test_rule_registry.mjs` | 41.25 | no |
| `test_autopilot_drain.mjs` | 27.38 | no |
| `test_title_safe_containment.mjs` | 26.99 | no |
| `test_pending_adoption.mjs` | 23.65 | no |
| `test_audio_source_classes.mjs` | 20.74 | no |
| `pool_first_w103_offline.test.mjs` | 19.14 | no |
| `test_still_motion.mjs` | 17.56 | no |
| `test_transcript_path.mjs` | 16.81 | no |
| `test_reuse_guard_hardening.mjs` | 16.60 | no |
| `test_workspace_hygiene.mjs` | 15.28 | no |
| `test_w07_d_storyboard_audio_bridge.mjs` | 15.05 | no |
| `test_p_stage_trace_paths_only.mjs` | 13.55 | no |
| `test_claude_desktop_only.mjs` | 12.375 | no |
| `test_w07_a_resume_intake.mjs` | 8.277 | no |
| `test_qualification_refresh.mjs` | 6.543 | no |
| `test_w07_b_narrative_evidence.mjs` | 3.242 | no |
| `test_w538_trace_tools.mjs` | 2.703 | no |

`PRESHIP_CRITICAL_PATH` is `496.08s`, with the chain `test_provider_qualification_release.mjs` → `test_provider_revalidation.mjs`; those are the only two of the 30 listed as critical-path executions (`preship_l.txt:1302`). The 25 `PRESHIP_SLOWEST` rows are at `preship_l.txt:1277-1301`; the five cache-row durations are `test_claude_desktop_only` 12.375s (`recordedAt=2026-10-21T19:40:50.876Z`), `test_qualification_refresh` 6.543s (`19:22:21.178Z`), `test_w07_a_resume_intake` 8.277s (`19:40:48.794Z`), `test_w07_b_narrative_evidence` 3.242s (`19:40:48.918Z`), and `test_w538_trace_tools` 2.703s (`19:22:23.507Z`).
