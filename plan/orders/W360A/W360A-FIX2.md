Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W360A.astra.md

Implement order W360A exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W360A.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W360A/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W360A-READY-TO-SHIP: yes|no`.
Repo governance (failed W305/W285 before): every NEW build/config/*.json and every new test named by a package
script must be registered in exactly one tier in build/tools/lib/gate_integrity.mjs, and every new config file needs
a configCoverage entry plus a config-governance-<name> rule in build/config/rule_registry.json (copy the shape of
config-governance-supervisor-side-lane; its validator enforcement must point at the module that reads the file).
NEW tests you write use the fixture-episode helpers (build/tools/lib/fixture_episode.mjs), never a literal EP### id;
never rewrite identities in existing tests.
STRICT SCOPE: change ONLY the files listed on the schematic Files: lines; any other changed file fails verification.
Do not change test expectations, fixtures, pinned hashes, assertions, package scripts, routes or docs unless the
schematic names that exact change. Do not tidy or "improve" anything else. Follow the instructions literally.

## Failures from the director run (fix these)
auto_tier_targets: added 0
[0] node --test build/tools/test_provider_contract_schema.mjs :: ℹ pass 1 ℹ fail 0 ℹ cancelled 0 ℹ skipped 0 ℹ todo 0 ℹ duration_ms 237.9329 
[0] node --test build/tools/test_provider_probe_receipt.mjs :: ℹ pass 1 ℹ fail 0 ℹ cancelled 0 ℹ skipped 0 ℹ todo 0 ℹ duration_ms 223.5802 
[0] node --test build/tools/test_w360_provider_qualification.mjs :: ℹ pass 1 ℹ fail 0 ℹ cancelled 0 ℹ skipped 0 ℹ todo 0 ℹ duration_ms 71.6503 
[0] node --test build/tools/test_w360_provider_probe_adapters.mjs :: ℹ pass 1 ℹ fail 0 ℹ cancelled 0 ℹ skipped 0 ℹ todo 0 ℹ duration_ms 273.5278 
[1] node --test build/tools/test_w360_committed_provider_eligibility.mjs ::  ✖ failing tests:  test at build\tools\test_w360_committed_provider_eligibility.mjs:1:1 ✖ build\tools\test_w360_committed_provider_eligibility.mjs (199.4571ms)   'test failed' 
[0] node --test build/tools/test_p04_discovery_routing.mjs :: ℹ pass 1 ℹ fail 0 ℹ cancelled 0 ℹ skipped 0 ℹ todo 0 ℹ duration_ms 344.4807 
[0] node --test build/tools/test_p04_frontier.mjs :: ℹ pass 1 ℹ fail 0 ℹ cancelled 0 ℹ skipped 0 ℹ todo 0 ℹ duration_ms 486.4934 
[0] node --test build/tools/test_candidate_checks.mjs :: ℹ pass 1 ℹ fail 0 ℹ cancelled 0 ℹ skipped 0 ℹ todo 0 ℹ duration_ms 77.9677 
[1] node build/tools/test_architecture_regressions.mjs :: - openverse: undocumented query-length limit must make the route ineligible - usgs-3dep: undocumented query-length limit must make the route ineligible - nasa-svs: undocumented query-length limit must make the route ineligible - nasa: undocumented query-length limit must make the route ineligible  Node.js v24.16.0 
[0] node build/tools/test_execution_blueprint.mjs :: production blueprint: PASS (P00-P13 map, gates, registry and package routes) 
[0] node build/tools/test_rule_registry.mjs :: test_rule_registry: PASS (128 rules; 15 AGENTS HARD RULE declarations; all config files tiered) 
[0] node build/tools/test_production_model_routes.mjs :: PASS production route guard scans task, fallback, creative, worker orchestration, and supervisor policy models; Astra and Sol fixtures are rejected 
[1] node build/tools/check_undefined_identifiers.mjs :: undefined-identifier scan: 1025 engine source files checked build/tools/lib/provider_clients.mjs:999:333: identifier request undefined-identifier scan: FAIL (1 finding) 

## Original order (context)
# W360A
See plan/orders/W270/SCHEMATICS/W360A.astra.md
