Implemented in `.worktrees/W142`: heartbeats update the active journal row without adding history; S-stage timings use a bounded per-episode ledger. The timing report feeds the morning report and autopilot monitor; stage and release budgets produce observational overrun alerts. Recovery uses journal history/terminalIndex, paired work-order events, and reasoning sidecars. Revision entries without intervals are counted, not assigned durations.

Key files: [stage_timing.mjs](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.worktrees/W142/build/tools/lib/stage_timing.mjs), [stage_journal.mjs](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.worktrees/W142/build/tools/lib/stage_journal.mjs), [duration_budgets.json](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.worktrees/W142/build/config/duration_budgets.json).

**Video 1 timings recoverable in W142**

| S-id | Minutes |
| --- | ---: |
| S01–S14 | None recoverable |
| S12 partial-progress observation | 30; not a completed stage duration |

The worktree contains no Video 1 runtime records to backfill.

Timing, supervisor, morning-report, work-order, rule-registry, architecture, gate, and release-train checks passed. No commit or gate re-pin; the pre-existing control-packet diff was left untouched.