Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W374.astra.md

Implement order W374 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W374.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W374/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W374-READY-TO-SHIP: yes|no`.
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
Title: Persist the approved bounded-response admission class in frozen policy
max_output_tokens: 4000
final_response_reserve_tokens: 1400

Implement Astra's exact W374 schematic, only its Files: allowlist and literal
changes, in .worktrees/W374. You are the ALREADY DISPATCHED receiving worker:
implement directly; NEVER invoke lane_build, lane.sh, lane_retry or another agent.
Read the effective packet using its reader and print only current identity/order
summary, never the full archived packet. No architecture or interface decisions.

Evidence: W371 merged 2cd79c8 and passed all named acceptance/global checks. The
first patched scratch canary stopped at P00 with PipelinePolicyV1 validation:
/productionLunaTransport/group: unexpected property "outputAdmissionClass".
Log: .tmp/canary-w371-p07.log. The new property is the user-approved option-A
contract already recorded, with verbatim quote/hash, in W371-ORDER.md.

Keep the policy schema closed and all native and bounded admission requirements.
No broad additionalProperties changes, unknown enum acceptance, gate bypass,
provider removal, production/provider calls, paid spend, Agent.Space, .env edits,
secret output, main git checkout, publishing or git push. Do not commit.
No treatment qualification input is intentionally changed by this schema repair.

Run the exact Acceptance commands; if test subprocesses get spawn EPERM, report
it for director verification. Final strict compact JSON includes actual model,
effort and usage or unavailable; changedPaths, named tests, evidence hashes,
blockers and next action. Reserve at least 1400 tokens for the final report.
Finish with W374-READY-TO-SHIP: yes|no.
