Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W309A.astra.md

Implement order W309A exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W309A.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W309A/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W309A-READY-TO-SHIP: yes|no`.
Repo governance (failed W305/W285 before): every NEW build/config/*.json and every new test named by a package
script must be registered in exactly one tier in build/tools/lib/gate_integrity.mjs, and every new config file needs
a configCoverage entry plus a config-governance-<name> rule in build/config/rule_registry.json (copy the shape of
config-governance-supervisor-side-lane; its validator enforcement must point at the module that reads the file).
Tests must use the fixture-episode helpers (build/tools/lib/fixture_episode.mjs), never a literal EP### id.

## Failures from the director run (fix these)
[0] build/tools/test_narration_alignment.mjs :: PASS narration alignment validation, retained S05 adapter, and timing-source checks 
[0] build/tools/test_p_pipeline_migration.mjs :: P pipeline migration tests passed 
[0] build/tools/test_p_retained_boundary.mjs :: P retained boundary contract tests passed 
[0] build/tools/test_p_stage_runtime.mjs :: P stage runtime tests passed 
[0] build/tools/test_production_model_routes.mjs :: PASS production route guard scans task, fallback, creative, worker orchestration, and supervisor policy models; Astra and Sol fixtures are rejected 
[0] build/tools/test_run_config.mjs :: RunConfigV1 tests passed 
[0] build/tools/test_script_package.mjs :: test_script_package: PASS 
[1] build/tools/test_architecture_regressions.mjs ::   expected: undefined,   operator: 'fail',   diff: 'simple' }  Node.js v24.16.0 
[0] build/tools/test_execution_blueprint.mjs :: test_expectation_provenance: resolved visual/media/domain policy, package argv, lock scope, and S08-S30 fixture coverage passed EXECUTION BLUEPRINT TEST PASS: 10 supervised phases covering 30 ordered steps, idle cursor schema and fixture episode/map hash, episode-neutral entry files, acquisition budget, and recovery policy verified. 
[0] build/tools/test_rule_registry.mjs :: test_rule_registry: PASS (128 rules; 15 AGENTS HARD RULE declarations; all config files tiered) 
[0] build/tools/test_production_model_routes.mjs :: PASS production route guard scans task, fallback, creative, worker orchestration, and supervisor policy models; Astra and Sol fixtures are rejected 

## Original order (context)
Title: contracts, retained entry and migration
Source: plan/orders/W270/SCHEMATICS/W309.v2.astra.md section 7 W309A
