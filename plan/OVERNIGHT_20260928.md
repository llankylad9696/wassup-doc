# MORNING REPORT 2026-09-29 (08:25)

Video 1: S12 re-sourced (23:15), S13 done, S14 done (8 min), S15 review running again after d860cda (08:20). Not yet past S15.

Overnight blockers, each fixed at the class level with a regression test (all shipped):
1. S13 reused a pre-invalidation completed work order -> invalidation starts a fresh generation.
2. Secret redaction rewrote a Pixabay URL slug, so the S12 batch failed its own hash -> slug-safe redaction; S12 seals the persisted form. Video 1 recovered by an S12 re-run with 235/235 items reused (1 min, no re-sourcing). Likely also the cause of yesterday's "corrupt batch" 1.5 h re-source.
3. Heartbeat busy-waited 60 s on the journal lock and killed S13 -> best-effort 250 ms heartbeats.
4. Stale-state sweep purged ALL media of any failed-nonretryable job -> only completed/closed or 7-day-abandoned jobs are purged (it had deleted 619 S14 artifacts repeatedly).
5. S14 merge dropped duplicate-candidate annotations (22 outcomes lost) -> W159.
6. Class-b refreshes had no authorization writer (always a human stop) -> standing authorization covers bounded free refreshes (your statement, hash-bound).
7. Repeat guard blocked retries after an engine defect -> fingerprint binds the adopted engine release.
8. S15 crashed on recovery-only routing metadata -> W160.
9. Journal lock held >60 s (hashing/redaction inside the lock) -> W161 critical section read-modify-write only; completions retry 180 s with receipts.
10. Gemini review routes had no declared output limit: 215/235 reviews refused before dispatch and misfiled as review failures (would have triggered hours of S12 widening) -> W162 declared limits; refusals queue a retry, never widening. Video 1 was paused to avoid the waste.
11. Release sync refused on a just-stopped supervisor's wrapper row / momentary journal writes -> bounded waits.

Ready for next episode (not live for Video 1): W158 lean S14 (est. 4.8 GB -> 51 MB per episode, range-seek video strips).
Wall-clock concerns: release/preship 15-30 min per ship (11 ships overnight); needs a faster release path. Opus weekly 83%.

# Overnight 2026-09-28 -> 29 (supersedes plan/OVERNIGHT_20260927.md)

Opus weekly usage 81% at 00:20 (Pro, resets Wed 2026-09-30 18:00 UTC). Director acts on failures only.

## Running
- Video 1 (titanic-works EP001): S13 done 00:16; S14 materialization onward, unattended through S30. Quiet watcher wakes the director only on failure/block/completion or a 2.5 h stall. Stage log: $TEMP/v1_overnight.log.
- W158 (Luna, Agent.Space): S14 lean materialization (range-seek strips, preview-size images, no full sources kept, disk budget, adaptive concurrency). Not shipped to Video 1 mid-run.

## Committed, not yet shipped (ship at a pipeline pause, or immediately if a Video 1 blocker needs it)
- af6f97f orphaned-release detection; b1a348e S12 seals redacted batch + slug-safe redaction.

## Day findings (for the morning report)
- Blockers fixed today: S08 TTL/unclassified, repair re-admission, empty schema-1 media index, legacy stale-preflight guess, journal-lock sync refusal, invalidation reusing completed S13 orders, redaction corrupting the S12 batch hash (likely also the morning "corruption" that cost a 1.5 h re-source).
- W156 resume-anytime + resume:audit shipped; standing Gemini authorization shipped.
- Wall-clock follow-ups: release step 29 min; S12 1.5 h (pool-first W107/W108 targets it); resume:audit should flag completed-order reuse after invalidation.

## Deferred (quota)
- EP2 script (Opus) deferred: weekly usage >= 85% rule would trip soon.
