Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W376.astra.md
Title: Repair four baseline fixture boundaries without claiming media readiness
max_output_tokens: 5000
final_response_reserve_tokens: 1750

Implement the exact W376 schematic and only its Files allowlist in the assigned isolated worktree. You are the already-dispatched receiving worker: implement directly; NEVER invoke lane_build, lane.sh, lane_retry or another agent. No architecture choices or production source edits.

Read effective packet identity/current order summary only; do not print archived packet history. Baseline evidence: plan/orders/W375/baseline-tests.json and named .tmp/readiness-baseline logs in the director checkout, read-only if needed. W374 owns the separate policy-schema failure; W376 must not modify that test/schema.

Run exact Acceptance commands with TEMP/TMP/TMPDIR set before Node starts to this worktree's absolute .tmp/test-runtime. Preserve genuine rejection and provenance checks. Explicit injected synthetic native capability is allowed only inside the named test, never production registration or a claim of installed audio observation. No .env/credentials, live provider/model/production calls, paid spend, gate weakening, provider removal, episode hardcodes, source edits outside allowlist, commit, push or main checkout mutation. Report host test-execution denial or new unlisted failures rather than bypassing them.

Final strict compact JSON includes actual model/effort/usage or unavailable, changedPaths, named acceptance results, evidence hashes, blockers, nextAction and W376-READY-TO-SHIP: yes|no. Reserve at least 1750 tokens for final. Director integrates; P12 capability remains independently blocked.
