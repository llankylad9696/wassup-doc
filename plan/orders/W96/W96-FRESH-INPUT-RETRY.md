# Work order W96-FRESH-INPUT-RETRY — a new input state may retry a stage after its budget is spent (bounded)

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna. Work ONLY in `.worktrees/W96` (junctions: never delete through them). Do not edit the main checkout or ..\channels\*.

## Authorization
Continuity satisfied — proceed. Authorized (work_orders id "W96-FRESH-INPUT-RETRY" in the main checkout's .codex/control-packet.json, copied here; active EP001 delegation with protected-engineering-repair; architecture amendment .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260925_ARCHITECTURE_99ba175.json). User (verbatim): "You are the architecht with full authority to change anything ... I should be able to 'set and forget'". Protected edits authorized; never re-pin. No commits; do not edit the control packet. Offline only.

## Problem
`reopenInputChangedFailure` (build/tools/lib/autopilot_supervisor.mjs) retries an input-config / generic-exit failure at most `maxRetriesPerStageEpisode` (1) times per adopted engine release (`inputChangeRetriesUsed`). A data fix made after that retry (Video 1 S06: the channel's claim ledger was corrected twice tonight) cannot reopen the stage until an unrelated engine release ships.

## Change (policy decision by the director)
After the budget is spent, a failure whose CURRENT input fingerprint has never been tried for that stage (not present as `to` in `state.inputChangeRetryHistory` rows for the stage) earns one retry; the same fingerprint never retries twice; at most `MAX_DISTINCT_INPUT_RETRIES = 6` distinct fingerprints per stage per episode (export the constant). Everything else unchanged (class rules, prefixes, legacy path, creative/policy classes never reopen).

Implement at the `if (usedRetries >= retryLimit) return null;` check. Update the tests that encode the old strict rule so they express the new one precisely (build/tools/test_stage_input_fingerprint.mjs "exhausted retryLimit keeps a changed failure terminal"; build/tools/test_failure_policy.mjs "input/config class cannot retry more than once per stage and episode"): an already-tried fingerprint stays terminal; a never-tried fingerprint retries once; the cap holds. `node --check`; run test_stage_input_fingerprint, test_failure_policy, test_autopilot_supervisor, test_architecture_regressions.

## Final message (<120 words)
Change, tests, results.
