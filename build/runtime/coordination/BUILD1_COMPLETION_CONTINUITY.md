# Build-1 completion continuity (non-authoritative coordination only)

Completion authority: `npm run goal:status` must emit
`BUILD1_GOAL_COMPLETION_CONFIRMED:<sha256>`; this note never satisfies that gate.

Build-1 operating contract across compaction/restart:

- Route architecture and every important Build-1 decision through Agent.Space Astra (`gpt-6-astra`) at `https://api.agent.space/v1`. Retain the exact response/request/model/route telemetry and bind each decision to the current repository head, inputs, delegation and expiry.
- Native/local Sol, external Sol routes and legacy Sol-signed Build-1 orders are not authorities. Do not invoke them unless the user explicitly changes this rule.
- Luna and Luna-xhigh are execution-only workers. They may act only on current Astra-authorized, signature-verified work orders bound to the exact Build-1 target, repository identity, inputs, allowlist and expiry; the Agent.Space key authenticates model calls but does not itself spawn subagents.
- Deterministic/local work stays model-free. Safe read-only inspection and independent preparation may run in parallel in isolated worktrees; canonical integration, protected re-pin, Phase 1, hosted acceptance, final Grocery acceptance and exact-head release acceptance remain serialized through one writer.
- Other providers may be used only when a current Astra order explicitly names that route and complete telemetry is retained. A credential, model catalog entry or credit balance is not qualification or release authority.
- Continue toward the goal marker; do not stop at status reports, fabricate evidence, mutate main, force-push, or claim completion from old artifacts.

This file is coordination context only and must never be used as acceptance evidence.
