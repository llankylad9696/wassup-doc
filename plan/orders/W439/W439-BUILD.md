Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W439.astra.md

Implement order W439 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W439.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W439/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W439-READY-TO-SHIP: yes|no`.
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
# W439 adaptive treatments (HARD RULE, user 2026-10-08)

Every qualified treatment that fits a beat's data and context is a candidate (derived from capability, not
hand-made per-rule lists); candidates are ranked per beat by fit plus channel style weights; a cross-episode and
within-episode novelty penalty plus a small exploration share prevent repetition and give under-used treatments
chances where they fit; profiles express preferences/bans, never exclusive lists; a fallback is only a safety net
when every ranked candidate fails render/QA, recorded with the reason.

