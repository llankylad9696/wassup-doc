# Work order W251-FLAKY-CREATIVE-CEILING: test_creative_routing fails only under load

Worker: gpt-6-luna. Work ONLY in `.worktrees/W251` (fresh at HEAD). ORDER = W251.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W250, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Evidence (2026-10-02 16:21)
- Preship "all" suite under heavy load (5 Codex lanes running): `test_creative_routing.mjs:473` "Opus ceiling wording lifts with no calls used: false !== true" after 74 s. The same file passed in the affected-test pass minutes earlier and passes alone (twice) afterwards. It cost a 12-minute ship cycle.
- `build/tools/lib/autopilot_supervisor.mjs` `creativeCeilingLifted` wraps everything in `catch { return false; }`, so any error (timeout, git spawn, file race) silently reads as "not lifted".

## Tasks
1. Find what throws under load (reproduce by running the test with CPU saturated: e.g. 8 parallel `node -e "while(1){}"` for the duration, or the hardening runner at concurrency 8). Likely suspects: `creativeAuthorRouteRevision` (engine tree hash / git spawn with a timeout), `creativeCallsUsed`.
2. Fix the root cause (no timing sensitivity in that path). Also stop swallowing errors: unexpected errors must surface (log with the reason, and in tests fail loudly), while a genuinely unmatched message still returns false. Keep supervisor behaviour safe (a thrown error must not crash the supervisor loop; record it as a typed failure reason).
3. Test that reproduces the load condition deterministically (e.g. inject a slow/failed git spawn) and passes after the fix.

## Rules
- Never write the live channel, `.worktrees/ENG-rel`, or another lane worktree. No commits.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, `node build/tools/test_creative_routing.mjs`, `node build/tools/test_autopilot_supervisor.mjs`.
- End with exactly `W251-READY-TO-SHIP: yes` or `W251-READY-TO-SHIP: no`.
