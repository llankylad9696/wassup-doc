# Work order W248B-S24-S25-RISKS: measure the two scale risks W248 found, without a real render

Worker: gpt-6-luna. Work ONLY in `.worktrees/W248`. ORDER = W248B.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W250, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Scope (narrow)
Your W248 static inspection flagged: S24's near-duplicate audit compares thumbnail pairs within each chapter, and S25 retains full child output while assembling. HyperFrames is unavailable in the worktree, so do not render.
1. S24: call the near-duplicate audit function directly on synthetic thumbnails (small PNGs generated with `sharp`) at Video 1 scale (12 chapters, about 30-60 shots per chapter) and 2x. Measure time and RSS. If it is O(n^2) and above 60 s at 2x, fix it with identical results (test).
2. S25: find where full child output is retained. Measure with a stub child that prints 50 MB and 200 MB of output. If memory or string length can blow up, cap or stream the retained output while keeping whatever the stage records (hashes, tails); test.
3. Report numbers and fixes.

## Rules
- Never write the live channel, `.worktrees/ENG-rel`, or another lane worktree. No commits. HARDCODED gate files may be edited in the worktree only; say which.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`.
- End with exactly `W248B-READY-TO-SHIP: yes` or `W248B-READY-TO-SHIP: no`.
