# W772 facts — EP001 P04–P13 readiness

## Scope and method

- Checkout HEAD: `33a306b45bc9e1880ed7da3b8969c6a6268591fb`.
- Source state: read-only Titanic Works EP001 job `authoring-ep001`. The copied state contains P00–P04 receipts; its job manifest is `repair-required` with a recorded P05 schema failure. The claimed P05 completion/P06 start is not present in this live snapshot.
- The contained snapshot used channel configuration and EP001 receipts, the active job inputs, and current HEAD engine code and schemas. It omitted historical run media and removed all scratch copies after the reports were saved. The channel tree was not written.
- The rehearsal used an empty, explicitly synthetic response fixture, blocked fetch/network, and the CPU render stub. It stopped at P00 in 1,068.7 ms, before any route response or P04–P13 execution. `p_readiness` was then evaluated for each requested frontier P04–P13 on the same snapshot; these are diagnostic frontiers, not stage completions.
- Catalog/treatment qualification findings are marked **pending requalification** and are excluded from blockers to diagnose, as ordered.

## Root-cause findings

| Ref | Check / finding | Input found | Classification |
|---|---|---|---|
| R1 | `identity.adopted-engine` — `ADOPTED_ENGINE_BYTES_MISMATCH`; [p_readiness.mjs:117](../../../build/tools/lib/p_readiness.mjs:117) | The active Titanic Works adoption record still names the released engine tree; it does not match W772 HEAD. | **(c)** Waits on release #1 and adoption. |
| G1 | `provenance.gate` — `GATE_INTEGRITY_FAILED`; [p_readiness.mjs:124](../../../build/tools/lib/p_readiness.mjs:124), [gate_evidence.mjs:81](../../../build/tools/lib/gate_evidence.mjs:81) | The HEAD gate reader rejects delegated approval zero in `build/gate_manifest.json` because it embeds `validationEvidence`; the reader requires a content-addressed `validationEvidenceHash`. Captured reason: `gate manifest unreadable: gate delegated approval 0 embeds validationEvidence; migrate it to the content-addressed store`. | **(a)** Engine/gate-state defect on this HEAD; canonical migration and validation are required. |
| E1 | `provider.discovery-set` — `NO_QUALIFIED_SOURCE_PROVIDER`; [p_readiness.mjs:193](../../../build/tools/lib/p_readiness.mjs:193) | No eligible source-provider route is locally qualified for discovery. | **(e)** Needs provider qualification/network; this lane has none. |
| E2 | `route.audio:p09-qualification` — `AUDIO_APPLICABILITY_UNDETERMINED`; [p_readiness.mjs:74](../../../build/tools/lib/p_readiness.mjs:74) | No current live P09 audio qualification; audible-candidate applicability is undetermined. | **(e)** Needs provider qualification/network; this lane has none. |
| Q1 | `treatment:unfit-rule:essential-*` — `TREATMENT_UNQUALIFIED`; [p_readiness.mjs:192](../../../build/tools/lib/p_readiness.mjs:192), [treatment_ranking.mjs:168](../../../build/tools/lib/treatment_ranking.mjs:168) | Seven essential rules lack current qualified treatment fits. P00 rehearsal fails on `essential-4648bc29d2df`. Titanic Works is still on `ChannelProfileV2`; the target V3 profile has not arrived via release #1. | **(d)** Pending catalog/treatment requalification; not diagnosed as a blocker. Profile V3 also waits on **(c)** release #1. |
| E3 | `route.actual-media:p12-independent-review` — `QUALIFICATION_REQUIRED`; [p_readiness.mjs:138](../../../build/tools/lib/p_readiness.mjs:138) | Required independent P12 image/audio reviewer capability has no current qualification. | **(e)** Needs provider qualification/network; this lane has none. |
| E4 | `route.watchthrough:p12-independent-review` — `WATCHTHROUGH_MODALITY_UNQUALIFIED`; [p_readiness.mjs:148](../../../build/tools/lib/p_readiness.mjs:148) | Neither `image/jpeg` nor `audio/wav` watch-through modality is qualified. | **(e)** Needs provider qualification/network; this lane has none. |
| S1 | P04 W764 scorecard — `over-budget`; [validation_scorecard.mjs:244](../../../build/tools/lib/validation_scorecard.mjs:244) | Current P04 receipt is gate PASS and fresh, but W528 measured 764,262 ms against 600,000 ms. CPU profile attributes 67.7% inclusive samples to `runDiscoveryFrontier` at [provider_frontier.mjs:1492](../../../build/tools/lib/provider_frontier.mjs:1492); work units were 1 fresh, 853 reused, 871 total. Provider latency was 30,021 ms of 764,262 ms. | **(a)** Measured engine performance defect in the local provider-frontier path; the profile narrows the hotspot to the frontier walk. |
| S2 | Historical P05 job failure — `SCHEMA_MISMATCH`; [P05.mjs:13](../../../build/tools/lib/p_stage_gates/P05.mjs:13) | The persisted P05 call receipt records `codex-subscription` / `gpt-6-luna` as invalid under the old validator. W772's current `PJudgeReceiptSetV1` schema allows those values, while no P05 receipt exists in the current snapshot. | **(b)** Stale P05 run state/artifact from the prior engine; a fresh P05 run regenerates the receipt under the current schema. |

## Per-stage readiness and W764 scorecard fields

Scorecard columns follow W764: receipt/gate status, wall clock and configured budget, fresh/reuse status, defect row IDs, and evidence paths. P04–P13 were not executed by this rehearsal because P00 stopped first. `null` means no current scorecard timing evidence.

| Stage | Readiness | Current blockers / finding | Receipt; gate | Wall / budget (ms) | Reuse; defect rows | Evidence |
|---|---|---|---|---:|---|---|
| P04 | **blocked** | R1, G1, E1, S1 | Present; PASS | 764,262 / 600,000 | fresh; none | `readiness-P04.json`; `scorecard.json`; `wallclock-P04.json` |
| P05 | **blocked** | R1, G1; S2 is stale state | Missing; unknown | null / 14,400,000 | unknown; none | `readiness-P05.json`; `scorecard.json`; `source-state.json` |
| P06 | **blocked** | R1, G1, E1 | Missing; unknown | null / 900,000 | unknown; none | `readiness-P06.json`; `scorecard.json` |
| P07 | **blocked** | R1, G1 | Missing; unknown | null / 1,800,000 | unknown; none | `readiness-P07.json`; `scorecard.json` |
| P08 | **blocked** | R1, G1, E1 | Missing; unknown | null / 2,700,000 | unknown; none | `readiness-P08.json`; `scorecard.json` |
| P09 | **blocked** | R1, G1, E2 | Missing; unknown | null / 1,800,000 | unknown; none | `readiness-P09.json`; `scorecard.json` |
| P10 | **blocked** | R1, G1; Q1 pending requalification | Missing; unknown | null / 900,000 | unknown; none | `readiness-P10.json`; `scorecard.json` |
| P11 | **blocked** | R1, G1; Q1 pending requalification | Missing; unknown | null / 7,200,000 | unknown; none | `readiness-P11.json`; `scorecard.json` |
| P12 | **blocked** | R1, G1, E3, E4 | Missing; unknown | null / 3,600,000 | unknown; none | `readiness-P12.json`; `scorecard.json` |
| P13 | **blocked** | R1, G1 | Missing; unknown | null / 600,000 | unknown; none | `readiness-P13.json`; `scorecard.json` |

The scorecard status is FAIL for P04 because it exceeded its budget; P05–P13 are FAIL with `missing-evidence` because there is no current receipt. No W772 defect-ledger rows were written. The rehearsal's P00 failure and elapsed time are in `offline-report.json` and `stage-P00.json`; the empty synthetic fixture and exact frontier outcomes are in `responses.synthetic.json` and `readiness-index.json`. `gate-integrity.json` stores the detailed gate-reader error.
