# Work order W238-SHIP-PRECHECKS: ship failures must surface in seconds, not after 30 minutes

Worker: gpt-6-luna. Work ONLY in `.worktrees/W238` (fresh at HEAD). ORDER = W238.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W237, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Live evidence (2026-10-02)
- A ship ran 30 min of preship and release, then adopt failed with "REFUSED: Invalid string length" (gate manifest 536.9 MB). Another ship was refused at sync for dirty channel files. Both were knowable at second zero.
- `ship_release.sh` adopt hid failures behind a pipe (backlog 29).
## Tasks
1. Add a ship preflight (first step, under 30 s) that runs every check that does not need the release: channel git cleanliness exactly as `channel_sync` judges it; every channel JSON the adopt/sync path reads stays under a safe size margin (e.g. 400 MB) and parses; active delegation present with `protected-gate-repin`; autopilot stop feasibility. Fail with the exact reason.
2. `set -o pipefail` (or explicit status checks) everywhere in `plan/tools/ship_release.sh`; adopt/sync/invalidation failures propagate. Fixed-string greps (`grep -F`) for `[ship` lines.
3. Optional `--then-invalidate-s12 "<reason>"` flag: after adopt, with the autopilot still stopped, run `npm run history:invalidate` before restart (used today by hand twice).
4. Tests for each (shell fixtures in the existing ship tests style).

## Rules
- Never write the live channel (`../channels/*`), `.worktrees/ENG-rel`, or another lane worktree. No commits.
- Acceptance: focused tests, `node --check` on changed files, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`.
- End with exactly `W238-READY-TO-SHIP: yes` or `W238-READY-TO-SHIP: no`.
