---
name: luna-workers-opus-director
description: "Build lanes run on Codex (Luna/Sol via Agent.Space) from work orders; Opus 5.5 only directs, reviews, integrates, commits — no Claude sub-agents for build work"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-09-23T19:08:52.955Z
---

User (2026-09-23): use the user's Codex CLI / subscription (Luna xhigh workers) for build work; Opus 5.5 is the architect/director that writes work orders, reviews reports, visually checks outputs, integrates and commits. Claude sub-agents are too expensive for build lanes.

**Why:** cost — Opus tokens are the expensive path.
**How to apply:** write plan/orders/WNN/*.md orders with explicit ownership + allowed writes, dispatch via plan/tools/lane.sh (see [[agent-space-fallback]]), run plan/tools/regress.sh before every integration commit, and personally inspect rendered contact sheets — lane-reported "all checks pass" has been wrong (W20-A maps rendered empty). Reconstructed 2026-09-23 after a profile reset.
