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
