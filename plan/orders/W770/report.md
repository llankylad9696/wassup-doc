# W770 implementation report

## Result

Implemented ranked editorial options through P03, P04, and P07, with P12 stronger-option defect support. The existing P04 demand and P07 allocation artifact schemas remain unchanged. P04 per-option coverage is stored in a narration-hash sidecar and passed into P03 replanning; P07 internal checkpoints retain the independent check receipt and per-beat intent-fit scorecard.

The treatment map has 62 engine rows, 406 catalog item rows, and 623 family rows. Its comparable-fit band is twelve points and its review sample size is twelve; both are marked provisional with a basis. P07 reports qualified treatments absent from the map in the stage log and gives them no intent credit.

## Changed files

- `build/tools/lib/p03_visual_plan.mjs`
- `build/tools/p04_discovery.mjs`
- `build/tools/lib/p04_demand.mjs`
- `build/tools/lib/query_builders/shared.mjs`
- `build/tools/lib/fallback_ladder.mjs`
- `build/tools/lib/coverage_feedback.mjs`
- `build/config/treatment_editorial_intents.json`
- `build/tools/lib/treatment_editorial_intents.mjs`
- `build/tools/p07_base_allocation.mjs`
- `build/tools/p07_overlay_resolution.mjs`
- `build/tools/lib/p07_mix_repair.mjs`
- `build/tools/p07_allocate.mjs`
- `build/tools/lib/p07_editorial_check.mjs`
- `build/tools/lib/p12_critic_defect.mjs`
- `build/tools/test_w770_intent_selection.mjs`
- `build/tools/test_p03_visual_plan_identity.mjs` (updated its legacy-cache fixture to supply valid V2 rows)

The W751d catalog builder, qualification modules, index, and qualification records were not edited. No shared gate registry files were edited.

## Shared-file rows for a follow-up governance order

| Shared file | Rows to add |
| --- | --- |
| `build/tools/lib/gate_file_tiers.mjs` | Classify `build/config/treatment_editorial_intents.json` with the production editorial policy files; classify `build/tools/lib/treatment_editorial_intents.mjs` and `build/tools/lib/p07_editorial_check.mjs` with protected P03/P07 logic; register `build/tools/test_w770_intent_selection.mjs` in the P03/P07 test tier. The existing P03 identity test already has a tier entry. |
| `build/config/affected_tests.json` | Map P03 planning to `test_w770_intent_selection.mjs` and `test_p03_visual_plan_identity.mjs`; P04 query/demand/coverage paths to W770 and `test_p04_variant_admission.mjs`; fallback ladder to W770 and `test_w512_fallback_ladder.mjs`; P07 allocator, overlay, and mix paths to W770 plus their focused P07/rhythm/compliance tests; P12 critic defects to W770 and the existing P12/rhythm test. Add direct rows for the new map/check modules and W770 test. |
| `build/config/rule_registry.json` | Add an intent-first shot-selection rule enforced by V2 plan validation, per-option P04 coverage, P07 intent and base-overlay pairing validators, comparable-band mix repair, the one-shot independent re-decision helper, P12 defect validation, and `test_w770_intent_selection.mjs`. |

These rows are listed here because the order forbids editing those shared files.

## Verification

- `node build/tools/test_w770_intent_selection.mjs` — PASS.
- `node build/tools/test_p07_base_allocation.mjs` — PASS.
- `node build/tools/test_p07_overlay.mjs` — PASS.
- `node build/tools/test_p07_mix_repair.mjs` — PASS.
- `node build/tools/test_p04_variant_admission.mjs` — PASS.
- `node build/tools/test_p03_visual_plan_identity.mjs` — PASS after updating its V2 cache fixture.
- `node build/tools/test_w763_edit_rhythm.mjs` — PASS.
- `node build/tools/test_w766b_compliance_integration.mjs` — PASS.
- `node build/tools/test_p08_gap_resolution.mjs` — PASS.
- Syntax checks for all modified JavaScript modules and the W770 test — PASS.
- `npm run test:affected -- --base HEAD` — FAIL (360 passed, 6 failed of 366 selected). The suite output confirmed `test_w770_intent_selection.mjs`, `test_w763_edit_rhythm.mjs`, and `test_w766b_compliance_integration.mjs` passed. The visible failure tail included `test_w358_p00_p03_real.mjs` (`CAPABILITY_UNAVAILABLE`), `test_w593_lineage_incremental.mjs` (`ETIMEDOUT`), and `test_w698b_benchmark_binding.mjs` (no qualified catalog treatment). The tool truncated the complete six-failure list. Three pool-only failures passed isolated reruns; several trace/input races and incomplete-cache notices were reported during the batch.

The W770 acceptance test covers a sourced newspaper quote ranking its document option first and P04 searching/reporting it; accepted document treatment, rejected unexplained footage override, an explained footage override, and footage-plus-document pairing; out-of-band mix-repair refusal with a reason; unchanged P08 ladder order; one review and one re-decision; unmapped qualified treatment reporting; and the P12 stronger-option defect.
