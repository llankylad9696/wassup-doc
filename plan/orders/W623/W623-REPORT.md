# W623 downstream rehearsal report

Status: **STOP at P06**. The contained run cannot pass the P00 frozen-input check against the current live channel snapshot. No live channel file, pointer, lease, or provider state was written. The only network attempts recorded by the rehearsal were zero. No real GPU render was started.

## Stage results

| Stage | Result | Wall clock | Evidence |
| --- | --- | ---: | --- |
| P00–P05 | Seeded, SYNTHETIC where stated | Not run | Archived `run-v1-ff3d1146...` receipts and synthetic P04/P05 markers in the contained copy |
| P06 | STOP | 6.314 s on the final attempt | `STALE_CHECKPOINT`: `P00 retained input changed: build/config/provider_contracts.json` |
| P07–P13 | Not reached | — | P06 has no valid completion receipt |

The initial contained P06 attempt took 32.369 s and stopped in its post-stage gate because the copied Git refs were malformed. Subsequent attempts exposed a qualification ledger/anchor snapshot race (25.781 s), a Windows long-path failure for release refs (27.239 s), a stale qualification projection (29.289 s), and an unnecessary qualification read for a recovery ledger with no resolved decision (30.854 s). The final stale-input stop followed the live channel's provider-configuration and engine-adoption changes. The latest machine-readable attempt is `.tmp/w623-rehearsal/20261016T111957Z-b5366494/report.json`.

## Defects fixed in this diff

| Defect | Root cause and fix | Focused verification |
| --- | --- | --- |
| Isolated Git refs unusable | `packed-refs` was sorted by object ID instead of ref name. The copy now sorts by ref name. | `plan/tools/test_rehearse_ep001_downstream.mjs` |
| Windows release-ref path overflow | Git metadata inside the deep scratch root made long tag paths exceed Windows limits. The copy now uses a short separate Git directory inside W623. | Same test, which resolves a copied qualification ref |
| Qualification snapshot race | The live ledger grew between file copy and ref copy. The tool now binds the copied ledger prefix and projection to the copied anchor's hashes. | The P06 attempt advanced past the ledger, projection, and ref checks |
| Missing P02 transcript evidence | The copy filter omitted `narration_alignment.v1.json` and its manifest. It now includes the transcript directory. | Filter assertion in the new test |
| P06 overlay source classification | Evidence-fed and non-routed data refs were treated as routed P04 data sources. P06 now requires a routed source only for routed kinds. | `build/tools/test_p04_p06_contract.mjs` |
| P06 gate on no recovery | The gate read and verified provider qualification even when there was no resolved recovery decision. It now binds qualification only for resolved decisions. | Same P06 contract test |

## External state preventing a valid continuation

The archived P00 receipt freezes `build/config/provider_contracts.json` at `1095bf6b...` and `build/config/provider_registry.json` at `f370ee22...`. The live channel currently has `d479f5d2...` and `76130015...`. Its current engine-adoption file also differs from the initial copy. Copying current provider files makes the real P06 runner stop at P00 currency; retaining the archived provider files with the current engine rebind record also stops at P00 currency. Those guards are doing their job. A new P00 freeze and current P03–P05 receipts, or an authenticated historical snapshot of the older adoption/qualification state, are required before a real P06–P13 rehearsal can proceed. The live P01/P02 receipts have already changed since the archived P03–P05 source; the current narration-alignment bytes also differ from the archived P02 receipt.

The synthetic seed contained 466 requirements: 15 had judged accepted options, 451 received labelled synthetic owned stills, 12 accepted source assets were copied, and 11 coordinates were synthesised. These volumes will differ live. The current P02 alignment describes eight chapters and 2,961 words, but the archived P02 binding is stale, so neither the shortest chapter nor a reliable projected full render time can be selected from this rehearsal. P07–P13 model responses, provider behavior, final QA, and GPU render duration remain unproven. No `OfflineRehearsalResponsesV1` response file was fabricated because those stages were not reached.

Next permitted action: once the live supervisor has a current P00–P05 chain under one provider configuration and engine adoption, take a fresh contained copy and rerun from P06. P07–P13 still require schema-valid recorded editorial and review responses before the one-chapter GPU timing and full-episode projection can be measured.

## Validation

`node --check` passed for every changed JavaScript file. The changed/new focused tests passed alone (`test_p04_p06_contract`, `test_rehearse_ep001_downstream`, `test_offline_p00_p13_rehearsal`). `test_p06_production_recovery`, `test_p03_p06_pipeline`, `test_rule_registry`, and `test_architecture_regressions` also passed. The full affected suite was not run, as ordered. No commit, ship, or live-channel write was made.
