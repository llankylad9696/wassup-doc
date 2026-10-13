---
name: feedback-haiku-cheap-band
description: "User 2026-10-11 — Haiku 5.5 subagents allowed for suitable work but every request must stay under the 100k-input-token price cliff, on every account"
metadata:
  node_type: memory
  type: feedback
  originSessionId: de058565-a2fd-4b88-93fb-a4ca17d8778c
  modified: 2026-10-11T11:42:06.786Z
---

User (2026-10-11): use Haiku 5.5 subagents (Agent tool, model "haiku") for work best suited to them, but stay strictly
inside the cheap band, on every account. Haiku 5.5 pricing: <=100k input tokens per request $0.10/$0.50 per M; above
100k the WHOLE request bills 5x ($0.50/$2.50). The tier is per request and caching does not get under it.

**Why:** cost control; Haiku's context grows each turn, so a long multi-step subagent crosses 100k unnoticed.

**How to apply:** only small, self-contained, read-mostly tasks (a few targeted reads/greps, short summaries, simple
mechanical edits on small files). Never hand Haiku large files (e.g. test_engine_release_train.mjs ~50k tokens) or long
investigations. Brief must say: read only named line ranges, no whole-file dumps, stop and report after <=10 tool calls.
Big/complex code work goes to Codex lanes (Luna/Sol) or the director. Recorded in handoff so other accounts follow it.
See [[feedback-luna-workers-opus-director]].
