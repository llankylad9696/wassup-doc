Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W309E.astra.md

Implement order W309E exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W309E.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W309E/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W309E-READY-TO-SHIP: yes|no`.
Repo governance (failed W305/W285 before): every NEW build/config/*.json and every new test named by a package
script must be registered in exactly one tier in build/tools/lib/gate_integrity.mjs, and every new config file needs
a configCoverage entry plus a config-governance-<name> rule in build/config/rule_registry.json (copy the shape of
config-governance-supervisor-side-lane; its validator enforcement must point at the module that reads the file).
Tests must use the fixture-episode helpers (build/tools/lib/fixture_episode.mjs), never a literal EP### id.

## Failures from the director run (fix these)
auto_tier_targets: added 0
[0] build/tools/test_acceptance_matrix.mjs :: test_acceptance_matrix: PASS 
[0] build/tools/test_alignment_gate.mjs :: test_alignment_gate: PASS (P02 receipt boundary, P03-P12 timing gate, and legacy-stage refusal) 
[0] build/tools/test_architecture_regressions.mjs :: TQP ARCHITECTURE REGRESSION PASS: P00-P13 map/package/gate bijection, supervisor-owned startup and recovery, typed receipt validation, and no selectable legacy stage routes verified. 
[1] build/tools/test_autopilot_supervisor.mjs ::   expected: 'relinquished',   operator: 'strictEqual',   diff: 'simple' }  Node.js v24.16.0 
[1] build/tools/test_autopilot_workflow_resume_integration.mjs ::     prepareWorkflow: () => { calls.push(["legacy-preflight"]); throw new Error("P route must not inspect the legacy cursor"); },                                                                      ^  Error: P route must not inspect the legacy cursor  Node.js v24.16.0 
[0] build/tools/test_execution_blueprint.mjs :: production blueprint: PASS (P00-P13 map, gates, registry and package routes) 
[0] build/tools/test_gate_evidence.mjs :: gate evidence content-addressing and migration passed 
[0] build/tools/test_production_model_routes.mjs :: PASS production route guard scans task, fallback, creative, worker orchestration, and supervisor policy models; Astra and Sol fixtures are rejected 
[0] build/tools/test_production_routing.mjs :: test_production_routing: PASS 
[0] build/tools/test_recovery_resume.mjs :: test_recovery_resume: PASS (P00-P13 receipt frontier, no S fallback, exact invocation) 
[0] build/tools/test_stage_input_fingerprint.mjs :: test_stage_input_fingerprint: PASS (content fingerprints, changed-input retries, legacy fallback, reviewer terminal protection, and distinct retry limits) 
[0] build/tools/test_stage_timing.mjs :: test_stage_timing: PASS (heartbeat retention, per-episode bound, attempts, failures, sinks, budgets) 
[0] build/tools/test_zero_touch_delivery.mjs :: test_zero_touch_delivery: PASS (synthetic S26-S30 profile, QA, upload-master, and integrity coverage) 
[0] build/tools/test_architecture_regressions.mjs :: TQP ARCHITECTURE REGRESSION PASS: P00-P13 map/package/gate bijection, supervisor-owned startup and recovery, typed receipt validation, and no selectable legacy stage routes verified. 
[0] build/tools/test_execution_blueprint.mjs :: production blueprint: PASS (P00-P13 map, gates, registry and package routes) 
[0] build/tools/test_rule_registry.mjs :: test_rule_registry: PASS (128 rules; 15 AGENTS HARD RULE declarations; all config files tiered) 
[0] build/tools/test_production_model_routes.mjs :: PASS production route guard scans task, fallback, creative, worker orchestration, and supervisor policy models; Astra and Sol fixtures are rejected 

## Original order (context)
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
