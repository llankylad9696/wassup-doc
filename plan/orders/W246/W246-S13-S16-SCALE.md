# Work order W246-S13-S16-SCALE: find S13-S16 size/time failures at Video 1 scale before the live run does

Worker: gpt-6-luna. Work ONLY in `.worktrees/W246` (fresh at HEAD). ORDER = W246.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W245, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Why
Today the S12 publish overflowed JSON.stringify (V8 string limit about 512 MB), the episode cursor and the gate manifest overflowed too. Video 1's published `candidates.json` is about 320 MB (95 coverage entities, 369 slots, up to 80 candidates per slot). S13 (`author_media_shortlist.mjs`, `lib/pool_index.mjs`), S14 (`fetch_history_media.mjs --strips`), S15 (review) and S16 read and rewrite it and derived files.

## Tasks
1. Build a synthetic batch fixture at Video 1 scale (and at 2x) that passes `pool_index` validation. Run S13, S14 (with materialization stubbed: no downloads/ffmpeg), S15 (reviewer stubbed) and S16 entrypoints on it in a temp dir. Record wall time, peak RSS, and the largest string/JSON each one builds.
2. Fix any overflow, O(n^2) hot spot or memory blow-up you find, without changing outputs (byte-identical on the 1x fixture; add that as a test). Never weaken validation.
3. Report per-stage time and memory at 1x and 2x, plus what you fixed. Name any remaining risk at 2x.

## Rules
- Never write the live channel (`../channels/*`), `.worktrees/ENG-rel`, or another lane worktree. No commits.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, `node build/tools/test_pool_slice_stream.mjs`.
- End with exactly `W246-READY-TO-SHIP: yes` or `W246-READY-TO-SHIP: no`.
