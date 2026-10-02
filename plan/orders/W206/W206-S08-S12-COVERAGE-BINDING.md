# Work order W206-S08-S12-COVERAGE-BINDING: S12 refuses a fresh S08 stamp with `providerFieldsOrCoverage`, which loops S08 refresh and S12 failure

Worker: gpt-6-luna. Work ONLY in `.worktrees/W206` (fresh at current HEAD). ORDER = W206. No provider calls. Never write the live channel. Read the live channel files read-only from `../channels/titanic-works`.

## Live failure (Video 1, 2026-10-01 15:27Z)
Command: `npm run history:candidates` (S12). Result:
`exit 77; preflight bindings failed: providerFieldsOrCoverage`. S08 had refreshed at 15:24Z. The supervisor then refreshes S08 again and the same failure repeats.

Code: `build/tools/fetch_history_media.mjs` lines ~650-660. Both of these are false:
- `currentBatchPreflight`
- `acquisitionPreflight`

Not the cause: in the live `build/media_preflight_pass.json` (coverageMode `acquisition-window`), all 18 providers pass, and the degraded rows (loc skipped bot-challenge; nasa-svs and youtube "no live probe adapter") are all `essential:false` and `liveProbe:false`, so the degraded condition holds. `planSha256` and `priorCandidatesSha256` are not in the failure list, so they match.

Remaining suspects:
- `JSON.stringify(preflight.coverage) === JSON.stringify(coverageBinding)`
- `coverage.ok`
- `expiresAt`

The likely cause is that S08 (`media:preflight:s08` / preflight_media_sources.mjs) computes the coverage binding differently from S12 on the pool-first route. Possible differences: key order, provider set (youtube excerpt lane, W186), query planner (W187), or flow id.

## Task
1. Reproduce on a read-only copy of the live `build/` + `assets/history/_review/` state. Print exactly which of the three conditions fails and the differing fields.
2. Fix the root cause: S08 and S12 must build the coverage binding through ONE shared function (W199 rule). Add a test that runs the real S08 binding producer and the real S12 consumer on the same pool-first plan.
3. Confirm the live copy then passes the S12 binding check with the current stamp, without re-running S08.

## Rules
- Focused tests and `node --check` only.
- Never weaken the check.
- No commits.
- Report the exact differing fields.
- End with exactly `W206-READY-TO-SHIP: yes` or `W206-READY-TO-SHIP: no`.
