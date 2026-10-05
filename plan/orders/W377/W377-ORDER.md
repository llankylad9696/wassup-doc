Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W377.astra.md
Title: Correct read-only watcher selection and P lifecycle termination
max_output_tokens: 5000
final_response_reserve_tokens: 1750

Implement exactly the W377 schematic in the assigned isolated worktree, only its Files allowlist. You are the already-dispatched receiving worker; implement directly and NEVER invoke lane_build, lane.sh, lane_retry or another agent. No architecture choices. Read effective packet identity/current order summary only.

Preserve production authority: reuse resolvePipelineBoundary, never invoke supervisor completion/dispatch or mutate jobs, receipts, cursors, leases, retries, release state or gate evidence. No first-job guessing, S-log completion, blind restart, episode hardcodes, live watcher/provider/model calls, paid spend, credentials/.env, provider removal, git checkout/commit/push or main-state writes. Do not touch ship_release or its historical invalidation option.

Run exact Acceptance plus Bash syntax with TEMP/TMP/TMPDIR in this worktree's absolute .tmp/test-runtime. All watcher tests use deterministic fixtures/injected clock; no production invocation. Report unlisted failures or host denial rather than widening scope.

Return compact JSON with actual model/effort/usage or unavailable, changedPaths, named tests, hashes, blockers, nextAction and W377-READY-TO-SHIP: yes|no. Reserve1750 tokens for final. Director owns integration and any later real watch invocation.
