---
name: agent-space-fallback
description: "Agent.Space is the build-worker route for Codex lanes; exact model IDs, how to dispatch (plan/tools/lane.sh), and the 2026-09-23 Codex-app config wipe"
metadata:
  node_type: memory
  type: reference
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-09-23T19:08:49.059Z
---

User authorized (2026-09-23) routing build-worker lanes through Agent.Space (ChatGPT Pro codex-router quota exhausted until 2026-09-24 17:25).
- Key: AGENT_SPACE_API_KEY at Windows User env scope (NOT in .env). GET https://api.agent.space/v1/models (Bearer) lists: gpt-5.6-luna, gpt-5.6-sol, gpt-5.6-terra, gpt-6-astra, gpt-6-luna, gpt-6-sol, gpt-image-2, gpt-image-2.5-flare, gpt-image-2.5-sunburst.
- VIA CODEX CLI ONLY gpt-5.6-* work; gpt-6-* return unsupported_request through codex exec but work via direct POST /v1/responses (used by build/tools/lib/agent_space_client.mjs for Astra).
- ALWAYS dispatch lanes with plan/tools/lane.sh <order.md> <report.md> <log> [model] [net=0|1]: it passes the provider definition, -s workspace-write, approval never, and feature flags inline. Reason: 2026-09-23 ~20:24 the Codex desktop app auto-updated, rewrote ~/.codex/config.toml (dropped the agent-space provider + workspace-write default -> lanes ran read-only) and removed its bundled CLI; only npm @openai/codex 0.147 remains. Keep features.code_mode_host ON (off = no file tools). Launch several lanes as separate `( ... ) &` subshells with the launcher path assigned BEFORE them (`L=...;` not `L=... &&`).
- 2026-09-24: gpt-6-luna works on the Codex subscription (ChatGPT login) ONLY with Codex CLI >=0.156 (0.147 returns "not supported when using Codex with a ChatGPT account"). lane.sh uses the repo-pinned CLI build/runtime/tools/codex-cli (install/refresh: plan/tools/setup_codex_cli.sh), global codex is fallback.
- Model use (user 2026-09-24): gpt-6-luna xhigh = default worker (cheaper/faster/better); gpt-5.6-sol = heavy integration only; gpt-5.6-terra = cheap probes.
- Auto-mode classifier blocks Stop-Process on running lanes; let running lanes finish rather than kill.

See [[luna-workers-opus-director]].

- 2026-09-25 (user): Agent.Space is back — gpt-6-luna (xhigh), gpt-6-sol and gpt-6-astra available there; use it freely, including multiple parallel Luna xhigh lanes, and as the route when Codex CLI credits run out. lane.sh already tries agent-space first (W68/W69/W70 ran on it); Sol for drafts, Astra for critiques/independent review.
- 2026-09-26 03:28: Codex subscription hit its usage limit until 2026-10-01 17:28 — lane.sh records it in .tmp/codex_quota_exhausted_until and routes everything via Agent.Space until then.
- 2026-09-26 afternoon: Agent.Space STANDARD tier (gpt-6-astra, gpt-6-sol) failed repeatedly with 422 "request result could not be confirmed" / reconnect exhaustion; gpt-6-luna on the priority tier worked. If Astra/Sol lanes fail pre-work, rerun the order on gpt-6-luna (independent critic is fine) rather than stalling. Staged lane.sh fix treats that 422 as transient: .tmp/lane.sh.pending (apply only when no lane runs).

- 2026-09-26: Agent.Space Codex exec defaults to reasoning effort "none" unless `-c model_reasoning_effort=...` is passed. At "none", Luna refused an S06 author task instead of doing it. The supervisor fallback in build/tools/autopilot.mjs now passes "high"; lanes pass "xhigh" (plan/tools/lane.sh).

- 2026-09-26, user: "Codex is strictly luna lane only; agent space you can use any of the tiers, astra, luna, sol." Codex routes to gpt-6-luna only, on the priority tier. The supervisor calls the Codex subscription directly, like lane.sh does; the local Codex Router on port 4202 has been dead since 2026-09-23. Agent.Space (astra, luna or sol) is the route when Codex is exhausted or when another tier is needed. The shared marker is .tmp/codex_quota_exhausted_until.

- CORRECTION 2026-09-26, user: Agent.Space is NOT only a quota fallback. Use it deliberately to reach Sol or Astra. ASTRA is the flagship for decisions, reviews and other judgement calls. Codex stays Luna-only. Route by task: Codex Luna for bulk/implementation work, Agent.Space Astra for flagship decisions and critique, Agent.Space Sol or Luna as needed, and Agent.Space Luna when Codex is exhausted.

2026-10-08: ~/.codex (account A) and ~/.codex-b (account B) must be logged into DIFFERENT ChatGPT accounts (they were both the same until the user re-logged B). Verify by comparing hashed tokens.account_id in each auth.json; never print tokens. lane.sh counts only `^ERROR:` lines as quota exhaustion.
