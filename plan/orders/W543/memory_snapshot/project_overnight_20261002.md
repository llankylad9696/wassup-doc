---
name: project-overnight-20261002
description: "The user left me overnight on 2026-10-02 at ~02:00 to finish Video 1 (EP001) and optimise speed and efficiency, without getting stuck in loops"
metadata:
  node_type: memory
  type: project
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-10-02T00:01:50.792Z
---

User 2026-10-02 ~02:00 (verbatim): "Is s12 moving as we want it now I'm leaving you to work overnight now don't get stuck in loops focus on finishing episode 1 and optimize all that can be in terms of speed and efficiency".

**State at handover:**
- Release 06d9e8f is live (W209 adapters, W210 tiers, W213 routing, W214 coalesced checkpoint and stream fix, W215 harvest always settles).
- S12 resumed at 02:01 after a 16-minute CPU-bound startup.
- W217 (profile S12 startup) is running.
- W216 (offline dry run) is parked: backlog item 31.

**How to apply:**
- Finishing Video 1 comes first. Watch S12, then S13-S30.
- Ship a fix only when a stage is actually blocked or the speed gain is clearly worth one ~40-minute release interruption. Batch the fixes.
- Never repeat the same failing fix more than twice; change approach.
- Before each ship: `git branch --show-current` must be codex/astra, plus the focused tests.
- At S16, run the Modal real-chapter probe (backlog item 9).
- Morning report: what finished, timings, open issues.

Related: [[project-post-video1-backlog]], [[feedback-review-gated-sourcing]], [[feedback-ship-release-workflow]].

**03:30 update:**
- S12 on 06d9e8f searched 554 jobs, then livelocked at 100% CPU with no writes. I killed it, and the autopilot is STOPPED (job `failed-nonretryable` at S12).
- main f34c713 is committed but not shipped: W217 (startup 142 s to 24 s) plus the stream.json first-read fix.
- W218 (review gate waits for the real consumer outcome) is NOT shipped as-is: its tiers are per provider and pass, about 100 per entity.
- W219 is running in `.worktrees/W219` (W218 applied on top). It adds 3 coarse tiers and fixes the livelock: dirty-slice delivery, no setTimeout(0) loop, deadline on its own timer.
- The full plan is 14,112 jobs. When W219 is ready: integrate, run the focused tests, ship (the ship restarts the autopilot), then watch S12.
