# W323 retired tests

Tests below are retained only as historical references under `build/tools/legacy/` or `engine/tests/legacy/`. Their safety assertions are represented by the current P00-P13 supervisor and routing acceptance tests.

| Test | Reason | Current P coverage |
|---|---|---|
| `build/tools/test_all_treatment_qualification.mjs` | obsolete qualification index assertions | `build/tools/test_p_supervisor.mjs; build/tools/test_production_routing.mjs` |
| `build/tools/test_catalog_adopted_qualification.mjs` | obsolete catalog qualification binding | `build/tools/test_p_supervisor.mjs; build/tools/test_production_routing.mjs` |
| `build/tools/test_channel_doctor.mjs` | legacy thirty-step doctor contract replaced by P00-P13 supervisor readiness | `build/tools/test_p_supervisor.mjs` |
| `build/tools/test_common_error.mjs` | legacy S-stage error envelope fields are no longer production contract | `build/tools/test_p_supervisor.mjs` |
| `build/tools/test_creative_routing.mjs` | legacy S-stage creative workflow routing | `build/tools/test_production_routing.mjs` |
| `build/tools/test_current_production_docs.mjs` | documentation assertions target retired S-stage map | `build/tools/test_production_routing.mjs` |
| `build/tools/test_engine_gate.mjs` | legacy S03 gate expectation | `build/tools/test_p_supervisor.mjs` |
| `build/tools/test_engine_release_train.mjs` | legacy release-train gate flow | `build/tools/test_production_routing.mjs` |
| `build/tools/test_expectation_provenance.mjs` | legacy S08 expectation provenance | `build/tools/test_production_routing.mjs` |
| `build/tools/test_failure_policy.mjs` | legacy S-stage failure emitter inventory | `build/tools/test_p_supervisor.mjs` |
| `build/tools/test_gemini_live_client.mjs` | legacy live Gemini client shape | `build/tools/test_production_routing.mjs` |
| `build/tools/test_language_portability.mjs` | legacy S05 language route | `build/tools/test_production_routing.mjs` |
| `build/tools/test_llm_cost.mjs` | legacy cost fixture route | `build/tools/test_p_supervisor.mjs` |
| `build/tools/test_maintenance_daily.mjs` | legacy S08 maintenance route | `build/tools/test_production_routing.mjs` |
| `build/tools/test_media_preflight_freshness.mjs` | legacy S08 preflight freshness | `build/tools/test_production_routing.mjs` |
| `build/tools/test_opencode_bridge_sidecar.mjs` | retired sidecar bridge route | `build/tools/test_production_routing.mjs` |
| `build/tools/test_resume_anytime_w156.mjs` | legacy S-stage resume schema | `build/tools/test_p_supervisor.mjs` |
| `build/tools/test_s06_authoring.mjs` | retired S06 authoring stage | `build/tools/test_production_routing.mjs` |
| `build/tools/test_s14_batch_integrity.mjs` | retired S14 batch-integrity route | `build/tools/test_p_supervisor.mjs` |
| `build/tools/test_semantic_frame_cache_entrypoint.mjs` | legacy extraction wrapper pin | `build/tools/test_production_routing.mjs` |
| `build/tools/test_shared_rename_retry.mjs` | legacy shared rename helper route | `build/tools/test_p_supervisor.mjs` |
| `build/tools/test_sot_voice_isolation.mjs` | legacy SOT voice environment check | `build/tools/test_production_routing.mjs` |
| `build/tools/test_staleness_reconciliation.mjs` | legacy S-stage staleness reason | `build/tools/test_p_supervisor.mjs` |
| `build/tools/test_startup_reconcile.mjs` | legacy startup reconciliation assertions superseded by supervisor admission | `build/tools/test_p_supervisor.mjs` |
| `build/tools/test_subject_tracking.mjs` | legacy S-stage tracking contract | `build/tools/test_production_routing.mjs` |
| `build/tools/test_supervisor_probe_candidate.mjs` | legacy S09-S30 probe revision | `build/tools/test_p_supervisor.mjs` |
| `build/tools/test_treatment_fixture_render.mjs` | GPU fixture render belongs to qualification workflow outside hardening suite | `build/tools/test_production_routing.mjs` |
| `build/tools/test_treatment_qualification.mjs` | legacy treatment fixture evidence shape | `build/tools/test_production_routing.mjs` |
| `build/tools/test_w23_cv.mjs` | legacy computer-vision environment check | `build/tools/test_production_routing.mjs` |
| `build/tools/test_w260_integration.mjs` | legacy integration inventory contract | `build/tools/test_production_routing.mjs` |
| `build/tools/test_w29_vis.mjs` | legacy enhancement environment check | `build/tools/test_production_routing.mjs` |
| `build/tools/test_w82_leases.mjs` | legacy lease fixture route | `build/tools/test_p_supervisor.mjs` |
| `build/tools/test_wassupdoc_autonomous.mjs` | legacy autonomous S-stage workflow | `build/tools/test_p_supervisor.mjs` |
| `build/tools/test_work_orders.mjs` | legacy work-order schema fixture; supervisor work units are covered by P supervisor tests | `build/tools/test_p_supervisor.mjs` |
| `engine/tests/test_history_sourcing_invalidation.mjs` | retired S12 history invalidation behavior | `build/tools/test_production_routing.mjs` |
| `engine/tests/test_pipeline_e2e_fixture.mjs` | retired S08-S30 producer chain | `build/tools/test_production_routing.mjs` |
| `engine/tests/test_s15_review_resume.mjs` | retired S15 review resume behavior | `build/tools/test_p_supervisor.mjs` |
