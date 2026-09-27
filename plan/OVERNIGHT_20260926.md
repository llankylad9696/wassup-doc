# Overnight plan — 2026-09-26 → Monday 2026-09-28 (director: Claude Opus 5.5)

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
