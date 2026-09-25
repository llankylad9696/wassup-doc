# Channel-neutral engine entry point

This repository contains the shared production engine. Channel identity and runtime choices belong in approved profiles and separate projects under ..\channels\<slug>.

## Normal production

The persistent supervisor owns normal job intake, stage selection, bounded recovery, assembly, QA, delivery verification, and non-destructive close.

~~~powershell
npm.cmd run autopilot -- --watch
~~~

Diagnostic and recovery commands are not normal per-episode operator workflows.

## Resume order

On a new session, restart, crash recovery, or agent switch, read in order:

1. AGENTS.md
2. CLAUDE.md
3. The current schema-v3 override at the top of PRODUCTION_MASTER.md
4. PRODUCTION_EXECUTION_BLUEPRINT.md
5. production/EXECUTION_MAP.json
6. PIPELINE_STATE.md
7. build/STAGE_STATUS.md when present
8. .codex/control-packet.json; verify its revision against live git rev-parse HEAD and reconcile active work
9. npm.cmd run resume only when the active order authorizes resuming runtime state
10. Refresh and read build/episode_cursor.json, then read every path in contextFiles.requiredNow

Never infer the active stage from chat, a filename, or an old render. Do not run production, provider, recovery, or episode-state commands outside the active order’s scope.

Set PRODUCTION_AGENT to the real acting agent for production tooling. Never impersonate the user. The control packet and current order are the durable continuity source; do not edit the packet except through its canonical writer.

## Universal production rules

Use the execution map as the stage authority. Runtime episode, channel, language, audience, format, and strategy choices come from approved inputs and registered strategies. Unknown strategies fail closed. Fix a gate at its producing source; do not weaken a validator to admit stale evidence. A stage is complete only from current hash-bound evidence.

S15 review and recovery remain typed, bounded, assignment-aware, rights/provenance-bound, and fail closed on transport or stale identity. S16 applies only a current final assignment. S17 generation is limited to explicitly eligible residuals. S18 proves complete current coverage. S21 locks on the first clean independent review; S22 owns deterministic compilation and serialization. S25 assembly stays supervisor-owned; S26 routes the current run; S27 independently reviews current frames; S28–S30 verify and close delivery non-destructively.

A green fixture does not prove a complete real episode. build/audit/production_readiness_registry.json defines the production-proof boundary.