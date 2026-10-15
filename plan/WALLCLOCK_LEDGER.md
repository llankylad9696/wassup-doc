# Wall-clock ledger (W575)

Every run the director starts or watches: what, start, end, wall clock, the 5-minute check result, and the speed /
cache / saving finding. Newest at the bottom. Times SAST.

| Run | Start | End | Wall | 5-min check | Finding / action |
|---|---|---|---|---|---|
| ship 124 (W572+W573) | 21:18 | 22:11 | 53 min | n/a (before W575) | preflight 1.3 min, W287 export 1 min, preship 37 min (258 selected, 222 rerun: all on gate_integrity.mjs), engine:release 9 min, sync+adopt 4 min. Fix: W574 (lazy tier lists). |
| autopilot restart (`--restart-only`) | 22:21:35 | 22:23:27 | 1.9 min | n/a | stale-state sweeps x3 inspect 406 files each; stop step 1.8 min with no live supervisor. Candidate: skip the stop wait when no supervisor/stage owner is live. |
| P01 (rebind rerun) | 22:23 | ~22:25 | ~1 min | n/a | P_REUSE hit=13 miss=84 fresh=89. Rebind after engine change: check whether the misses are code-identity (expected) or a reuse defect. |
| P02 | ~22:25 | ~22:27 | ~1 min | n/a | P_REUSE hit=13 miss=85. Same question as P01. |
| P03 | ~22:27 | ~22:30 | ~2 min | n/a | 50/50 beats adopted from cache, 0 model calls (W572 works). |
| P04 | ~22:30 | 22:39 | ~9 min | P04_DEMAND met=463 unmet=0, 27 requests | 355 s budget spent. Declared non-reusable: replays checkpoints. Candidate: make P04 reusable when demand + provider identity unchanged. |
| W574 focused tests | 22:31 | 22:32 | ~12 s | n/a | 8 tests + audit, all PASS. |
| P05 (ship 124 code) | 22:41:38 | 23:04 (killed) | 23 min | 5 min: idle, 4x 600000 ms native timers, no sockets | 11 min idle start-up sleep (site unknown -> W577 LONG_TIMER audit); then Gemma+Luna judging (W578 off-route). Killed by hand: drain cannot stop a stage owner. |
| P04 analysis | - | - | - | CPU profile | 446 s CPU / 554 s wall: per-lookup qualification re-stat + page-variant rebuild (W576 memo). |
| ship 125 (W574-W578) | 23:05:28 | 23:34:54 | 29.5 min | 5 min: preship running, normal | preship 20 min (ship 124: 37); engine:release 4.5 min (9); adopt 2 min. Longest test test_engine_release_train 1846 s, untraceable (killed children) -> W579 journal. |
| W579 trace/reuse tests (15) | 23:37 | 23:39 | ~1.5 min | n/a | all PASS. |
| P05 (ship 125 code, Haiku live) | 23:56 | 00:36 | 40 min | 5/10/15/20 min PROGRESSING; 25-35 min WAITING_TIMER | ~85 Haiku requests in 19 batches, 186 judgements. Last 10 min idle on two 600 s Retry-After sleeps (http.mjs:354 -> W580). Ended BLOCKED: one >100 MB image failed the stage (-> W581). Bridge answering cost ~25% of the 5-hour window per 30 min. |
| ship 126 | 01:06:56 | 01:25:36 | 18.5 min | 5 min: preship running | FAILED in preship: W579 journal broke 3 reuse tests under the outer tracer; reverted (6005aa3). |
| ship 127 (W580+W581) | 01:27:22 | 01:55:31 | 28 min | 5 min: preship running | preship 18 min, engine:release 5.5, adopt 3.5. test_engine_release_train 1758 s still dominates preship (untraceable). |
| P05 (ship 127 code) | 02:17 | 02:49 BLOCKED | 32 min | 5-30 min PROGRESSING | BLOCKED by one unreadable judge sheet (TECHNICAL_REJECT) -> W582. Then idle 02:49-08:29 (~5.7 h) unseen: director waited only on bridge requests -> W584 director watch (5-min return, alerts on any stage). |
| ship 128 (W582) | 08:32 | 09:08 | 36 min | watch heartbeats every 5 min | preship 23 min (511 tests), engine:release 5 min, adopt 4 min, wall-clock review ~2 min after autopilot restart. |
| all-stage unit-error audit + 3 fix agents (W583) | 08:36 | 09:00 | 24 min | n/a | 9 single-unit blockers in P06-P13 found and fixed in parallel worktrees; classifier root fix. |
| Gemini P09 audio live qualification | 09:08 | 09:11 | 3 min | n/a | 6 requests, $0. Was deadlocked by a stale checkpoint (W585). |
| ship 129 (first try) | 09:11 | 09:13 | 2 min | n/a | preflight FAILED: file vanished mid-walk during engine rebind -> W586. |
| P01-P04 rebind replay (ship 128 code) | 09:14 | 09:26 | 12 min | P04 5 min PROGRESSING | P04 9 min again (non-reusable) - open item. |
| ship 129b (W583-W586) | 09:15 | 10:19 | 64 min | watch heartbeats every 5 min | preship 42 min (test pool 2381 s: W583 changed p_stage_runtime, 212 executions); engine:release 12 min; adopt 4 min. Finding: a change to a widely imported runtime module re-runs ~200 tests; batch such changes. |
| P05 (ship 128 code) | 09:30 | 10:03 BLOCKED | 33 min | 5-30 min PROGRESSING | BLOCKED by a raw PROVIDER_REQUEST_FAILED (fetch failed) in one pair: fixed by W583 in ship 129. Watch alerted within 1 min. |
| P04 rebind replay profile (ship 129b run, 2026-10-15 08:27) | analysis 11:35 | - | - | n/a | 493 s wall, 426 s CPU, 0 provider calls, 488/863 units reused. Hotspots: adopted-qualification re-read per protected query (~22%, quickSignature stats) -> W589 one read per frontier per window; fs stat/exists on checkpoints (~23% self); schema validate ~9%. |
| P05 duplicate-sheet pre-filter study | 11:31 | 11:33 | 2 min | n/a | 3 of 493 judge sheets are perceptual near-duplicates (dct-phash <=8): not worth building; dropped. 235 cached verdicts: REJECT 185 (wrong-place 143, wrong-subject 86, must-avoid 46), GENERIC 45, SUBSTITUTE 5. |
| autopilot restart (ship 129b) | 08:17:31 watcher | 08:22:58 first pass | 5.5 min | n/a | startup gap before the first supervisor pass, then engine-rebind 99 s + readiness 29 s; profile live on ship 130 restart. |
| ship 130 channel_sync stale-state sweep | 12:13:09 | 12:15:49 | 160 s | n/a | Deep walk of the whole channel (287k JSON files); counting channel runtime files took >5 min. History-proportional: state-growth item (cap/index runtime state so sweeps and walks stay flat). |
| autopilot restart (ship 130) | 12:18:20 start | 12:25:00 sweep done; 12:25:10 rebind decision | ~6.7 min | live timestamped tail | The whole startup gap is the watcher-start DEEP stale-state sweep (walks the full channel, 287k files; inspected=407 actionable). Same walk cost 160 s in channel_sync. Fix: W596 incremental/indexed sweep. |
| ship 132/133 preship (W602) | 18:09 / 19:12:58 | 19:02 FAILED / 19:52:50 | 53 min (fail) / 40 min | n/a | 133: 75 executions, 445 reused of 519, yet 40 min: critical path is a serial chain of untraceable ("candidate"-scope) tests test_engine_release_train -> provider_qualification_genesis -> provider_qualification_release = 1307 s of 1443 s wall (pool utilisation 29%). 132 also re-ran 244 (68 reuse defects) and timed out test_w593 (old full read 221 s at 30 rows under load; shrunk to 12). Fix: W604 (traceable or allowlisted tests, cut release-train), after W591. |
| ship 134 (W602 fix + W591 + W601) | 20:43:48 | 21:36:04 | 52 min | n/a | preship 32 min with ALL 521 tests re-run once (tracer changed; expected one-time); critical path 1107 s (release-train). Stop phase 6 min 14 s = pre-stop FULL stale sweep duplicating channel_sync's deep sweep -> made --quick (ship 135). |
| EP001 P05 run on ship 133 | 20:26:16 | 20:59:29 | 33 min, then FAILED | 2,000 s | Gemini verdicts all UNKNOWN (protected-context schema) so Haiku judged every pair sequentially after Gemini: 115 judgements/33 min. Then one aborted download (PROVIDER_TRANSFER_FAILED lost errorClass in p_provider_transfer re-wrap) failed the stage nonretryable -> autopilot idle ~37 min. Both fixed (eab5646, ship 135). |
