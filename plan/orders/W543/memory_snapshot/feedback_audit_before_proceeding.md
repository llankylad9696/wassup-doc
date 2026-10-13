---
name: feedback-audit-before-proceeding
description: "Before resuming/advancing a job, audit ALL remaining gates at once (dry-run every stage) — never stop-start discover blockers one per ship"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-09-28T18:14:36.710Z
---

2026-09-28: user called the day a poor performance — 8 hours stuck getting Video 1 past S12 because each ship revealed the next blocker (stale S08 preflight -> unclassified cause -> class-a kind rejected -> repair-pending not re-admitted). Each discovery cost a 15-20 min ship.

**Why:** stop-start discovery wastes wall clock and Opus quota, and proves the engine cannot resume reliably. A real full run that fails mid-stage must recover in minutes, not hours. Time passing alone must never break a resume.

**How to apply:**
- Before any resume/ship aimed at unblocking a job, run a single read-only dry-run of every remaining gate (staleness, preflight TTLs, repair-queue re-admission, budget gates, locks) for all remaining stages and fix everything found in ONE batch, then ship once.
- Treat "stale because time passed" as a design defect: deterministic/zero-cost refreshes must auto-run; blocked states must auto re-admit after a fixing release.
- Engine goal: pick up from any stage after any gap without human drama. Related: [[feedback-wall-clock-watchdog]], [[feedback-fix-the-class]], [[feedback-rules-must-be-enforced]].
