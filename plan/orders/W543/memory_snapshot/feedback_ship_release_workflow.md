---
name: ship-release-workflow
description: How to ship engine fixes to a channel mid-run (ship_release.sh) and the traps hit on 2026-09-26
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-09-26T09:37:08.996Z
---

Ship every engine fix with `bash plan/tools/ship_release.sh <slug> <EP>` (release pinned to the tested commit, tag, sync, adopt, restart; `--restart-only` after publishing a job revision). A release takes 10-17 min (stress rounds when supervisor/lease paths change), so batch fixes when the job is not blocked.

**Why:** On 2026-09-26 six ship cycles were lost to channel files the sync treated as dirty (inbox revision, episode folders, doctor report, provider spec snapshots) — each found only after a full release. The script now pre-checks dirtiness before building.

**How to apply:**
- Never edit a bash script that is running (`plan/tools/ship_release.sh`, `plan/tools/lane.sh` while any lane runs): bash reads by byte offset. Stage the edit (e.g. .tmp/lane.sh.pending) and apply when idle.
- Dry-run likely blockers against the real channel (statusEntries with the incoming policy, `buildChannelDoctorReport`) before shipping; delete any report the dry-run writes.
- Runtime observations/outputs belong in `engine_tree_policy.json` runtimeStatePaths, never tracked engine content.
Related: [[improve-as-we-go]], [[lane-governance]]

- 2026-09-26: ship_release.sh now runs plan/tools/preship_check.sh first. It runs affected tests since the last shipped release plus the blueprint and architecture scanners, in parallel, in 30s to 3 min. Channel sync overlays engine-owned files from the release (merge -s ours for ancestry), so merge conflicts and stale channel-side deletes cannot happen.

- 2026-10-01: before shipping, batch-check with the EXACT preship command: `node build/tools/affected_tests.mjs --preship --base <source commit from last "release: engine ... from <sha>" subject> --head HEAD`. Plain test:affected against the release commit misses tests and forces one failure per ship.

**2026-10-02 incident:** a stray `git checkout <sha> --` in the main checkout detached HEAD to an old engine, and the next ship began releasing that old tree. I caught it at engine:release and killed it before sync. Rules: never run checkout or switch in the main checkout to inspect old code. Use `git show <sha>:path` or a throwaway worktree. Before every ship, assert `git branch --show-current` is the working branch.

**2026-10-02:** user called reships "some of the longest wall clock time wastes". Measured 47-55 min: preship 23 (same suites as release since W223), release 24 (affected-tests 9 duplicates suite:all), stop/sync/adopt 10. W235 (fast ship, target ≤20 min) dispatched. Batch fixes; avoid ships for anything not blocking.
