# Work order W201-S10-S30-LIVE-STATE-SWEEP: fix S10's missing rights-snapshot producer, then clear every remaining S10-S30 blocker on the copied live state in one pass

Worker: gpt-6-luna. Work ONLY in `.worktrees/W201` (fresh at current HEAD). ORDER = W201. Block egress and stub providers; make no provider calls. Never write the live channel. Copy its CURRENT state, including the S09 outputs the live job just produced, into `.worktrees/W201/.tmp/shadow/`.

## Evidence
The live job titanic-works-v1 completed S09 (pool-first media plan). S10 then failed nonretryable: `media:library exit 1`. Running `npm.cmd run media:library` in the channel gives:
`Error: pool-first S10 requires a current library rights snapshot` (build/tools/media_library_census.mjs:100).
`MEDIA_LIBRARY_RIGHTS_SNAPSHOT_FILE = build/media_library/rights_snapshot.json` (lib/media_library_contract.mjs). No engine tool writes this file, so only fixtures supply it (make_fixture_episode.mjs). The W190/W194 shadows passed for that reason.

## Tasks
1. **S10 rights snapshot.** Give the pool-first S10 a real, supported producer for the rights snapshot. Either S10 builds a hash-bound, current-rights snapshot from the library index (an empty or absent library gives a valid empty snapshot; the No-local-media-library rule means the library is normally empty or metadata-only), or a declared earlier step produces it. Bind it with the existing identity and freshness rules (`rightsMaxAgeHours`). Producer and consumer use one contract (W199 rule).
2. **Shadow sweep.** Run the real S10 through S30 package commands, as the supervisor runs them, on the copied live state using `plan/tools/real_command_dryrun.mjs` / `shadow_run.mjs`. Stub provider egress and use placeholder media where bytes are needed. Each time a stage fails, fix the root cause generically, then continue to the next stage. Do not stop at the first failure. The goal: every stage from S10 to S30 completes on the shadow.
3. **Fixture blindness.** Make fixture-supplied files visible as a class. The shadow/dry-run tools must flag any file a stage consumes that no declared stage produces (use the EXECUTION_MAP producer/consumer declarations), so no future stage can depend on a file that only a fixture creates. Add a static or contract test for this.
4. **Report.** Report every blocker found and fixed, as a table: stage, error, root cause, fix.

## Rules
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". Never re-pin gates by hand. Never weaken checks or quality floors. Never hand-edit records. No hardcoded episode ids. Do the work yourself; never re-dispatch. No commits. Do not edit the control packet or plan/OVERNIGHT_*.md. W200 (S09 creative budget + W103 fixture) runs in parallel; avoid its files and note any overlap. Acceptance: focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, `npm.cmd run test:blueprint`, the full S10-S30 shadow run passing, defect ledger rows. End with exactly `W201-READY-TO-SHIP: yes` or `W201-READY-TO-SHIP: no`.
