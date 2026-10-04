Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W368.astra.md

Implement order W368 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W368.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W368/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W368-READY-TO-SHIP: yes|no`.
Repo governance (failed W305/W285 before): every NEW build/config/*.json and every new test named by a package
script must be registered in exactly one tier in build/tools/lib/gate_integrity.mjs, and every new config file needs
a configCoverage entry plus a config-governance-<name> rule in build/config/rule_registry.json (copy the shape of
config-governance-supervisor-side-lane; its validator enforcement must point at the module that reads the file).
NEW tests you write use the fixture-episode helpers (build/tools/lib/fixture_episode.mjs), never a literal EP### id;
never rewrite identities in existing tests.
STRICT SCOPE: change ONLY the files listed on the schematic Files: lines; any other changed file fails verification.
Do not change test expectations, fixtures, pinned hashes, assertions, package scripts, routes or docs unless the
schematic names that exact change. Do not tidy or "improve" anything else. Follow the instructions literally.

## Original order (context)
Title: Amend W368 so Luna can finish it (scope omissions found by the blocked lane)

Overwrite only plan/orders/W270/SCHEMATICS/W368.astra.md and write your report.
The Luna lane was blocked. Read plan/orders/W368/W368.luna-blocked.md (Luna's report), plan/orders/W368/failures.txt (final
verification), and the draft in .worktrees/W368 (`git -C .worktrees/W368 diff main`). Missing from Files: were
build/schemas/PIndependentReviewSetV1.schema.json (routeEvidence) and the fixture tests the implementation sections
require (test_p07_base_allocation, test_p12_p13_pipeline, test_w365_candidate_recovery, test_w365_delivery_runtime,
test_w358_p00_p03_real, and any other test the change breaks). Also resolve "native Codex output reservation" and
"P12 actual-media review transport is unavailable" (decide exactly; tests must stub transport, no network).
Keep the W368 design. List EVERY file on Files:, give the exact edits, and keep the Acceptance lines complete. End with
`W368-AMEND-COMPLETE: yes`.
