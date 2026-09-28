# Overnight plan: 2026-09-27 night to Monday 2026-09-28 morning (director: Claude Opus 5.5)

This file replaces plan/OVERNIGHT_20260926.md, which is kept as history. Read this file first after any compaction or restart.

## MORNING REPORT (2026-09-28, draft 05:55 — updated at the end)
**Video 1:** stuck at S14 since 00:35 by two chained engine defects, both now fixed as classes:
1. S14's relevance refresh rewrote S12's candidates.json, which staled S12 and routed to *paid* re-sourcing (blocked; no money spent). Fix W139: S12 semantic identity sidecar + structured stale-cause codes.
2. That block used a failure classification missing from the taxonomy, so the job became "blocked-unknown", never claimable, even after the fix. Fix W141: every emitted classification must be registered (source-scan guard), and unknown blocks re-evaluate once per new release. Ship probe on the candidate engine: `claimable=true`.

**Honest miss:** the director sat idle 01:19–02:02 (lanes finished, nothing woke me). New standing rule: never end a turn without a background task that re-invokes me. A first release attempt was also wasted (~2 h) because 5 lanes ran during it and the all-tests suite timed out; it was killed. Releases now run on a quiet machine, and W140 adds a release marker that throttles heavy suites.

**Shipped/merged into one release (e94cad6):** W138 (W131 final QA + delivery, W132 audio, W133 proven-winner packaging, W134 visual, W135 motion, W136 efficiency, W137 shadow_run/drain/migrations), W139, W140 hygiene, W141, and the pool-first build for Video 2: W101 interface, W102 coverage projection, W103 metadata-only library (S16 no longer keeps candidate bytes: no-local-media rule), W104-A/B/C/D identity/preflight/harvest/catalog adapters, W105 pool index + shortlist, W110-A shadow telemetry. Every pool lane proved legacy (Video 1) identities unchanged; pool-first stays unselectable until the cutover gate.

**Other:** proven outlier packaging patterns installed in the channel (3 measured outliers, 6.8x–59.4x, hash-bound to research). 48 stale worktrees retired (patches saved in archive/worktree-patches-20260928). EP2 script route confirmed: Opus draft/revise, Astra critique.

**Needs you:** (1) approve a parser devDependency (acorn or typescript, npm download) for an undefined-identifier guard (the class behind last night's `exactMode` crash); (2) stop the Modal app `video_vision_reviewer` in the Modal dashboard (orphan prototype emailing errors).

## USER MANDATE (verbatim, 2026-09-27)
"ok i am going to leave you to work now overnight again obviously todays goals are different to last nights. You still have full authority but remember to keep things efficient as fast as possible, keep wall clock down and implement any upgrades or fixes that will make the engine work better and reliably for future videos. Ill leave the rest of the run and its decisions to you. I will read you report in the morning. If someohow you finish episode 1 you can start work on episode 2 however I want opus 5.5 to write the script draft and edift and finalisation no need to involve sol but you can ask ASTRA to also review if you want to but you should be main scripter from here on out unless I say otherwise"
Clarification (verbatim): "i just meant no sol for the script you can still route to astra sol and luna through agent space and STRICTLY LUNA ONLY through codex"

## STANDING RULES (all set by the user; also in AGENTS.md or memory)
- Routing: lanes only via plan/tools/lane.sh. Codex = Luna only. Agent.Space = Astra, Sol or Luna. Astra is the flagship reviewer. Scripts are written by Opus (draft, edit, final); Astra review is optional; no Sol for scripts.
- HARD RULE, lean Opus: every Claude call goes through claude_local_client with CLAUDE_LEAN_ARGS. Reuse artifacts and repair only the failing parts. The director delegates bulk work to lanes.
- HARD RULE, no local media library: fetch per episode and purge at S30. Only small assets (SFX etc., ≤5 MiB per file, ≤100 MiB total) persist.
- Every hard rule is enforced in code and listed in build/config/rule_registry.json (test_rule_registry). A rule that exists only in docs is a defect.
- Premium mandate: find and fix quality gaps proactively. Astra identifies; the director decides (plan/design/PREMIUM_DECISIONS.md) before any build lane starts. Thumbnails, titles and metadata copy proven competitor outlier patterns.
- Parallel everything that can run in parallel. Batch fixes into one release. Keep no stale leftovers. Canonical docs change in the same commit as the behaviour they describe.
- Every live failure leaves a class fix, a regression test (preship enforces this; `[no-test: reason]` only for pure config or orchestration) and a row in docs/DEFECT_LEDGER.md.
- Voice: AI33 `elevenlabs_csPujZH2YrfFvthjB8ed` (en-GB), never changed. Numbers in narration are always words. Image models: only gpt-image-2.5-flare and gpt-image-2. HyperFrames renders always pass --gpu. No push, publish or upload. Never print secrets. Never delete outside the repos.

## OPERATING PROCEDURE
1. Fix: order to a Luna lane (prepare_lane_worktree.sh + lane.sh). Lanes cannot commit (the sandbox blocks the git index), so the director commits the lane's work in its worktree, cherry-picks it to main, runs preship, then ships.
2. Integration of several lanes: one integration lane (W122/W130 pattern). Acceptance: `node plan/tools/shadow_run.mjs titanic-works <stage>` reaches S30, engine/tests/test_pipeline_e2e_fixture.mjs passes, every CRITICAL test passes, all affected tests pass, and test_rule_registry passes.
3. Before every release: `PRESHIP_ROOT=$PWD bash plan/tools/preship_check.sh`. It runs the affected tests, the CRITICAL suite, tests naming deleted or moved files, and stage-matched engine tests, and it enforces the test requirement.
4. Ship: `SHIP_ALLOW_IDLE=1 bash plan/tools/ship_release.sh titanic-works EP001`. A plan/-only change reuses the release tag. The ship waits out and sweeps dead-owner locks before syncing.
5. After adoption: run shadow_run from the job's current stage, ahead of the live job. Fix what it finds before the job reaches it.
6. If adoption fails a CRITICAL test in the channel: reproduce by running that test in the channel (the release is already overlaid), fix, and re-ship the reused tag.
7. Monitors report actionable events only. Stop duplicate monitors.
8. Never edit a running bash script. Use the Edit tool for escaped text. Check junctions before moving directories. Don't move gate-pinned files (check build/gate_manifest.json first).
9. Machine contention: the release test suites time out when 5 or more lanes run heavy tests. Space releases away from lane test phases where possible.

## STATE (2026-09-27 ~21:50)
- Video 1 (production/jobs/titanic-works-v1, EP001): S01–S11 complete. S12 sourcing is live, started 17:52Z. Measured 48 of 470 items in 30 minutes; projected about 2–2.5 hours. It checkpoints (assets/history/_review/candidate_checkpoint.json).
- Shipping now: the W130 integration (W124 no-local-media, W125 rule registry, W126 S10/S13/S18 fixes + shadow_run, W128 image treatment) plus the test_rule_registry tracked-files fix. The S13 470→235 allocation adapter must be live before S12 finishes.
- Build lanes running: W131 delivery + final QA; W132 audio premium; W133 packaging (with the proven-winner addendum; verify it was implemented); W134 visual quality; W135 motion/storyboard; W136 efficiency (canonical test plan, hotfix fast path, P7 parallel, S06 step invalidation, S12 adaptive depth + per-provider concurrency).
- Pool-first design for Video 2+ is approved with Astra's changes. Design: .worktrees/W100/plan/design/POOL_FIRST_STORYBOARD.md, not yet committed to main. Build order: W101 → (W102, W103, W104-A) → …
- Watchdog scheduled task `tqp-overnight-watchdog-0927`: 00:15, 02:15, 04:15, 06:15.

## QUEUE FOR TONIGHT (in order)
A. Confirm the W130 release is adopted. Run shadow_run from S12. Watch S12 finish, then S13 onward.
B. As W131–W136 finish: review each report against PREMIUM_DECISIONS.md (check W133 implemented proven-winner packaging), then run one integration lane per batch and ship one release. Prioritise W136 (release speed, S12 efficiency) and W131 (final QA) because they affect Video 1 tonight.
C. Commit the pool-first design doc to main (plan/design). Start W101 (flow selector) and then the parallel W102/W103/W104-A lanes if capacity allows.
D. Video 1 stages S13–S30: shadow-run ahead of the job each release; fix blockers as a class.
E. If Video 1 closes S30: start Episode 2. Opus authors the script (first check that the S06 author route is the lean Opus creative route; switch it if it isn't). Astra review is optional.
F. Morning report (top of this file) and a summary in chat.

## BACKLOG (after tonight's queue)
- Move the four plan/orders fixtures read by tests (W23/W37/W48/W63) into engine build/fixtures and repoint the tests. Then drop those files from the channel.
- Declare a channel-owned archive path in engine_tree_policy (archive/ is engine-owned inside channels).
- Engine fingerprint and capability lease: skip nested repos and ignored directories by class.
- The ship log prints the full sweep JSON (100 KB); print a summary instead.
- The release runner should reserve CPU or have lanes defer heavy suites during a release.
- Leftover worktrees in .worktrees/ (W32…W130): remove integrated ones through a junction-safe route.
- Modal app `video_vision_reviewer` (a prototype orphan emailing errors): the user stops it in the Modal dashboard. The modal pip package is unused.

## STATE LOG
(append below: time, event, action)
- 22:20 W130 release d978ac6 built (148 preship, all suites). Sync refused active ownership: S12 history:candidates (PID 28892) still running as an orphan after autopilot stop -> correct refusal. Waiting for it to finish, then ship (reused tag). Backlog: stop_autopilot leaves child stage processes running; ship must wait for or drain active stage owners.
- 22:55 S12 COMPLETE (candidates.json 22:30). W130 release 67c8ce5 adoption REFUSED by W125's new exact-user-statement rule: the live delegation record (2026-09-25) kept the verbatim statement in 'reason' only. Migrated verbatim text into userStatement + sha (delegation + media-review transmission); no authority changed. Class defect: W125 changed a live-record schema without a migration -> backlog: schema changes to runtime records must ship a migration + test. Re-shipping (reused tag).
- 23:00 Adopted 67c8ce5 (22:50); live S13 started. shadow_run only supports fromStage S12 -> running from S12; W137 dispatched (general shadow_run, drain-before-stop ship, runtime-record migrations).
- 23:05 shadow_run cannot start at S13 (tool limited to S12) -> blocked on W137; live S13 watched directly.
- 23:10 S13 passed; S14 history:strips crashed: ReferenceError exactMode (prototype branch never defined). Removed dead branch; shipping. Class: undefined identifiers invisible to node --check -> needs a parser devDependency (acorn/eslint-scope or typescript) = npm download -> ASK USER in morning report.
- 23:59 S14 stuck repair-required: resolver treated AUTO-tier gate drift (fetch_history_media.mjs from the S14 fix) as ENGINE_GATE; nothing gated ever ran to self-repin -> deadlock. Fixed (AUTO-only drift = ready; HARDCODED still blocks) + test. Shipping. W131-W137 all finished -> integration batch next.
- 00:05 W131-W137 snapshotted; W138 integration lane dispatched (acceptance: shadow S14->S30, e2e, critical, affected, registry).
- 00:15 Resolver-fix ship died silently at sync (exit 255, wrapper); re-ran with reused tag -> a607861 adopted 00:14. Watching S14. Backlog: ship should be resumable/idempotent after an abrupt exit (it was: reuse worked).
- 00:35 BLOCKED: S14 strips' relevance refresh rewrote candidates.json (batchHash unchanged) -> S12 journal binding stale -> keyword 'stale' routed to paid candidate-source-refresh -> blocked. No paid call made. W139 dispatched (sidecar/semantic binding + structured cause codes + live recovery proof).
- 02:05 DIRECTOR STALL 01:19-02:02: W138 (01:05) and W139 (01:19) both finished while no director turn was active and nothing was queued to wake it -> ~45 min idle. Class fix: the director never ends a turn without a background task (lane/preship/ship/monitor) that re-invokes it. Committed both, cherry-picked (6825fdd W139, 5f8c124 W138; import conflict resolved), preship running. Pool-first design committed (cf9d72f). Lanes live: W101 (pool-flow interface), W140 (engine hygiene backlog).
- 02:10 Preship blocked: test_channel_init_portability timed out in the shared pool (94 s alone). Class fix: worktree/channel-building tests are git-heavy (serial lane) + source-scan guard. Retired 48 stale worktrees (patches in archive/worktree-patches-20260928) - including ENG-rel by mistake -> ship now self-creates ENG-rel; retire tool refuses it.
- 02:30 Preship PASS (78). Shipping W138+W139. Packaging patterns installed in channel (eaa2c32). W101 done + cherry-picked (c8562f9). Dispatched W102, W103, W104A (legacy-identity-unchanged proof required). W140 running.
- 03:20 Ship probe: Video 1 still "would stay idle" on the candidate engine: stop("stale-reconciliation-provider-budget") is not in failure_policy.json -> blocked-unknown-failure-classification, never claimable. W141 dispatched (register + emitted-classification guard + re-evaluate unknown blocks once per new release). Ship preship took 50 min under lane contention (W140 marker fixes). W104A done (committed in worktree), W140 done (waits for ship to finish: it edits ship_release.sh).
- 05:15 Release a6fcfa2 (W138+W139) ABANDONED: suite:all hit 11 contention timeouts (5 lanes ran during it) over 60 min, then 5 stress rounds; killed. Lesson: no lanes during a release (W140 marker now enforces reduced concurrency). Pool lanes W101-W105, W104A-D, W110A all done. Main fast-forwarded to 1f52bfd = W138+W139+W140+W141+pool batch. Shipping on a quiet machine.
