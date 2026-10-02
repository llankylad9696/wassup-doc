# Work order W239-YOUTUBE-EXCERPT-TEST: fix the pre-existing youtube_excerpt_pool_pipeline test failure

Worker: gpt-6-luna. Work ONLY in `.worktrees/W239` (fresh at HEAD). ORDER = W239.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W237, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Evidence
- `engine/tests/youtube_excerpt_pool_pipeline.test.mjs` fails with "S18 visual validator requires the resolved dom..." (backlog item 30). It is pre-existing and keeps showing up as noise in releases.
## Tasks
1. Reproduce, find the root cause (fixture vs real defect). Fix the real defect if it is one; never weaken the S18 validator.
2. Make the test pass; report the cause in two sentences.

## Rules
- Never write the live channel (`../channels/*`), `.worktrees/ENG-rel`, or another lane worktree. No commits.
- Acceptance: focused tests, `node --check` on changed files, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`.
- End with exactly `W239-READY-TO-SHIP: yes` or `W239-READY-TO-SHIP: no`.
