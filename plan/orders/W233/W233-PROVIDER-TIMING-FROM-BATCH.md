# Work order W233-PROVIDER-TIMING-FROM-BATCH

Worker: gpt-6-luna. Work ONLY in `.worktrees/W233` (fresh at HEAD). ORDER = W233.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W231, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Task (redo of W230)
Read `../channels/titanic-works/assets/history/_review/candidates.json` (read only; about 323 MB, so use a streaming JSON reader or `--max-old-space-size`). Use the `providersAttempted` rows (returnedCount, status) and the candidate `fetchedAt` timestamps, plus the stderr provider failures in `../channels/titanic-works/build/runtime/autopilot_watch.stderr.log` (grep only).
- Compute per provider: jobs, hit rate, candidates per job, failure counts by code, and any timing you can derive.
- Propose data-driven per-provider concurrency and time budgets in `build/config/provider_rate_limits.json`, within each providers published free limits.
- Also make S12 persist a compact per-provider timing summary at publish (`assets/history/_review/s12_provider_timing.json`), so future runs keep this data after the checkpoint is deleted.

## Rules
- Never write the live channel `../channels/titanic-works` (read or copy only). No commits. Never print or persist secret values. Never change `.env`.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, and `node build/tools/test_execution_blueprint.mjs`. `affected_tests` may fail only on `test_pipeline_e2e_fixture.mjs`, if the pinned HyperFrames package is missing in the worktree; report it.
- No hardcoded episode ids.

End with exactly `W233-READY-TO-SHIP: yes` or `W233-READY-TO-SHIP: no`.
