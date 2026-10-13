---
name: feedback-fresh-worktrees
description: Every lane runs on a fresh worktree at current verified HEAD; retire lane worktrees right after integration (plan/tools/retire_worktrees.sh) — never reuse stale ones
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-09-30T18:28:58.144Z
---

User 2026-09-30: "why do we still have stale old worktrees why aren't we just working on our current fresh verified worktree". 63 worktrees had accumulated; W181 refused to work in W180's stale worktree (runtime SHA != HEAD).

**Why:** stale worktrees waste time (lane refusals, wrong base) and disk.

**How to apply:** new lane = new worktree from current HEAD via prepare_lane_worktree.sh; carry prior uncommitted work over as a patch; after committing a lane's diff, immediately run plan/tools/retire_worktrees.sh <name> (junction-safe). Keep only ENG-rel + active lanes. Related: [[feedback-parallel-and-clean]], [[feedback-never-recycle-links]].
