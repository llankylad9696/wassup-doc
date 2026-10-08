Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W424.astra.md

Implement order W424 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W424.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W424/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W424-READY-TO-SHIP: yes|no`.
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
[1] node --test plan/tools/test_shadow_stage_run.mjs ::  ✖ failing tests:  test at plan\tools\test_shadow_stage_run.mjs:1:1 ✖ plan\tools\test_shadow_stage_run.mjs (49414.0628ms)   'test failed' 
[1] node --test plan/tools/test_stale_state.mjs ::  ✖ failing tests:  test at plan\tools\test_stale_state.mjs:1:1 ✖ plan\tools\test_stale_state.mjs (3443.5891ms)   'test failed' 
[1] node --test build/tools/test_engine_release_train.mjs ::  ✖ failing tests:  test at build\tools\test_engine_release_train.mjs:1:1 ✖ build\tools\test_engine_release_train.mjs (96.4426ms)   'test failed' 
[1] node build/tools/check_undefined_identifiers.mjs :: undefined-identifier scan: 1110 engine source files checked build/tools/lib/autopilot_supervisor.mjs:7697:144: identifier routeHealthHash undefined-identifier scan: FAIL (1 finding) 
- test_shadow_stage_run: synthetic S13 shadow stage exits 1 'without diagnostic output' (expected passed).
- test_stale_state: 'ignored and untracked evidence is archived before worktree removal' is false.
- test_engine_release_train.mjs imports build/engine_release.mjs, which does not exist (the module is build/tools/engine_release.mjs).
- autopilot_supervisor.mjs:7697 uses undefined identifier routeHealthHash.

## Original order (context)
