# Overnight 2026-10-11 -> 10-12 (user away; director = Opus)

Goal: EP001 delivered (P13 receipt) on the live channel. Order of work:
1. Ship 62 (running, plan/orders/W449/ship62_runner.out) -> adoption -> autopilot P00->P13. If preship/release fails: read
   FAIL lines, fix root cause + focused tests, ship again (no blind retries; GPU render failures: classify, fix, then retry).
2. Live P04-P13 (first time ever): on each FAILURE DETAIL fix the class, ship, resume. Channel changes only via ship.
3. Verify the inter-stage gap is < 30 s (stage_journal timings + W492 pass timers); fix if not.
4. While stages run (no EP001-input changes): backlog items that don't touch treatments/qualification/profile
   (cross-process release-evidence cache design, launcher/supervisor perf).
5. After P13: verify the final video visually (frames + audio), then post-EP001 queue: W485/W486 merge + requalify
   callout/cut-the-curve/choropleth, motion distill, YouTube Data API provider (fixture-first until the key exists).
Quota: stop at 98% (5 h) / 99% (weekly) -> commit + handoff UPDATE. Every checkpoint appends to the handoff.
Morning report: top of the latest UPDATE in plan/HANDOFF_CODEX_20261004.md.

User 2026-10-11 ~21:00 verbatim: "as blockers appear where it can be helped to not rerun everything it should always be
enforcing re-use / cache where it would heavily save wall clock time. Always ask is this the fastest approach. For tonight
you can go beyond 98% all the way to 100% of 5 hour limit just making sure that it automatically continues on quota reset
each time. ... Stick to the goals and get the agent working. Fast as possible. As little rework as possible. As much in
parallel as possible as is safe to do so."
- Quota tonight: 5-hour limit up to 100%; weekly stop stays 99%. Auto-continue: session cron fcfd809e (:13/:43 heartbeat)
  re-invokes this session after each reset; handoff UPDATE kept current so any stop is resumable.
