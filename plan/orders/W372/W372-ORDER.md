Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W372.astra.md
Title: Safe real dependency directories for lane_build
max_output_tokens: 4000
final_response_reserve_tokens: 1400

Implement only Astra's exact W372 schematic and its Files: allowlist in
.worktrees/W372. This tooling prerequisite prevents lane_build from creating
dependency junctions in disposable worktrees before W371 admission implementation.
No design decisions, extra paths, new interfaces, unrelated cleanup or test
expectation changes. Stop for an omitted behavior or interface.

Run the named Acceptance commands. No provider requests, paid spend, Agent.Space,
production, releases, .env edits, secrets, deletions, git push, or git checkout in
main. Do not commit. The director verifies and integrates. Existing dependency
trees and links must be preserved; reject unsupported paths instead of deleting.

Use strict compact JSON reporting requested and verified returned model/effort
(otherwise unavailable), protocol, authorityMode, request/response IDs or
unavailable, actual usage or unavailable, completion, changedPaths, tests,
evidenceHashes, blockers, nextPermittedAction. Reserve at least 1400 output tokens
for the report. Finish with W372-READY-TO-SHIP: yes|no.
