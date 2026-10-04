Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W367.astra.md

Implement order W367 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W367.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W367/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W367-READY-TO-SHIP: yes|no`.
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
Title: Fix the 11 suite failures after W363-W366 (one exact Luna schematic)

Write only plan/orders/W270/SCHEMATICS/W367.astra.md (lane_build format: "Files:" block one path per line ending at a
blank line, EVERY file to change; "Acceptance:" only `node --test <file>` lines, including all 11 tests below) and your
report. Failure output: plan/orders/W367/failures.txt (director run of the full suite on main after W366 merged and
treatment qualification evidence was committed in 3020026). Failing tests:
test_candidate_checks, test_channel_profile_cli, test_designed_scene_qualification, test_gemini_routing,
test_inventory_summary, test_maps_globe_treatments, test_p04_discovery_routing, test_p03_p06_pipeline,
test_p12_p13_pipeline, test_w22c_providers, test_channel_init_portability (all build/tools/).
Likely causes are contract changes from W365 (CandidateV2 transferRecipe, PChapterAuditV1 findings), W366 (route label
geometry), W364/W366 qualification evidence (tests expecting old statuses), and W360 provider rules. For each failure,
decide whether the CODE or the TEST is wrong against the merged design (cite the W36x schematic), and write the exact
change. Never weaken a gate or an assertion's intent; never edit qualification evidence; tests must make no network calls.
Luna gets exact edits only. End with `W367-SCHEMATIC-COMPLETE: yes`.
