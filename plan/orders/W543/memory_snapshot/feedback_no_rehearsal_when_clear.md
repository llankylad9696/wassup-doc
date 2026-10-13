---
name: feedback-no-rehearsal-when-clear
description: 2026-10-10 user: live episode fixes go straight to ship when cause is clear; rehearse only an unknown cause, narrowly
metadata:
  type: feedback
---
When a live-episode stage fails and the cause is clear (error_detail.json), fix + focused test + ship + resume. No rehearsal.
**Why:** user 2026-10-10 "This is a live episode so when fixed surely that should just be fine"; P01 rehearsals passed while live failed, wasting wall clock.
**How to apply:** rehearse only when the cause is unknown, and only the single failing call. Biggest wall-clock cost is the ship cycle; reuse cached results there too. See [[feedback-reuse-everywhere]].
