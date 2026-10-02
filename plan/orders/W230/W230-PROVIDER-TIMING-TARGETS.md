# Work order W230-PROVIDER-TIMING-TARGETS

Worker: gpt-6-luna. Work ONLY in `.worktrees/W230` (fresh at HEAD). ORDER = W230.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W227, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Problem (backlog item 4)
Per-provider search, download and probe timings vary widely (Openverse, Unsplash and Smithsonian are slow; NARA, Pexels and Pixabay are fast). Use the Video 1 S12 data.

## Tasks
- Read the live checkpoint `../channels/titanic-works/assets/history/_review/pool_candidate_checkpoint.json` (read only; completedAt timestamps plus failures).
- Compute per provider: p50/p95 latency, failure rate, hit rate and candidates per job.
- Write the data-driven per-provider concurrency and time budgets into `build/config/provider_rate_limits.json`, within each providers published free limits.
- Feed hit rate into the tier ranking only as advisory config, never hardcoded.
- Report the table.

## Rules
- Never write the live channel `../channels/titanic-works` (read or copy only). No network unless stated. No commits. Never print or persist secret values.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, and `node build/tools/affected_tests.mjs --base HEAD`.
- No hardcoded episode ids.

End with exactly `W230-READY-TO-SHIP: yes` or `W230-READY-TO-SHIP: no`.
