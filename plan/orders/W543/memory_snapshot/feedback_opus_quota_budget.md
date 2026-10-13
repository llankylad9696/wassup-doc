---
name: feedback-opus-quota-budget
description: User is on Claude Pro with a weekly reset on Wednesday; director and production Opus share the same quota - check usage (get_usage) and conserve
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-09-28T11:58:18.515Z
---

User (2026-09-28): "be aware of our opus 5.5 limits from here on out ... I only get a reset on wednesday and I am on the pro account."

**Why:** Director turns AND production Opus calls (claude_local_client: S06 script, S09 intent, S19-S21 creative, S27 QA, EP2 scripting) all draw from the same Pro weekly quota. On 2026-09-28 ~12:00 the weekly window was already 66% used with 2d6h left (reset Wed 2026-09-30 17:59 UTC).

**How to apply:** read `mcp__ccd_session_mgmt__get_usage` at each checkpoint. Keep director turns lean: delegate diagnosis/debugging to Codex/Luna lanes (no Opus), fewer tool calls, minimal narration. Production Opus calls take priority over director work. At >=85% weekly, defer non-urgent Opus authoring (e.g. EP2 script) until after the reset; at >=90% stop non-essential Opus work and tell the user. Related: [[feedback-lean-opus-hard-rule]], [[feedback-conserve-opus-quota]].

2026-10-04 (user): get the project as far as possible with the remaining quota. At 99% weekly usage, update plan/HANDOFF_CODEX_20261004.md to the exact current state (where we are, what is left, how best to do it) so Codex can take over and finish.


**SUPERSEDED 2026-10-07:** no Opus quota constraint any more; see [[opus-unlimited-architect]].
