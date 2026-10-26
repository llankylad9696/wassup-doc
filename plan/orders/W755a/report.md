# W755a implementation report

## Pre-edit production-path inventory

These references were recorded before source edits. The P-stage entry points are `p07_allocate.mjs`, `p08_gap_resolution.mjs`, `p10_lock_compile.mjs`, `p11_render_chapters.mjs`, and `p12_delivery.mjs`; their static dependency closure was searched for card offers, classification, and rendering.

| File and line | Current path |
| --- | --- |
| `build/tools/p07_base_allocation.mjs:496` | Editorial allocation instructions permit evidence-card parameters as a designed candidate. |
| `build/tools/p07_base_allocation.mjs:506` | Long third-party-run originality instructions name an evidence card. |
| `build/tools/lib/visual_fill_priority.mjs:15` | Evidence card is the fifth visual-fill rung. |
| `build/tools/lib/visual_fill_priority.mjs:20,36` | Evidence card is treated as a generic media treatment and classified as a fill. |
| `build/tools/lib/visual_fill_priority.mjs:53-54,123-178` | Policy validation and census enforce the card cap and consecutive-card rule. |
| `build/tools/lib/media_role_policy.mjs:300-313,341,358,385,439` | Visual-mix target resolution, offer accounting, and assessment retain card-cap accounting. |
| `build/tools/lib/image_treatment.mjs:46` | Evidence-card assignment is accepted as an image treatment. |
| `build/tools/lib/p_chapter_audit.mjs:70` | Chapter audit treats evidence-card as a readable treatment requiring visible text. |
| `build/tools/lib/scene_bindings.mjs:176-178` | Legacy scene bindings pass evidence-card claim/source fields to renderers. |
| `build/tools/lib/p_render_adapters.mjs:157,174` | P11 dynamically loads each selected treatment renderer; the card renderer is registered in the treatment config below. |
| `build/config/treatment_registry.json:294-320` | Evidence-card is registered as an enabled production treatment with an `evidence_card.mjs` renderer. |
| `build/tools/lib/p08_image_work_orders.mjs:4-46` | P08 forwards selected generated residuals to the transparent-image work-order adapter; bindings are required. |
| `build/tools/p08_gap_resolution.mjs:150-175,237-270,339,383-385` | P08 fallback selection, generated-residual eligibility/accounting, and work-order synchronization. |

`build/tools/lib/evidence_card.mjs` also has legacy callers outside the P00-P13 path (`author_media_plan_generic_impl.mjs`, `resolve_review_gaps.mjs`, `media_census.mjs`, `validate_media_plan.mjs`, `treatment_ladder_identity.mjs`, `render_treatment_fixture.mjs`, and `gen.mjs`). Those are retained S-stage adapters and fixtures; the file is not presumed removable until the P-stage renderer and offer paths are disconnected and the wiring census is rerun.

## Existing tests with card-rung assertions

Pre-edit search found `test_visual_fill_priority.mjs`, `test_media_role_policy.mjs`, `test_channel_visual_targets.mjs`, `test_p07_base_allocation.mjs`, and `test_evidence_card.mjs`. `test_p08_gap_resolution.mjs` and `test_w753e_collection.mjs` cover the existing P08 generated-residual path and will be extended by the new W755a test rather than having their legacy transparent-image assertions removed.

## Shared-file changes requested by the order

The work order forbids edits to `build/tools/lib/gate_file_tiers.mjs`, `build/config/affected_tests.json`, and `build/config/rule_registry.json`. Their current rows, proposed rows, and the amended `visual-fill-priority-is-gated-at-census` statement will be recorded here after the implementation inventory is finalized.

