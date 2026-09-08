# Build-1 completion continuity (non-authoritative coordination only)

Completion authority: `npm run goal:status` must emit
`BUILD1_GOAL_COMPLETION_CONFIRMED:<sha256>`; this note never satisfies that gate.

Build-1 operating contract across compaction/restart:

- Route architecture and every important Build-1 decision through the exact external `gpt-5.6-sol` Sol route. Prefer OmniRoute (`OMNIROUTE_KEY`); direct AgentRouter (`AGENTROUTER_KEY`) is the authorized workaround. A current Sol authority must carry route identity and complete provider/project-key telemetry.
- Native/local Sol is forbidden. Never invoke local Sol when Luna can continue the work. Luna and Luna-xhigh are execution-only workers and may act only on a current, signature-verified Sol work order bound to the exact Build-1 target, repository identity, inputs, and expiry.
- Deterministic/local work stays model-free. Safe read-only inspection and independent preparation may run in parallel; canonical integration, protected re-pin, official Phase 1, hosted acceptance, final Grocery acceptance, and exact-head acceptance remain serialized.
- Other OmniRoute providers may be tried only when the current Sol-signed order names that exact route and its telemetry is complete; no Ox, native Sol, or fallback/substitute worker may be used for Build-1.
- Continue toward the goal marker; do not stop at status reports, fabricate evidence, mutate main, force-push, or claim completion from old artifacts.

This file is coordination context only and must never be used as acceptance evidence.
