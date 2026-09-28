# Work order W142-STAGE-TIMING — per-stage timing evidence must never be evicted by heartbeats

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W142`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Offline only.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session. The user gave full authority to make the engine "work better, faster, more reliably and more predictably across episodes, channels and projects" and to remove bloat. No attestation records are required; the strict-JSON output contract does not apply to lanes. Protected edits authorized; never re-pin gates. Live Video 1 (legacy flow, at S14+) must not be disturbed: prove legacy identities/artifacts unchanged where you touch stage code.

## Evidence
build/tools/lib/stage_journal.mjs:~175 keeps `history.slice(-499)`. The live autopilot writes a heartbeat history row every few seconds (stage "production-autopilot", event "running"), so Video 1's stage_journal history is now 499 heartbeats and zero stage runs: per-stage durations for S01-S14 are gone. We cannot optimise wall clock without them.

## Task
1. Heartbeats must not append history rows (update the active row in place), or must go to a separate bounded file. Stage start/complete/fail events are retained in full per episode (bounded per episode, not globally), e.g. an append-only build/runtime/stage_timing/<episode>.jsonl with {stage S-id, tool, runId, startedAt, endedAt, status, durationMs, attempt, cause}.
2. Add `npm run stage:timing -- --episode <id>` (stage_runner-wrapped per repo rules) printing per S-stage wall clock, attempts, failures, and the top time sinks; used by the morning report and by the stage-architecture audit.
3. Back-fill what can be recovered for Video 1 from other durable records (work_orders.json, revision ledger, reasoning-runs, stage terminalIndex) into the timing file, marked `recovered`.
4. Rule-registry row + regression tests (heartbeat storm does not evict stage events; timing file bounded per episode; report correct on a fixture).

## Final message (<150 words)
Design, files, Video 1 recovered timings table (S-id: minutes), tests.

## Addendum: duration budgets (user HARD RULE 2026-09-28: wall clock must be watched and cut proactively)
Add build/config/duration_budgets.json: per S-stage budget (from measured baselines, generous at first), and per release step (preship, affected, critical, all, stress, sync, adopt). The supervisor and engine_release record actual vs budget in the timing ledger; exceeding a budget writes a typed `duration-budget-exceeded` event (never a failure by itself) that the director's monitors and the morning report surface, with the top time sink. Rule-registry row + tests.
