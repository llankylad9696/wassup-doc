---
name: feedback-stage-wallclock-review
description: HARD RULE 2026-10-12 - after every P stage: check its wall clock, find speed-ups, implement them (W528 enforces in code)
metadata:
  type: feedback
---
After every P-stage run (P00-P13), check how long it took, look for ways to speed it up for future runs, and implement them so wall
clock always goes down and efficiency up. User verbatim: "as a hard rule at the end of each P0 stage you should do this...".

**Why:** EP001 P04 took 2 h 20 min and stalled; a live CPU profile showed an O(n^2) page scheduler and per-page re-verification
(fixed: 15,238 -> 958 checkpoint reads at 120 pages). Nobody had looked until the user asked.

**How to apply:** read the stage wall-clock review (W528: duration, CPU vs wait, profile hotspots, history) every time a stage
finishes; act on every queued speed-up item (fix, test, ship) in parallel with the episode. Profile live processes with
.tmp/cpuprof.mjs (process._debugProcess + inspector) when a stage looks slow. Related: [[feedback-reuse-everywhere]],
[[feedback-wall-clock-watchdog]].
