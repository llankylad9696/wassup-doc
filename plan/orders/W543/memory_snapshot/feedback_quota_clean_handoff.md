---
name: feedback_quota_clean_handoff
description: Check plan usage at checkpoints; work up to 98% (5-hour) / 99% (weekly), then commit + handoff UPDATE and end the turn
metadata:
  node_type: memory
  type: feedback
  originSessionId: 9f18febd-6335-4342-a323-da45cd1ae62c
  modified: 2026-10-08T13:24:04.301Z
---

User switches Claude accounts between turns and wants every handoff clean (2026-10-08).

**Why:** a switch mid-turn loses uncommitted work and context; the next account resumes only from committed repo state.

**How to apply:** call `get_usage` after each commit and before each multi-step piece. user raised the working limit to 99%: <95% normal; at 95% no new large piece; stop thresholds per window (user 2026-10-10, 5-hour raised 2026-10-11): 5-hour 98%, weekly 99%; work fully up to the threshold (do not hand off early); at the threshold commit, append a numbered UPDATE to plan/HANDOFF_CODEX_20261004.md, commit, end the turn saying it is safe to switch. Full rule in project CLAUDE.md. Supersedes [[feedback_opus_quota_budget]]. Related: [[feedback_opus_unlimited_architect]].
