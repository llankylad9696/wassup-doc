# Next step

Current phase: EP002 Phase 3.5 canary, completed through S11 and stopped at S12.

The S12 failure exposed a protected-engine defect: provider preflight could report PASS while
every relevant provider was offline. The bounded schema-v4 collective-coverage and S12 recovery
repair is implemented and regression-tested. It must be committed and then explicitly reapproved
by the user before any gated production command can run.

Required sequence:

1. Commit only the intentional protected repair and its regression tests/state reconciliation.
2. User runs the exact `--reapprove-gates` command supplied in the handoff from an interactive
   terminal with `PRODUCTION_AGENT=user`.
3. Resume with `npm.cmd run autopilot -- --watch` and monitor the canonical EP002 job, journal,
   provider preflight, and candidate progress through the next real boundary.

Do not manually edit `job.json`, `episode_cursor.json`, `stage_journal.json`, or the preflight
stamp. Do not rerun the unchanged failed S12 command outside the supervisor.

Owner: Codex for the commit; user for gate reapproval; persistent supervisor afterward.
