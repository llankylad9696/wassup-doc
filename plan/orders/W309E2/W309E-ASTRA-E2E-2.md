Kind: integration
Worker: gpt-6-astra
Title: W309E finish round 2: make test_autopilot_supervisor.mjs pass against the P-only supervisor

Your round-1 work is in this worktree. The director ran it outside the sandbox:
- PASS: test_production_routing (end-to-end P00-P13), test_rule_registry, test_p_stage_runtime, test_p03_p06_pipeline, test_p07_p11_pipeline, test_p12_p13_pipeline, test_architecture_regressions, test_execution_blueprint, test_production_model_routes, test_recovery_resume, audit_gate_security.
- The director changed assertion 44 to require an explicit shell:false (it is stricter than before).
- test_autopilot_supervisor.mjs now fails at line 1372 with "P execution map is malformed: (root): missing required property schemaVersion / pipelineId / production / entryStage / terminalStage ...". Supervisor tests that build legacy S-stage fixture maps now reach the P map validator.

Make build/tools/test_autopilot_supervisor.mjs pass fully:
- Where a test covers production dispatch, startup, claim or recovery, move its fixture to a valid P00-P13 pipeline map, using the same builders as test_production_routing.mjs.
- Where a test covers a legacy helper that still exists for retained-input adapters, keep it on a legacy fixture, and make sure the supervisor only treats a map as a P map when it actually is one (isPipelineMap must not misclassify).
- Never weaken a safety assertion: leases, reservations, scope, routing, launcher safety, secret redaction.
- Every changed assertion cites the W309 v2 schematic section that changed the behaviour.
Run directly: test_autopilot_supervisor (it spawns git; if the sandbox blocks it, say so and stop after static fixes), test_production_routing, test_recovery_resume, test_architecture_regressions. Do not commit. End with `W309E-READY-TO-SHIP: yes|no`.
