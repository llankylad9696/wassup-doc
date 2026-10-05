Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W376.astra.md

Implement order W376 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W376.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W376/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W376-READY-TO-SHIP: yes|no`.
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
Title: Repair four baseline fixture boundaries without claiming media readiness
max_output_tokens: 5000
final_response_reserve_tokens: 1750

Implement the exact W376 schematic and only its Files allowlist in the assigned isolated worktree. You are the already-dispatched receiving worker: implement directly; NEVER invoke lane_build, lane.sh, lane_retry or another agent. No architecture choices or production source edits.

Read effective packet identity/current order summary only; do not print archived packet history. Baseline evidence: plan/orders/W375/baseline-tests.json and named .tmp/readiness-baseline logs in the director checkout, read-only if needed. W374 owns the separate policy-schema failure; W376 must not modify that test/schema.

Run exact Acceptance commands with TEMP/TMP/TMPDIR set before Node starts to this worktree's absolute .tmp/test-runtime. Preserve genuine rejection and provenance checks. Explicit injected synthetic native capability is allowed only inside the named test, never production registration or a claim of installed audio observation. No .env/credentials, live provider/model/production calls, paid spend, gate weakening, provider removal, episode hardcodes, source edits outside allowlist, commit, push or main checkout mutation. Report host test-execution denial or new unlisted failures rather than bypassing them.

Final strict compact JSON includes actual model/effort/usage or unavailable, changedPaths, named acceptance results, evidence hashes, blockers, nextAction and W376-READY-TO-SHIP: yes|no. Reserve at least 1750 tokens for final. Director integrates; P12 capability remains independently blocked.
