# Work order W195-LIVE-NO-PROGRESS — the live supervisor "succeeds" at S08/S09 actions that never run the real stage, then trips no-progress-limit

Worker: gpt-6-luna. Work ONLY in `.worktrees/W195` (fresh at current HEAD). ORDER = W195. No real provider calls (block egress; stub providers). Never write the live channel; copy its CURRENT non-media state (job, work orders, journal, cursor, adopted release marker, gate manifest/pins, channel_profile, build/*.json, assets/history/_review/*.json) into `.worktrees/W195/.tmp/shadow/`.

## Live evidence (2026-10-01 ~07:30-07:50Z, engine 7e4f0aa…, adopted after W181-W192 + S08 parser fix)
- Video 1 is on the pool-first route revision ed31a8a94891: S01-S07 COMPLETED_VALID, S09-S30 invalidated.
- The supervisor claimed S08 four times; each action counted as successful but S08 never advanced (`counters.S08 = {noProgress: 4}`). Then: `{"status":"repair-required","reason":"no-progress-limit"}`, failure "successful action did not advance canonical recovery". `build/media_preflight_pass.json` was NOT rewritten, and the stdout log shows no `media:preflight:s08` invocation, so the real S08 script was not run.
- The director then ran `npm run media:preflight:s08` by hand: exit 0, "MEDIA SOURCE PREFLIGHT PASS", and resume:audit now shows S08 COMPLETED_VALID.
- The supervisor then moved to S09 and reported `{"status":"no-progress","stage":"S09"}`, again with no S09 command in the stdout log.
- Live stdout: channel build/runtime/autopilot_watch.stdout.log; stderr: autopilot_watch.stderr.log.

## Tasks
1. Reproduce on the copied state by running the real AutopilotSupervisor once (real executor, egress blocked). Trace which action it chooses for S08/S09 and what it actually executes (package script vs in-process engine stage vs recovery/refresh action), and why it reports success without running the stage. Suspects: pool-first route stage mapping (W185/W189/W190), the release-revision path, the stale-reconciliation/refresh action being mistaken for the stage action, or a W193 streaming switch.
2. Fix the class: a stage action must run the stage's declared command or workflow. "Success" must mean the stage's evidence advanced; when it does not, report the precise reason, not a generic no-progress. Reset no-progress counters when the adopted engine tree changes (as W176 did for terminal failures). Tests that would have caught both the S08 and the S09 cases.
3. Prove it: on the copied state, the supervisor runs S09 (pool-first media plan) for real, with stubbed providers, and advances, then continues through S12-S15 claimability.
4. Report the exact supported action that releases the live job from repair-required after adoption (it must be automatic on adoption of the fix: a reset on engine tree change).

## Rules
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". Never re-pin gates by hand; never weaken checks; never hand-edit job/cursor/evidence. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Tests must pass after the director commits. Acceptance: focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, `npm.cmd run test:blueprint`, defect ledger rows. End with exactly `W195-READY-TO-SHIP: yes` or `W195-READY-TO-SHIP: no`.
