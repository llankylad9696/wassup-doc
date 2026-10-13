---
name: feedback-lean-opus-hard-rule
description: "HARD RULE — every Opus/Claude call (dev work and video production) uses the lean, cache-friendly process; never waste Opus quota"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-09-27T13:24:18.899Z
---

Every Opus/Claude call must be token-lean and cache-friendly. This applies both to engine work and to actual video production.

User (verbatim, 2026-09-27): "this needs to be a hard rule going forward from here on out and anytime we work on this project" and "not just as we work on this project when we are producing actual videos as well".

**Why:** Measured 2026-09-27: the default Claude CLI context (tool schemas, MCP servers, settings, CLAUDE.md/memory) added about 48k cache-write tokens to every creative call, against about 2.6k with lean flags. That was around 75% of the S09 input. The spend log had also reported that call as 2 input tokens.

**How to apply:**
- Engine: only `build/tools/lib/claude_local_client.mjs` launches Claude. It runs `claude.exe` directly (no shell) with `CLAUDE_LEAN_ARGS`: empty `--tools`, `--strict-mcp-config`, empty `--setting-sources`, and a one-line `--system-prompt`.
- Never use `--bare`; it disables the subscription login.
- `test_architecture_regressions.mjs` enforces the rule. AGENTS.md states it.
- Put stable prompt instructions first and per-episode data last.
- Reuse existing artifacts and repair only the failing parts (W118 pattern); never re-author everything.
- The spend log must count cache writes and reads.
- Director sessions: delegate bulk and research work to Luna lanes. Use Opus only for decisions and integration.

Related: [[feedback-conserve-opus-quota]], [[feedback-parallel-and-clean]].
