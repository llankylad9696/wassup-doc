Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W373.astra.md
Title: Import-aware lane dependency validation
max_output_tokens: 4000
final_response_reserve_tokens: 1400

Implement only Astra's exact W373 schematic in .worktrees/W373. Every file and
change is specified there. No design decisions or scope expansion. This is the
mechanical W372 follow-up: the real preflight found installed maplibre-gl 6.11.1
exports import-only and createRequire.resolve rejects it before copying.

Preserve dependency membership, containment, link refusal, and no-delete rules.
Run named acceptance checks. If Node's sandbox cannot spawn a test child, report
that exact failure for director verification; do not weaken or skip assertions.
No provider calls, production, releases, paid spend, Agent.Space, .env edits,
secret output, deletions outside fixtures, git push, or main git checkout. Do not
commit. Director verifies and integrates before W371 lane_build.

Report strict compact JSON with actual model/effort or unavailable, usage or
unavailable, changedPaths, named tests, evidenceHashes, blockers, next action.
Reserve at least 1400 output tokens for the report.
Finish with W373-READY-TO-SHIP: yes|no.
