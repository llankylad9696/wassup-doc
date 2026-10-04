Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W360B.astra.md

Implement order W360B exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W360B.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W360B/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W360B-READY-TO-SHIP: yes|no`.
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
[1] node --test engine/tests/provider_adapters_w253a.test.mjs :: ✖ Commons Agency searches the planned subject anchor instead of narrative filler (102.8519ms)   Error [CandidateNormalizationError]: nonempty provider response normalized to zero CandidateV2 records     code: 'PROVIDER_SHAPE_ERROR',     details: { providerId: 'commons-agency', quarantined: [ [Object] ] },     providerId: 'commons-agency'   } 
[0] node --test build/tools/test_channel_profile_cli.mjs :: ℹ pass 1 ℹ fail 0 ℹ cancelled 0 ℹ skipped 0 ℹ todo 0 ℹ duration_ms 438.3389 
[0] node --test engine/tests/youtube_excerpt_pool_pipeline.test.mjs :: ℹ pass 1 ℹ fail 0 ℹ cancelled 0 ℹ skipped 0 ℹ todo 0 ℹ duration_ms 7815.6349 
[0] node --test build/tools/test_capability_registry.mjs :: ℹ pass 1 ℹ fail 0 ℹ cancelled 0 ℹ skipped 0 ℹ todo 0 ℹ duration_ms 170.5576 
[0] node build/tools/test_architecture_regressions.mjs :: TQP ARCHITECTURE REGRESSION PASS: P00-P13 map/package/gate bijection, supervisor-owned startup and recovery, typed receipt validation, and no selectable legacy stage routes verified. 
[0] node build/tools/test_execution_blueprint.mjs :: production blueprint: PASS (P00-P13 map, gates, registry and package routes) 
[0] node build/tools/test_rule_registry.mjs :: test_rule_registry: PASS (128 rules; 15 AGENTS HARD RULE declarations; all config files tiered) 
[0] node build/tools/test_production_model_routes.mjs :: PASS production route guard scans task, fallback, creative, worker orchestration, and supervisor policy models; Astra and Sol fixtures are rejected 
[0] node build/tools/check_undefined_identifiers.mjs :: undefined-identifier scan: 1021 engine source files checked undefined-identifier scan: PASS 

## Original order (context)
# W360B
See plan/orders/W270/SCHEMATICS/W360B.astra.md
