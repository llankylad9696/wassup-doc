# Work order W246B-SCALE-RUNS: run S13 and S14 at Video 1 scale (the measurement W246 skipped)

Worker: gpt-6-luna. Work ONLY in `.worktrees/W246`, keeping your batch_hash change. ORDER = W246B.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W247, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Scope (narrowed; finish this, do not stop at partial)
1. Generate a synthetic S12 batch at Video 1 scale with the real harvester, not by hand: call `harvestPoolFirst` (see `build/tools/test_pool_slice_stream.mjs` makePlan/harvestArgs for the fixture pattern) with a stubbed `search` over a plan of 95 coverage entities and 369 slots, returning about 100 candidates per job. Write the batch with the real publish path to a temp dir. Report its size.
2. Run `lib/pool_index.mjs` (the S13 index build) and `author_media_shortlist.mjs` logic on it (directly, via exported functions, if the CLI needs stage capability). Record wall time and peak RSS (`process.memoryUsage().rss` sampled, or `/usr/bin/time`-like measurement in node).
3. If anything fails or exceeds 4 GB RSS / 10 minutes, fix it without changing outputs.
4. Report the numbers. S15/S16 are optional; skip them if time is short.

## Rules
- Never write the live channel (`../channels/*`), `.worktrees/ENG-rel`, or another lane worktree. No commits.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_pool_slice_stream.mjs`.
- End with exactly `W246B-READY-TO-SHIP: yes` or `W246B-READY-TO-SHIP: no`.
