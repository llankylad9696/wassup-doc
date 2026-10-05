Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W371.astra.md

Implement order W371 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W371.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W371/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W371-READY-TO-SHIP: yes|no`.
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
Title: User-approved option A bounded-response admission for subscription Luna production
Source revision: be9add85233e4b83b6fea38d6225c5a4cdb61bbf
max_output_tokens: 6000
final_response_reserve_tokens: 2100

## Verbatim user approval (2026-10-05)

As for point 1 lets go with option A

Approval quote SHA-256 (UTF-8, no trailing newline): a15a1e98a5d82e6bfdf91e96ef09a43b9f31d83d16c34cbd6b30ca1e3b919645

This selects option A in handoff update 12: subscription transports may use a
distinct bounded-response contract with an explicit maximum-length instruction,
Codex --output-schema, and post-validation rejecting truncated, oversized, or
invalid JSON. It does not qualify a CLI as supporting native output reservation.

## Scope

Astra designs the exact schematic at plan/orders/W270/SCHEMATICS/W371.astra.md.
Every implementation path must appear under Files:, every change must be exact,
and Acceptance: must contain named node --test commands. Include all affected
schemas, callers, validators and fixture changes. Luna makes no design decisions.
Preserve the native-reservation path and all unrelated gates. Fail closed on
missing, invalid, stale, unsupported or mismatched evidence. Port proven existing
S-system behavior where it applies. No fabricated measurement or qualification.

The DIRECTOR invokes bash plan/tools/lane_build.sh W371 codex after the
schematic is complete and committed. The receiving Luna worker is ALREADY inside
that authorized lane. It implements the schematic directly in its assigned
worktree. NEVER run lane_build, lane.sh, lane_retry, or another agent from inside
the worker. This clarifies the schematic's routing paragraph; it does not change
any implementation decision. Read the effective packet identity through its
reader and print only the identity comparison, not archived packet history.
The director performs acceptance and live
zero-cost checks. No production or provider calls from the design/implementation
worker. Only the director may patch and execute the existing EP001 scratch canary
after integration. Production progression and release follow the user's ordered
request and plan/HANDOFF_CODEX_20261004.md.

Zero paid spend. No Agent.Space use or top-up. Never edit .env, print secrets,
remove providers, weaken other gates, use git checkout in main, push or publish.
Every HyperFrames render uses --gpu; no blind retries. If treatment qualification
inputs change, requalify and refresh the engine-owned profile projection.

Report strict compact JSON with requested/returned model and effort, protocol,
authority mode, request/response IDs or unavailable, actual usage or unavailable,
completion, changed paths, test results, evidence hashes, blockers and next action.
End the design report with W371-SCHEMATIC-COMPLETE: yes only when exact and complete.
