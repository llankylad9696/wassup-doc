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
