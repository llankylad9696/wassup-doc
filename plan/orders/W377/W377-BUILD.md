Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W377.astra.md

Implement order W377 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W377.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W377/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W377-READY-TO-SHIP: yes|no`.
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
Title: Correct read-only watcher selection and P lifecycle termination
max_output_tokens: 5000
final_response_reserve_tokens: 1750

Implement exactly the W377 schematic in the assigned isolated worktree, only its Files allowlist. You are the already-dispatched receiving worker; implement directly and NEVER invoke lane_build, lane.sh, lane_retry or another agent. No architecture choices. Read effective packet identity/current order summary only.

Preserve production authority: reuse resolvePipelineBoundary, never invoke supervisor completion/dispatch or mutate jobs, receipts, cursors, leases, retries, release state or gate evidence. No first-job guessing, S-log completion, blind restart, episode hardcodes, live watcher/provider/model calls, paid spend, credentials/.env, provider removal, git checkout/commit/push or main-state writes. Do not touch ship_release or its historical invalidation option.

Run exact Acceptance plus Bash syntax with TEMP/TMP/TMPDIR in this worktree's absolute .tmp/test-runtime. All watcher tests use deterministic fixtures/injected clock; no production invocation. Report unlisted failures or host denial rather than widening scope.

Return compact JSON with actual model/effort/usage or unavailable, changedPaths, named tests, hashes, blockers, nextAction and W377-READY-TO-SHIP: yes|no. Reserve1750 tokens for final. Director owns integration and any later real watch invocation.
