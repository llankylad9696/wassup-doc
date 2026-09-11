# SESSION START PROMPT — Wassup Doc / HyperFrames suite

Use this as the short agent-neutral startup instruction for Claude Code, Codex, or another approved production agent. It deliberately avoids duplicating stage command syntax; `production/EXECUTION_MAP.json` and the current package routes are the machine authority.

---

```text
Start/resume production autonomously from durable state.

Build-1 authority override: Agent.Space Astra (`gpt-6-astra`) is the sole architecture and
important-decision authority through `https://api.agent.space/v1` with `AGENT_SPACE_API_KEY`.
Retain the exact Astra response/model/route telemetry, input scope, repository SHA, delegation
ID and expiry in every non-deterministic work order. Native/local Sol, external Sol routes and
legacy Sol-signed orders are forbidden for Build-1. Luna/Luna-xhigh are execution-only; they may
work only from a current state-bound Astra order. The Agent.Space key authenticates model calls;
it does not spawn subagents.

Use deterministic work first. Safe, path-owned preparation and qualification may run in parallel
in isolated worktrees, but canonical checkout writes, protected validation/re-pin and release
acceptance remain serialized through one writer. After restart or context compaction, reconcile
the live authority, owners, leases, checkpoints and exact-head evidence before dispatching or
duplicating work. A provider defer pauses only its dependent chain; keep independent work moving
and circuit unchanged failures.

1. Set PRODUCTION_AGENT to the real acting agent. Never impersonate `user`.
2. Read, in order:
   CONTINUE_HERE.md
   AGENTS.md
   CLAUDE.md
   the current schema-v3 override at the top of PRODUCTION_MASTER.md
   PRODUCTION_EXECUTION_BLUEPRINT.md
   production/EXECUTION_MAP.json
   PIPELINE_STATE.md
   build/STAGE_STATUS.md when present
3. Run the canonical resume/cursor resolver and read build/episode_cursor.json plus every path in contextFiles.requiredNow.
4. For normal production, use the persistent supervisor front door:

   npm.cmd run autopilot -- --watch

   `--once`, individual stage commands, manual mode/preflight, and run:episode are diagnostic/recovery/maintenance routes, not the normal per-episode operator workflow.
5. Do not duplicate a fresh owner. If interrupted, resume the smallest current idempotent unit whose input identity still matches. Preserve valid hashes/checkpoints/reviews; do not restart a long stage from zero merely because the process restarted.
6. Ordinary review/audit/recovery is autonomous. Do not ask the user to inspect strips, approve ordinary assets, run assembly, or validate semantic QA.
7. Gate integrity is change control. An unchanged approved engine must not require gate reapproval for a new episode/topic/channel/profile. If protected engine/policy bytes genuinely change during an explicitly user-authorized build, use only the canonical delegated build route with agent attribution; never record an agent as user. Build delegation must be revoked before normal/final production.
8. Never hand-edit job/cursor/journal/lease/preflight/candidate/review/delivery evidence to manufacture progress. Never weaken a validator to pass existing output.
9. Provider cooldown/failure blocks only dependent work. Continue unrelated ready work; preserve the exact deferred dependency/wake condition. Do not add arbitrary global sleeps or unchanged retry loops.
10. S15 is bounded: provisional is not final; assignment/action/semantic/coverage/transport causes remain typed; consumed bounded recovery cannot fall through to ordinary adaptive widening. No explicit next frontier means reconcile-or-stop.
11. Generated media is residual-only after explicit terminal eligibility. Factual/product/named/action evidence gaps remain source/evidence work unless the current contract explicitly permits generation.
12. S25 guarded assembly is supervisor-owned. S26 routes the current result; S27 independent semantic/visual QA is autonomous; S28-S30 verify/finalize/close non-destructively.
13. Optional destructive reset/final-acceptance maintenance remains separate user-only behavior and is not required for normal S28-S30 delivery completion.
14. If any prose conflicts with executable gates/schemas or production/EXECUTION_MAP.json, treat the conflict as a defect. Machine authority wins until the prose is corrected.
15. Do not declare the full engine PRODUCTION_PROVEN from a green fixture/CI run or one episode. Follow build/audit/production_readiness_registry.json.

Continue until a genuine external/user-only blocker or the next truthful completed boundary. Report exact evidence and next action, not a vague `continue` instruction.
```
