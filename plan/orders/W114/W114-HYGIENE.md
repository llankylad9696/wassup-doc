# Work order W114-HYGIENE — one structural stale-state sweeper plus a one-time cleanup; ship probe simulates the candidate engine

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W114` (junctions: never delete through them). Do not edit the main checkout or ..\channels\*. Other lanes run in parallel in their own worktrees; stay inside the paths your task names where possible.

## Authorization
Continuity satisfied — proceed. Authorized (work_orders id "W114-HYGIENE" in the main checkout's .codex/control-packet.json, copied here; active EP001 delegation with protected-engineering-repair; architecture amendment .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260925_ARCHITECTURE_99ba175.json). User (verbatim, 2026-09-27): "everything that can be worked on at the same time to bring us to completion should be" ... "there should be no stale things or leftovers from previous runs or even the prototype all should be clean and smooth". Protected edits authorized; never re-pin. No commits; do not edit the control packet. Offline only: mock every network provider; no paid calls.

## Task
Today every stall came from leftovers of killed or retried runs: a 0-byte build/stage_journal.json.lock left when the autopilot was stopped (blocked channel sync), spent one-shot retry markers in job state (creativeBudgetRetry, adoptedRepairRetry) outranking the live generation, a repair-queue record stuck report-invalid, stale lease archives, worktrees, prototype files. Replace ad-hoc fixes with one mechanism.
1. build/tools/lib/stale_state.mjs: one sweeper with a declared registry of every runtime lock/lease/marker/pending record the engine writes (find them: grep for .lock, lease, Pending, Retry markers in job state, repair_queue, provider_watch, maintenance, reasoning-runs, .tmp). For each: the rule that proves it stale (owner pid dead + age, generation all-terminal, superseded by newer release, etc.) and the safe action (remove / archive / clear field), each logged to a runtime sweep journal. Never touch channel-owned content, .env, or anything outside the repo; fail closed on unknown files (report, do not delete).
2. Run it: at autopilot watcher start, before every claim pass (cheap), in channel_sync before the dirty check, and in plan/tools/ship_release.sh before stopping/after starting the autopilot.
3. A report-only CLI (npm script) that lists leftovers in engine + channel repos, including prototype-era files no longer referenced by EXECUTION_MAP/package.json/tests (report only; the director decides deletion).
4. plan/tools/supervisor_probe.mjs / build/tools/supervisor_probe.mjs: evaluate claimability against the CANDIDATE engine tree and its engine-owned config (read from the release checkout), not the channel's pre-sync copy (today the probe crashed on the new llm_routing allowlist and falsely reported repair-pending jobs as idle).
Tests for every sweeper rule (fixture with each leftover kind) and for the probe.

## Rules
Fix at the class level (not the instance), with a regression test per fix. `node --check` every touched file. Run `npm run test:affected -- --base HEAD` (or the focused tests) before finishing. Never weaken a gate, budget, rights or reviewer-separation rule. Never hardcode an episode id in engine code or tests (use the tests' episode helpers).

## Final message (<150 words)
Defects found (stage, symptom, root cause), fixes made, tests run and results, anything left for the director.
