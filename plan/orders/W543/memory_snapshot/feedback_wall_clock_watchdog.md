---
name: feedback-wall-clock-watchdog
description: "HARD RULE - proactively measure every slow step (build, release, test, stage) and reduce it; user should never be the one to notice"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-09-28T09:12:05.541Z
---

HARD RULE (user, 2026-09-28): minimising wall clock is my job to check and enforce continuously, not something the user should have to notice. Whenever a step takes a long time (release, preship, test suite, stage, lane), stop and determine whether it can be reduced; if yes, fix the cause as a class and measure before/after.

**Why:** On 2026-09-27/28 releases took 60-120+ min for four attempts before I profiled; the root cause (canonicalTestInputIdentity re-reading files, ~29 s per test) took minutes to fix once measured. Preship 28 -> 5 min, release suites 60+ -> ~6 min. The user flagged it; I should have caught it on the first slow run.

**How to apply:** any step exceeding its expected duration (release > 25 min, preship > 10 min, a stage well over its measured baseline) triggers an immediate profile/diagnosis, not waiting. Enforce in code too: stage/release duration budgets with alerts (W142 timing ledger). Related: [[feedback-rules-must-be-enforced]], [[feedback-never-idle-director]].
