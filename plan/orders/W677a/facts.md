# W677a facts

## 1. Affected-suite lookup and preship writes

- `engine:release` first computes an aggregate affected-suite identity from source commit and candidate engine tree, qualification projection, sorted affected-test names and unmapped paths, command/runtime plus canonical environment, and the engine-release policy hash. It checks `build/runtime/reuse_ledger.jsonl` for `step=release-suite:affected`, `unitId=source-<first-16-commit-hex>-affected`, and the exact identity hash; a match must also have a completed passing affected-test row in `engine_release_ledger.jsonl`. Otherwise it calls `runAffectedTests` and records the aggregate outcome as `ran`. [build/tools/engine_release.mjs:881-901]
- The per-test lookup used inside `runAffectedTests` is separate. Its identity binds the normalized test and command, source input-closure digest, canonical environment digest, runtime (Node version, platform, architecture, executable), cache scope, and candidate tree only for `candidate` scope. The cache is `canonical_test_results.json` beside the shared Git directory; in the ENG-rel worktree it is `C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.git/canonical_test_results.json`. [build/tools/affected_tests.mjs:339-373, 680-691, 839-861]
- Preship runs the same `runAffectedTests`/canonical per-test machinery and records the passing child results to that canonical cache. It also writes its validation receipt under `build/runtime/validation_recorded.json` and the ship validation identity at `build/runtime/ship/preship_pass.json`. [plan/tools/preship_check.sh:100-104; build/tools/affected_tests.mjs:1261-1300; plan/tools/ship_validation_record.mjs:19-46, 69-75]
- Therefore the per-test preship and release lookup share the canonical cache store and canonical test identity. The aggregate `release-suite:affected` lookup is a different reuse-ledger entry/key; preship does not write that same aggregate key. A release aggregate outcome of `ran` does not itself mean every test child executed. In ship #9 the aggregate row is `ran`, while the release log reports 374 `REUSED_TEST` rows and no `RERUN_REASON` rows. [ENG-rel/build/runtime/reuse_ledger.jsonl, `unitId=source-a0b62460637b24d3-affected`; ENG-rel/.tmp/release.log, `REUSED_TEST`/`RERUN_REASON`; build/tools/engine_release.mjs:887-900]

## 2. Three test identities across the ship #9 phases

- The requested premise that these tests executed in both phases is not borne out by the ship artifacts: preship logged a rerun for each, but the release log logged `REUSED_TEST` for each and no `RERUN_REASON` lines. Thus there is no pair of execution identities to compare as two executions; release consumed each preship pass. [Wassup Doc/.tmp/preship.log, `RERUN_REASON`; ENG-rel/.tmp/release.log, `REUSED_TEST` and no `RERUN_REASON`]
- `build/tools/test_architecture_regressions.mjs`: preship reason was `identity-changed:harness,identity-changed:sourceClosure`; release says `REUSED_TEST`. Shared cache record: identity `e6d91deeaf2028d5a1a5182c9eeea7f95407c1088f9991d5e934afe5fcb938a8`, scope `traced`, environment `81c164825df74a49d837ae546de58b8f72ff31573469c20b8548f48f5fa50bb3`, input closure `7367e6543623eb65d037442ba0c8279abe0c9bc63d74fa2723f0ca6bfdaabe90`, status `passed`. [`.git/canonical_test_results.json`, matching `test` and `sourceEngineTreeHash=3b73bee8...`]
- `build/tools/test_affected_tests_pool_runner.mjs`: preship reason was `identity-changed:harness,identity-changed:sourceClosure`; release says `REUSED_TEST`. Shared cache identity `9a9f162826334dcdad32c2a5b728a7e7827f7d293c661bb6c435f05fe3843ea2`, scope `traced`, environment `81c164825df74a49d837ae546de58b8f72ff31573469c20b8548f48f5fa50bb3`, input closure `0919189ef02ea52b9b19089446e44cdf69b958638f12104647569310f1d01655`, status `passed`. [`.git/canonical_test_results.json`, matching `test` and `sourceEngineTreeHash=3b73bee8...`]
- `build/tools/test_codex_accounts.mjs`: preship reason was `identity-changed:harness,identity-changed:sourceClosure`; release says `REUSED_TEST`. Shared cache identity `629df4b1fa0447f5d1af272c2a0ee7f920813ceb386d98d4e23d48bbd6f8903ea3`, scope `traced`, environment `81c164825df74a49d837ae546de58b8f72ff31573469c20b8548f48f5fa50bb3`, input closure `fbdb5eefdb8065e65e8c9441124688970658be086b08a32bb2abc32b45434611`, status `passed`. [`.git/canonical_test_results.json`, matching `test` and `sourceEngineTreeHash=3b73bee8...`]
- For these three traced records, the cache identity fields shown above are the same identity used by the release lookup; the candidate tree is recorded as provenance but is not part of a `traced` identity. The preship reasons describe differences from earlier cached identities (harness and source closure), not a difference between the ship #9 preship and release identities. Worktree root is not an identity field. [build/tools/affected_tests.mjs:339-373; `.tmp/preship.log`; `.tmp/release.log`; `.git/canonical_test_results.json`]

## 3. The 20 `critical`/`all` rows

- The report's `reuseHitRates.release-suite:critical` and `.release-suite:all` values (75 total, 55 hit, 20 ran) are summaries of the shared reuse-ledger history, not a list of 20 test children from ship #9. For ship #9 itself, the report has `suites[critical].execution=reused` and `suites[all].execution=reused`; the release log says both were `RELEASE_SUITE_REUSED ... source=preship`. [ENG-rel/build/runtime/engine_release_reports/3b73bee8ee27d89ad75b536486eecd100ce93eb8297246f5f559e415c84f71fe.json, `reuseHitRates`, `suites`; ENG-rel/.tmp/release.log, `RELEASE_SUITE_REUSED`]
- The 20 historical `release-suite:critical` rows with `outcome=ran` have these unit IDs (each has `missReason=null` in the ledger):
  - `source-02ee02da41beb8ae-critical`
  - `source-2630885ee070cf59-critical`
  - `source-7d3890c6889c0a7d-critical`
  - `source-8ca07370023fd4e7-critical`
  - `source-78221c878435f21f-critical`
  - `source-a4f6105ee4d43a66-critical`
  - `source-3ac1566038ca2951-critical`
  - `source-5cdd48e2982a2f9b-critical`
  - `source-f231d727949bc7ce-critical`
  - `source-04948230007212f2-critical`
  - `source-995c8d37e49c4a1f-critical`
  - `source-30c62e2aaa09b348-critical`
  - `source-47bc28a1ce6197c8-critical`
  - `source-4b4435cf14645ad0-critical`
  - `source-81095b15b4fcdc3a-critical`
  - `source-0f168116957e26f7-critical`
  - `source-7b44fe6b74cea8e2-critical`
  - `source-6eeb5c865062bb24-critical`
  - `source-87f24fdb56cf646f-critical`
  - `source-1ec1e8b5e00ce8ea-critical`
- The corresponding `all` rows have the same 20 source prefixes with `-all`. They are suite invocation records, not test-name rows. Each records `outcome=ran` and `missReason=null`; the ledger does not record a per-test miss reason for these rows. A run is recorded as `ran`, not as a miss. [ENG-rel/build/runtime/reuse_ledger.jsonl, filter `step=release-suite:critical|all`; report `reuseHitRates.release-suite:critical|all`]
- The only ship #9 `SHIP_REUSE_DEFECT` entries in the ship runner log are the 11 named `UNTRACEABLE` tests, at lines 79-89; this is a distinct audit output and does not identify 20 critical/all misses. [plan/orders/W449/ship_20261019h_runner.out:78-89]

## 4. `qualification-export` and `supervisor-probe`

- These counters also summarize shared-ledger history: `qualification-export` is 140 rows (3 hits, 137 ran) and `supervisor-probe` is 75 rows (1 hit, 74 ran). The report has no per-row miss list. [ENG-rel/build/runtime/engine_release_reports/3b73bee8ee27d89ad75b536486eecd100ce93eb8297246f5f559e415c84f71fe.json, `reuseHitRates.qualification-export` and `.supervisor-probe`]
- Both use `build/runtime/reuse_ledger.jsonl` and `recordProviderReuse`. The record key is the step, provider ID/unit ID, and `identitySha256`; a prior exact step + unit + identity with `ran` or `hit` changes a new `ran` to `hit`. An unmatched run is recorded as `ran` with `missReason=null`; the code does not record a miss reason for that case. [build/tools/lib/provider_preflight_scope.mjs:37-58]
- `qualification-export` identity components include digests for provider configuration and validator files, route, adapter, credential fingerprint, and supplied inputs. For the target export, inputs include target, validator engine tree hash, registry/contracts/docs/policy hashes, and receipts hash (or the genesis inputs). A prior export fails to hit when any identity component changes or there is no exact prior key. [build/tools/export_provider_qualification.mjs:57, 114; build/tools/lib/provider_preflight_scope.mjs:37-49]
- `supervisor-probe` uses provider ID equal to channel slug, route `candidate-release`, adapter `supervisor-probe-v1`, validator file hashes, and inputs containing candidate engine tree hash, lineage state, and sorted job rows; its identity has no credential fingerprint. A prior probe fails to hit when that exact identity is absent, including when candidate tree, lineage, jobs, route/adapter/config identity changes. [build/tools/supervisor_probe.mjs:58-59; build/tools/lib/provider_preflight_scope.mjs:37-49]
- The latest ledger examples show the changing identity components: qualification export identity `12dad5fb77c1bcb20a25bb02e3b1cccc66fd2f344a94a40a57fd69dbee06768a` has `inputs=433fcd3bc858101a582a62cb3d1e9e3c2561d6d5fc27962de4e58079f9c96023`; supervisor probe identity `ed58d3acdd870ae768ddf88ddc078f01186c198e6d911f6d085f3cb77c1870f4` has `inputs=e08847243d1544ac04708da852f6a6d949e92619a05466b0ebcb57cdf39a8149`. Both are `outcome=ran`, `missReason=null`; these examples establish the recorded identities, not a specific unrecorded reason for all 137/74 runs. [ENG-rel/build/runtime/reuse_ledger.jsonl, matching latest `step` rows]
