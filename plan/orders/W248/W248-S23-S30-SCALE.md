# Work order W248-S23-S30-SCALE: find S23-S30 size/time failures at Video 1 scale before the live run does

Worker: gpt-6-luna. Work ONLY in `.worktrees/W248` (fresh at HEAD). ORDER = W248.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W247, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Why
Today S12, the episode cursor and the gate manifest each overflowed the V8 string limit (about 512 MB) at Video 1 scale. Video 1 has 95 coverage entities, 369 slots and about 12 chapters; S23-S30 (composition, render audits, final mix, delivery, metadata/credits, project close) have not run on it yet.

## Tasks
1. Read `production/EXECUTION_MAP.json` for S23-S30 inputs/outputs. Build a synthetic fixture at Video 1 scale (and 2x) from the S22 output shape. Run each stage entrypoint in a temp dir with providers and model calls stubbed and renders replaced by tiny real HyperFrames renders with `--gpu` only where a stage truly needs pixels. Record wall time, peak RSS and the largest string/JSON each builds.
2. Fix any overflow, O(n^2) hot spot or memory blow-up without changing outputs (byte-identical on the 1x fixture; add that as a test). Never weaken validation or quality floors.
3. Report per-stage time and memory at 1x and 2x, what you fixed, and remaining risks.

## Rules
- Never write the live channel (`../channels/*`), `.worktrees/ENG-rel`, or another lane worktree. No commits.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, `node build/tools/test_pool_slice_stream.mjs`.
- End with exactly `W248-READY-TO-SHIP: yes` or `W248-READY-TO-SHIP: no`.
