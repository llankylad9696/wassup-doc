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
