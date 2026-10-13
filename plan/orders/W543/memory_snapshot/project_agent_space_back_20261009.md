---
name: project-agent-space-back-20261009
description: Agent.Space live again 2026-10-09 until ~2026-10-11 - use Astra/Sol for architects/reviews and as a third Luna lane pool
metadata:
  type: project
---

User 2026-10-09: Agent.Space is back (expires ~2026-10-11). Probe OK: gpt-6-astra, gpt-6-sol, gpt-6.1-sol, gpt-6-luna.
Use Astra/Sol for build-time architect/review work (plan/tools/ask_astra.mjs, lane.sh model=gpt-6-astra) instead of
Claude subagents, and LANE_ROUTE=agent-space for extra parallel Luna lanes beyond Codex A/B. Recorded in
plan/ONE_SHOT_BUILD/DECISIONS.md row "Agent.Space (until ~2026-10-11)".

**Why:** user wants project completion wall clock cut; more parallel lanes + architects.
**How to apply:** fan out independent orders across Codex A, Codex B and Agent.Space; after ~10-11 expiry lane.sh
falls back to Codex. Supersedes [[reference-agent-space-fallback]] and [[feedback-astra-for-decisions]] "empty" notes.

**Update 2026-10-10 23:10 (user):** Agent.Space quota at 14%. Conserve: implementation lanes -> Luna on Codex with exact director specs; diagnosis -> Sol 6.1 on Codex (LANE_CODEX_MODEL); Astra only for genuine architecture calls. Git-dependent debugging runs on the host (lanes hit spawnSync git EPERM).

2026-10-11: Sol runs on BOTH Codex subscription accounts as model id `gpt-6-sol` (Agent.Space id `gpt-6.1-sol`);
lane.sh now defaults Sol (and Luna) to Codex and maps the id. Codex 0.156 hosted web_search must be disabled
(`-c web_search="disabled"`) or Agent.Space rejects every lane at start.
