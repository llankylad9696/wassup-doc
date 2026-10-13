---
name: conserve-opus-quota
description: "Opus quota is scarce — Opus only for hard decisions/reviews; research and bulk work go to gpt-6-luna Codex lanes, never Claude subagents"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-09-24T20:22:18.333Z
---

User 2026-09-24: "I only want opus doing the harder thinking or route research to cheaper lanes like luna6 … conserve it as much as possible." Two Claude research subagents (competitor + topic research with NexLev/vidIQ) exhausted the Claude session limit in ~15 min and burned the whole NexLev weekly allowance.

**Why:** Claude subagents run on Opus and are the biggest quota drain; Codex Luna 6 lanes run on the separate ChatGPT/Codex subscription (Fast tier).

**How to apply:**
- Do NOT spawn Claude subagents (Agent tool) for research, sweeps, audits or writing — write a work order and dispatch a Luna 6 lane via plan/tools/lane.sh instead (Sol 6 standard tier only for heavy writing/integration).
- Opus: architecture decisions, order writing, reviewing lane output (pixels/tests/reports), final editorial wording, integration commits. Keep my own tool output small (grep/head, not full files).
- MCP-only data (NexLev/vidIQ) is Claude-side: call those tools sparingly myself, and hand the raw results to a lane for analysis. NexLev has a 50-call weekly cap; vidIQ credits are limited.

See [[luna-workers-opus-director]], [[lane-governance]].

- 2026-09-25 (user): Opus 5.5 handles the difficult creative decisions INSIDE production too — the actual storyboard (not just its review), music/SFX taste, media-plan intent, final creative verdict — while Luna/Codex implements (binding to census/schema, assembly, render, fixes). Order W62-CREATIVEROUTE; never let the cheap model silently author creative decisions.

- 2026-09-26 overnight, user: "You're supposed to be outsourcing to codex and Astra and only using opus as is necessary." Opus burn came from (1) monitor wake-ups, where each event is one turn over a huge context, and (2) fixing blockers myself. Rules going forward:
  - Monitors emit only actionable events: failures, stage advance, ship result, lane done.
  - A new blocker becomes a short order to a Codex Luna lane; I review the diff and ship.
  - Astra handles independent reviews and decisions.
  - W93 wires the engine's self-repair loop so defects don't need Opus.


**SUPERSEDED 2026-10-07:** Opus is unlimited and an architect equal to Sol/Astra; Claude-side MCP caps (NexLev/vidIQ) still apply. See [[opus-unlimited-architect]].
