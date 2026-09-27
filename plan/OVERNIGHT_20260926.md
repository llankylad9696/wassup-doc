# SUPERSEDED 2026-09-27 21:50 by plan/OVERNIGHT_20260927.md (kept as history). Overnight plan — 2026-09-26 → Monday 2026-09-28 (director: Claude Opus 5.5)

User mandate (verbatim, 2026-09-26 evening): "I now want to leave you working overnight and expect a report in the morning ... you have full permission ... find the best efficient way to work and proceed ... I am hoping to start getting full videos done by monday morning ... You are the architecht with full authority to change anything or upgrade anything or fix anything any permissions you need you have them. Just make sure wall clock time is as low as possible, the agent works reliably episode to episode, channel to channel, project to project after this overhaul with no issues. I should be able to 'set and forget'"

Routing (user): Codex = Luna only (gpt-6-luna, priority). Agent.Space = any tier; ASTRA is the flagship for decisions/reviews, Sol/Luna as useful; Agent.Space Luna also covers Codex quota exhaustion.

## MORNING REPORT (2026-09-27 ~07:30)
**Video 1:** S06 (script + evidence) COMPLETE 07:07 -> S07 briefing PASS -> S08 provider preflight PASS -> S09 media plan waiting on the Claude CLI login (creative author = Opus via claude-local).
**User action (only one):** open a terminal, run `claude`, then `/login`. The job then resumes by itself (credential-blocked now auto-resumes on login; wasted login-failure Opus calls were released).
**What changed overnight (all shipped, each with a regression test):**
- Channel sync overlays engine releases (no merge conflicts / stale deletes); ship_release + lane.sh run from snapshots; preship gate (30 s-3 min) + live supervisor probe before every release; release time 15 -> ~10 min (parallel affected tests).
- Luna routing: Codex subscription first (Luna-only), Agent.Space for Astra/Sol + Codex exhaustion; Agent.Space transient drops retry in a fresh session.
- Engine self-repair loop (W93): engine-defect repair orders dispatch to a Codex lane, preship, ship automatically.
- S06 now autonomous: live evidence research + verified ledger merge (W92), fixed author package contract (W97), deterministic section binding (W95), spoken-time script standards (ASR digits/spelling tolerant), validator repair re-runs bind, research merges commit themselves.
- Retry policy: new input states retry (bounded); repair-pending jobs retry on a newer release; creative-call-ceiling lifts when released.
- Integrated lane work: W87 (bug-class sweep), W89 (S07-S30 readiness fixes), W90 (10 phases), W91 (S17-S20 hardening).
**Known open items:** S09+ creative steps unproven until login; every S06 reopen re-runs research (efficiency backlog); stages S10+ not yet exercised live.

## OPERATING PROCEDURE (read first after any compaction)
1. Opus = director only. New blocker -> short order to a Codex Luna lane (plan/tools/prepare_lane_worktree.sh + plan/tools/lane.sh), I review the diff, commit in the worktree, run preship there (PRESHIP_ROOT=<wt> bash plan/tools/preship_check.sh <base>), cherry-pick, ship. Astra (Agent.Space gpt-6-astra) for independent reviews/decisions.
2. Monitor = actionable events only (failures, stage advance, ship result, lane done). Re-arm at expiry with current lane names.
3. Before ANY release: dry-check the live channel with the candidate engine (read-only: validateScriptPackage / supervisor_probe / bindDirectorStructure from the engine path, cwd = channel). Ship only when it would pass.
4. Never ship while a live creative/author step runs unless the fix is for that step; batch fixes.
5. Never run channel tools (doctor etc.) during a live step. Never edit a running bash script (ship_release.sh now self-snapshots; lane.sh does not yet).
6. Scripted edits: use the Edit tool for anything with 
, , 	, \d escapes (python heredocs corrupted files 5x tonight).
7. Don't kill processes by command-line match that includes my own shell's text.
8. Ship: nohup bash plan/tools/ship_release.sh titanic-works EP001 > .tmp/ship.log 2>&1 & (preship + probe + release ~10 min + overlay sync + adopt + autopilot restart).
9. Fix the CLASS, not the instance; after a fix, check other copies of the same rule (grep) and consolidate into one lib helper.

## Plan for the rest of the night (in order)
A. Video 1 through S06 -> S07/S08 (should be automatic now). S09+ creative steps need the Claude CLI login (USER ACTION: run `claude`, then `/login`); after login the job resumes by itself.
B. If S06/S07/S08 fail: Codex lane per blocker as above.
C. Integrate W93 (engine self-repair loop) when done: review, preship, ship.
D. Apply lane.sh self-snapshot + Agent.Space "model request could not be completed" transient when no lanes run.
E. Astra review lane: independent review of tonight's engine changes (risk scan) -> fix list to Codex.
F. Backlog: P7 audio in parallel with P5-P6 (W90 note); preship live dry-run automation; release time.
G. Morning report in this file + chat.

## Goal
1. Video 1 (Titanic Works EP001, job folder production/jobs/titanic-works-v1) through S30, delivered to videos/EP001 — no upload/publish.
2. Engine set-and-forget: episode→episode, channel→channel, project→project.

## Working method (efficiency rules)
- Fix the failure CLASS, never the instance; one-time sweeps for leftovers.
- Batch fixes per release; preship gate (plan/tools/preship_check.sh) before every release; never ship a blind 15-20 min release.
- Lanes (Codex Luna) for bulk engineering; Astra (Agent.Space) for independent review/decisions; Opus for architecture + creative direction.
- Never edit a running bash script (lane.sh, ship_release.sh). Queue edits in "Pending edits" below.
- Keep this file current; it is the resume point after context compaction.

## Pending edits (apply when safe)
(none)

## Refinement backlog (after Video 1, in priority order)
1. Autonomous repair loop: supervisor dispatches engine-defect repair orders (dispatchAutomaticRepair exists, never called) to a Codex Luna lane, lane fixes in a worktree, preship + release + adopt run unattended. This is the core of set-and-forget.
2. Integrate W90 (10 phases) + audio in parallel with P5-P6.
3. Astra review route for creative/QA decisions in the supervisor (flagship per user).
4. Preship live check: run the candidate engine's `autopilot.mjs --dry-run` against the live channel and print the job decision (would have caught the idle repair-pending miss before a 10-min release).
5. Release time: stress suite only when stress paths change (already), consider running critical+all concurrently.

## State log
- 21:01 release 11d9893 (W91 + Agent.Space transient retry) shipping; 2b16983 (Codex-direct Luna route) queued for the next release.
- S06: queries+research complete; script author re-runs after the release.
- Lanes running: W89 (S07-S30 readiness walk), W90 (30 stages -> 10 phases).

- 21:19 release c7b2b16 (W91, Agent.Space transient retry) adopted via overlay sync.
- 21:20 preship blocked the next release in 33 s (supervisor test assumed the dead Codex Router) -- fixed; the gate works.
- 21:22 my concurrent channel:doctor run was charged to the S06 worker (scope violation) -> diagnostics excluded from worker scope; lesson: don't run channel tools during a live step anyway.
- Release speed: affected-tests phase now parallel (was 6 min serial).
- Channel doctor: all S01-S30 PASS statically.

- 21:35 release d4655c6 adopted (Codex-direct Luna, parallel affected tests: release 9.6 min vs 15).
- 21:36 S06 parked in blocked-engine-defect-repair-pending forever (queue 'pending', no dispatcher) -> fix: newer release retries a pending repair once. Shipping 66edd19.

- 21:51 still idle: claim filter carried a 3rd copy of the repair rule -> one exported rule; shipping fa2b26d.

- 22:05 still idle: adoptedEngineRelease compared channel-owned protected pins -> engine-owned only (3f6b8c7 shipping). Added isClaimable() + supervisor_probe.mjs (probe says claimable=true with candidate engine).

- 22:30 BLOCKER for S09+: Claude CLI not logged in (no credentials after the 09-23 wipe). Creative-author route (Opus via claude-local) cannot run. Creative pin not weakened; credential-blocked now resumes automatically once the user logs in (fingerprint includes credential store). USER ACTION: run `claude` then `/login` in a terminal.
- Astra (Agent.Space gpt-6-astra) verified working; Codex gpt-6-luna verified working.

- 22:43 S06 resumed via the repair-retry path (release 84c6e14). Holding releases while S06 authors; 75ee008 (login fingerprint) batched.

- 22:55 W90 (10 phases) integrated: 1 trivial conflict, preship 28/28, probe claimable, Video 1 resolves P3/S06 -> P4. In main as 9a6d572; ships after S06 completes (with 75ee008).

- 22:46 S06 author (now on Codex Luna) refused: research:evidence is query-plan-only (no retrieval), 2 claims unresolved. Director researched: C57 (Reclamation table 2022 low 1,040.50 ft) + C58 (Reclamation 2026 shortage release, CAP impacts, SNWA) added to channel ledger (23d40c4).
- 22:50 W92-LIVE-RESEARCH dispatched (Codex Luna): real evidence retrieval + verified ledger merge for every episode.
- 22:50 shipping W90 + login fingerprint + probe (9a6d572..).

- 22:57 S06 author COMPLETED on Codex Luna (package written). script:bind failed: literal EP### in the npm script became the episode -> fixed (793fc65) + regression forbidding literal EP### in any package-script command.
- 23:00 dry validation of the live package with engine code: re-hook gap metric used beat starts (80.2 s) vs spoken 74.0 s -> spoken-time metric from the S05 transcript (lib/asr_timing.mjs); ending tease recognized from the spoken next-episode cue. Live package now passes everything except the manifest that bind writes. Shipping dae6c01.

- 23:20 user flagged Opus usage: switched to outsourcing (blocker -> Codex lane; quiet monitor; Astra for reviews). W93 AUTO-REPAIR (self-repair loop), W94 (integrate W89, 28 conflicts), W95 (S06 section starts deterministic) dispatched on Codex.
- 23:21 S06 bind: author omitted section starts ('8 headings but 0 section starts') -> W95.
- 23:30 W92 live research integrated (2 small fixes; preship 40/40) into main d42586d; ships with W95.

- 00:14 S06 merge failed: my C58 lacked the S66 cross-reference -> ledger fixed (channel 29ada8b); S06 could not reopen (input-change budget used for that engine) until a new release.
- 03:10 W93 self-repair loop integrated (blueprint literal fixed; preship 38/38); shipping 6b29d86 (also reopens S06).
- 03:20 lane.sh: snapshot exec, Codex-first for Luna, transient pattern (smoke test: codex-subscription OK). Pending-edits list cleared.

- 03:10-05:50 S06 blocker chain, each fixed at the class: W93 self-repair loop shipped (dispatcher moved into engine lib; guard: no engine imports from plan/); ledger reciprocity repaired; W96 fresh-fingerprint retry (+ my fix: its cap blocked every reopen); research merge accepts ledger tier/source conventions + numeric confidence; merge commits its ledger changes (dirty channel blocked sync); validator repair re-runs bind before re-validating; director-verified C66 (IBWC Minute 334).
- Live research works end to end on Video 1 (verified new claims automatically).
- BACKLOG (probe): supervisor_probe evaluates repair-pending jobs against the CURRENT adopted release, so it falsely reports 'would stay idle' when the candidate release is exactly what un-parks them (SHIP_ALLOW_IDLE=1 used 09:05). Simulate the candidate engine hash.
- BACKLOG (efficiency): every S06 reopen re-runs queries + live research + author (~10 min, non-deterministic new errors). Reuse completed research steps when their inputs are unchanged.

- 06:00-07:07 S06 final blockers: author invented a new beats schema each run -> W97 S06 package contract (schema + example as author inputs; moved to build/contracts); section titles ignore heading numbering; ASR timing matches digits/spelling variants, payoff + re-hooks timed on spoken anchors in order; preship now always runs schema + failure-taxonomy checks.
- 07:07 S06 COMPLETE (validation-only pass on the existing package). Video 1 now at S07.

## Morning report checklist
Video 1 stage reached + artifacts; releases shipped; classes fixed; lanes integrated; open risks; what the user must do (if anything).

- 09:25 S09 still parked after 4c9e076: repair lane had gone report-invalid (repair-source-stale, director shipped first) and that status was not retry-eligible. Fix 0093639: report-invalid/blocked lanes also earn the one post-release retry. Shipping. Claude CLI credentials still absent, so S09 will next show credential-blocked until the user runs `claude` then `/login`.
- 09:55 Second root cause: supervisor read the adopted release from the ENGINE root (adoption is a channel fact), so repair-pending jobs were never claimable. Fix shipped as release d1eb0ea. User logged in to Claude CLI 09:31. S09 claimed 09:55:57 and running.
- 10:05 S09 failed: claude CLI has no --max-tokens (fixed 6915320, env CLAUDE_CODE_MAX_OUTPUT_TOKENS). User asked about S09 cost: raw inputs ~900 KB (~225k tokens) into Opus, output cap 4000 (truncation). User decision (verbatim): "okay lets use ASTRA this time round". W99 lane dispatched: per-task creative route allowlist (Opus | Astra), S09 on Astra, trimmed inputs (<60 KB), bigger output cap. Ship after W99 integrates (S09 held until then).
- Backlog: unknown CLI option is classified episode-repairable; should be engine-defect (claude-cli-error unmapped in failure_policy).
- 10:47 W99 shipped (b900ef9): S09 on Astra, inputs ~900 KB to ~62 KB. S09 then hit the lane's 60 KiB hard stop (real prompt 62 KB); replaced by a 256 KiB tripwire (engine-defect). Shipping. Also: ship probe crash on pre-sync config is now reported, not a silent abort.
- Lesson: when an order gives a size "target", say explicitly it is not a runtime gate.
- 11:15 S09 blocked-human-review "3/3 creative calls": all three were CLI --max-tokens rejections (never reached a model). Released them (channel journal), added claude-cli-usage class (engine-defect, auto-released). Release failed on flaky test_startup_reconcile: root cause = credential fingerprint used token-file mtime/size, which live Claude sessions refresh; now presence only. Ceiling never lifted because W99 changed the message wording ("creative calls"); regex accepts both. All shipping together.
- 11:55 S09 on Astra failed: client timeout 120 s x 2 (241 s, 0 tokens). Timeout now scales with output budget (16k: ~15 min). User (verbatim): "okay its fine just use opus 5.5 as conservatively as possible" -> S09 back on Opus with W99 trimmed inputs (~62 KB) and 16k output cap; one call per attempt. Shipping.
- 12:45 S09 crash-looped under the Opus release: stale one-shot retry markers (creativeBudgetRetry, adoptedRepairRetry; their generations all terminal) outranked the live input-change generation once its pending marker was cleared ("retry cause already produced a terminal order"). Fix: spent causes skipped; newest live ledgered generation resumed. Shipping.
- User approved pool-first media design for Video 2+ (verbatim: "yes thats fine lets build for video 2 this way"). W100 design lane dispatched (plan/design/POOL_FIRST_STORYBOARD.md); Astra review next, then W101+ build lanes. Video 1 stays on current flow.

## OPERATING RULE (user, 2026-09-27, verbatim): "everything that can be worked on at the same time to bring us to completion should be" / "there should be no stale things or leftovers from previous runs or even the prototype all should be clean and smooth"
- Never fix live-job blockers one release at a time while nothing else runs. Keep lanes busy on everything parallelizable; batch fixes into fewer releases.
- 13:10 dispatched in parallel: W111 dry-run S09–S16, W112 dry-run S17–S22, W113 dry-run S23–S30 (offline fixtures seeded from Video 1, fix every defect before the live job reaches it), W114 stale-state sweeper + candidate-engine probe, plus W100 Astra design review. Integrate as a batch -> one release.
- Leftover worktrees (.worktrees/W32..W99, *int, TW-val*) are integrated; W114 reports; remove via safe route only (junctions inside).
- 13:10 S09 blocked 3/3 again: all three counted calls were Astra attempts killed by the old 120 s x2 client timeout (engine defect, fixed). Released them (reason agent-space-client-timeout-engine-defect) so S09 gets its single Opus call. Cap unchanged.
- 13:15 S09 Opus call SUCCEEDED (14.7k output tokens, end_turn) but was discarded: usageLimitError scanned successful stdout ("usage"/"capacity"/"rate" in Hoover Dam text). Fixed (error results only) + test. Reply saved .tmp/evidence/s09_opus_discarded_20260927T1111Z.json. Job deferred-rate-limit until 12:11Z; retry after release.
- 13:30 Docs audit: ~50 root/docs md, most July-Aug prototype era; stale AGENTS.md routing made W100 revise lane refuse. W116 dispatched (canonical set + archive/docs/2026-09-27 via git mv). Rule: canonical docs updated in the same commit as behaviour changes.
- 14:02 W111/W112 refused before work citing stale governance (Opus-fallback attestation, strict-JSON output contract in AGENTS.md/packet). Re-dispatched with explicit director authority paragraph. W116 must remove those governance rules from AGENTS.md (verify at integration). W100 revise done: simpler path + parallel DAG (W101 -> W102/W103/W104-A parallel ...).
- 14:25 S09 Opus intent authored OK (14.2k tokens, saved build/media_plan_creative_intent.json). media:plan:author then failed: entity_manifest cumulative drift check false positive + findCue US/UK spelling miss. Both fixed (all 50 beats align on Video 1). Shipping.
- 14:35 W114 sweeper done -> committed on main, preship running; ship batched with next release. W113 blocked (mode route refuses in worktree: gate drift) but found real Video 1 blocker: itemless documentary beats rejected by readItemStructure (post-storyboard). W117 dispatched: itemless support + S23-S30 dry run via test-harness fixtures (never the mode route). If W111/W112 hit the same gate refusal, redo them the same way. W114 inventory: 59 engine + 60 channel prototype candidates, 29 worktrees -> director review.
- 14:50 S09 author OK on cached Opus reply; bind-intent rejected 2 thin beats (Opus terse under output pressure). W118 dispatched: shared minimums in prompt, reuse artifact + 1 targeted repair call for failing beats only, 25-beat chunks, bind failure reopens author.
- 15:00 User: fixes must future-proof the whole system. W119 dispatched: permanent S01-S30 two-channel fixture e2e in release suites, preship requires a test with engine code changes, docs/DEFECT_LEDGER.md seeded from this log.
- 15:15 User gets Modal emails: 'video_vision_reviewer.vision_api repeatedly failing to start'. Not referenced anywhere in engine, channels, env or config (no modal CLI/token locally). Orphan cloud app from the prototype; user to stop it in the Modal dashboard. Engine video review uses Gemini via llm_routing.
- 15:25 W114 shipped (31b1ff9; sweep 247 inspected, 0 cleaned). W117 integrated (+core hash re-pin; dropped live-repo test). W118 integrated; batch W117+W118 preship+ship running. Expected Video 1 S09: reuse Opus artifact, 1 repair call for 2 beats, bind. Backlog: ship log prints the full sweep JSON (100 KB) - summarize.
- 15:40 Opus cache: CLI caches automatically, but default context added ~48k cache-write tokens per call (tools, MCP servers, settings, CLAUDE.md/memory) vs ~2.6k lean. Lean flags + direct claude.exe + cache-aware usage committed; ships next batch. Ledger previously under-reported Opus input (2 tokens).
- 15:55 HARD RULE (user): lean Opus in dev and production. AGENTS.md rule + architecture guard test (cedcfac) + memory. W116 docs rewrite must keep this rule at integration.
- 15:40 W117+W118 release blocked: protected S27/S28 mapper tests (fixtures predate W117 stricter contracts); preship missed them. Reverted W117 on main (51be5d0, 6c82811); shipping W118+lean Opus now. W120 re-lands W117 with fixtures fixed + preship runs stage-matched engine tests.
- 16:00 W112 done (S17 adapter slug, S21 final.json promotion, S22 pacing/native scenes/transcript/cue/itemless) 21 tests. W111 partial (dup S09 cue fixes + S09 input binding + S15 reviewer inputs; S10-S16 unrun - gate). W119 done (e2e S01-S30 two fixture channels 150 s; preship test rule; DEFECT_LEDGER 20 rows) - depends on itemless. PLAN: when W120 + W115 finish, one integration lane merges W112, W111(new parts), W120, W119, W115, W116 docs onto main; full protected suites + e2e; one release.
- 16:20 W115/W116/W119/W120/W112/W111 done. W121 (S09 plan validate: plan-phase visual metrics from planned shots + claim text from research ledger) running. W122 integration lane dispatched (merge 6 lanes onto main; critical+all+e2e green) -> one release; W121 on top.
- 17:20 W121 done (S09 plan-phase pacing from planned allocations; claim text via research ledger; Video 1 fixture validates 470 rungs/235 allocations). Integration committed (6f87438 + 7e7c2c8 + ce3c1e9): guard scans tracked files only; tracked .engineering-repair archived. Combined release preship+ship running. Untracked prototype leftovers in engine checkout (.engineering-repair/, artifacts/astra, build/task_cache, retired-channel recovery files, root status files) -> careful cleanup lane next (junction-aware). Root doc pointer stubs -> remove after references updated.
- 17:55 Release blocked twice at engine:release (protected suites: W117 fixtures; archived .engineering-repair script still read by S15 test). Fixed + preship now runs the CRITICAL suite and tests naming deleted/renamed files. W123 done: 128 untracked leftover roots (51,842 files) moved to archive/untracked-leftovers-2026-09-27 in main checkout, 0 junctions; 25 root doc stubs removed in W123 worktree (integrate next). Combined release re-running.
- 18:25 Release aec3344 passed all suites but ADOPTION refused: critical test_architecture_regressions failed in the channel (guard scanned the channel's 678 stale director-only plan/ files). Guard now engine-owned paths only (committed). Autopilot STOPPED until next adoption. Channel plan/ (678 prototype order files) -> cleanup lane after release. Running the critical suite inside the channel before re-shipping.
- 18:55 S09 still failed after fc0dd73: validator ran on the reused 16:11 plan; author repair found nothing to change and the supervisor never re-ran the fixed planner. Fix: re-run producers since author + re-validate when the author repair changes nothing (test added). Shipping.
- 19:05 S09 COMPLETE (16:59Z); Video 1 now at S10. Channel plan/ (678 prototype files) archived to research/_archive/prototype-plan-2026-09-27 (channel-owned; archive/ is engine-owned in channels). Backlog: declare a proper channel-owned archive path in engine_tree_policy.
- 19:15 HARD RULE (user): no local media library; fetch per episode, purge at close; only small assets (SFX) persist. W124 dispatched (media_library writes bytes today). Channel plan/ archive broke gate-pinned plan/tools/lane.sh -> restored (4bd26f3) with plan/orders/auto.
- 19:25 S12 failed: capability_lease git ls-files ENOBUFS (51,842 untracked leftover files under archive/untracked-leftovers not gitignored). Fixed: maxBuffer 256 MB + gitignore. Shipping.
- 19:35 User: rules documented but not enforced; stages still failing; efficiency/bloat. Dispatched W125 (rule registry + enforcement + guard), W126 (shadow-run S12-S30 on a copy of real Video 1 state; reusable plan/tools/shadow_run.mjs), W127 (Astra efficiency/bloat/release-cycle review).
- 19:45 S12 blocked by '.engineering-repair/' nested-repo shell (W123 left .git+build/runtime; 52 MB). No links; moved to archive/untracked-leftovers (ignored). Backlog: engine fingerprint / capability lease must skip nested repos and ignored dirs by class, not crash.
- 19:55 S12 history:candidates refused a fresh PASS preflight: degraded non-essential 'loc' had status skipped, consumer required fail. Fixed. Release retry (previous release killed test_worker_orchestration by timeout under CPU contention from 5-6 lanes; passes alone in 1 s). Backlog: release runner should reserve CPU / lanes defer heavy suites during a release.
- 20:00 S12-fix release built; sync blocked by a 3 s-old dead-owner stage_journal.json.lock (killed at autopilot stop; sweeper needs 30 s). Removed (owner PID dead). Ship now waits/sweeps before sync. Re-running ship (reuses release tag).
- 20:10 Adoption refused: test_creative_routing (and 5 other tests) read plan/orders W23/W37/W48/W63 fixtures from the channel; restored those 4 in channel (53330db). Backlog: move them into engine build/fixtures and repoint tests. Channel critical 37/37 pass.
- 20:20 User asked how HyperFrames treatments are chosen (S21 Opus author from a strategy/policy-filtered ranked shortlist of 391 items, verified generic items, independent review). Gap: image treatment (cutouts/depth/parallax) not wired into production -> all stills push/blur. W128 dispatched.
- 20:25 User: make everything premium, including gaps they haven't named. W129 Astra premium-gap audit dispatched -> ranked gaps -> Luna build lanes.
- 20:30 User: Astra identifies only; director (Opus) decides adopt/design per gap + adds own ideas; decisions recorded in plan/design/PREMIUM_DECISIONS.md before any build lane.
- 20:35 W124 done (metadata-only library, small-asset allow-list 5 MiB/100 MiB, S30 + sweeper purge, AGENTS rule). Held for batch with W125/W126/W128 (one release).
- 20:40 S12 sourcing live: 48/470 items in 30 min (concurrency 6, 80 candidates/item) -> ~2-2.5 h projected. Not retuning blind mid-run (rate limits); measurement handed to W127; decision in next batch.
- 20:55 W128 done (S18 still-image treatment: eligibility, cutout/depth QA, storyboard availability, binder layer check, W124 transient class). Batch pending: W124, W128 (+W125, W126 when done) via integration lane -> one release.
- 21:00 W125 done (95-rule registry, enforcement added), W126 done (shadow run reached S30; fixed S10 empty inventory + S13/S18 470->235 allocation adapter; plan/tools/shadow_run.mjs). W130 integration lane dispatched (W126 urgent before live S13).
- 21:15 Director decisions written (plan/design/PREMIUM_DECISIONS.md, 9265c00). Build lanes W131-W136 dispatched in parallel.
- 21:20 USER: thumbnails/titles strictly from proven competitor outliers (no reinvention); rest of decisions approved ('I fully agree with 100%'). Decision + W133 addendum written; verify at W133 review, follow-up lane if missed.
- 21:30 W130 green (shadow S12->S30, e2e, 39 critical, 128 affected, rule registry) -> committed f807910; preship+ship running (S13 fix must precede live S13).
- 21:45 Preship caught test_rule_registry walking ignored archive files; now tracked-only. Class: tests that walk the disk instead of git ls-files -> sweep in W136/next batch.

## SECOND OVERNIGHT (2026-09-27 night) — user mandate (verbatim)
"ok i am going to leave you to work now overnight again ... You still have full authority but remember to keep things efficient as fast as possible, keep wall clock down and implement any upgrades or fixes that will make the engine work better and reliably for future videos. Ill leave the rest of the run and its decisions to you. I will read you report in the morning. If someohow you finish episode 1 you can start work on episode 2 however I want opus 5.5 to write the script draft and edift and finalisation no need to involve sol but you can ask ASTRA to also review if you want to but you should be main scripter from here on out unless I say otherwise"
Plan: (1) Video 1 S12->S30 (shadow_run after each release ahead of the live job); (2) integrate W131-W136 in batches via an integration lane, one release per batch; (3) EP2: Opus authors script (verify S06 route first), Astra review optional; (4) morning report at the top of this file.
Clarification (user, verbatim): "i just meant no sol for the script you can still route to astra sol and luna through agent space and STRICTLY LUNA ONLY through codex".
