Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W374.astra.md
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
