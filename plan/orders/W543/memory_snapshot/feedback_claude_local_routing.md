---
name: feedback-claude-local-routing
description: 2026-10-13 - any process needing Claude routes to whichever account is logged in locally (desktop session bridge); Sol 6.1 only for non-creative work; overnight continue after 5h reset
metadata:
  node_type: memory
  type: feedback
  originSessionId: 25d3dde4-7d4f-4af9-a915-fd0a8357425a
  modified: 2026-10-12T22:05:37.310Z
---

Any production process that needs a Claude model may use whichever Claude account is logged in locally (this desktop app).
The CLI login is not required, and accounts are interchangeable as the user switches them. When quota runs out overnight,
wait for the 5-hour reset and continue. Sol 6.1 (Codex) may replace Opus to save Claude quota where Sol can do the job, but never for creative work: the 2026-10-12 rule "ALL creative decisions ... opus 5.5" wins (P03 storyboard, P07-P09 allocation stay Opus).

**Why:** 2026-10-12 the production CLI account hit its weekly limit and blocked P03 while the desktop account still had quota.

**How to apply:** spawned processes cannot use the desktop login, so production files requests in the channel mailbox
(build/runtime/claude_bridge, W531). Run `node plan/tools/claude_bridge.mjs watch` in the background. When it reports
BRIDGE_PENDING, answer each prompt with a bridge-author subagent, then `submit`. Editorial tasks are Opus only and use the bridge.
At the 98% 5-hour stop, schedule a background wake at the reset instead of ending the night. Related: [[feedback-quota-clean-handoff]].
