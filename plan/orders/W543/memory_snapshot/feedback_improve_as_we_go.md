---
name: improve-as-we-go
description: HARD RULE — fix every real-run issue at the root, add upgrades, AND continuously redesign slow processes (faster/better/parallel) without being asked; user 2026-09-25/26
metadata:
  type: feedback
---

User (2026-09-25): "make sure all fixes and considerations are done as you recommend or think we should do to fix these things and anything else you notice as we run episode 1 aswell just improve everything as we go along".

**Why:** the engine overhaul's point is a reliable, fast, unattended S01–S30 engine; real runs (Titanic Works Video 1) expose the gaps.
**How to apply:** every blocker seen in a real run gets a root-cause engine fix (Luna lane, tests, gate registration) plus any adjacent improvement the director judges worthwhile — don't just patch the channel. Record each lesson in docs/CHANNEL_LAUNCH_PLAYBOOK.md. Related: [[conserve-opus-quota]], [[reference_lane_governance]], [[channel-launch-playbook]].

**HARD RULE (user, 2026-09-26, after a slow day):** "i shouldn't have to tell you to always find the faster better more efficient way and to add upgrades as is needed ... that was allowed and should be a hard rule since you are the main architect." As main architect, continuously optimise the PROCESS itself, not just fix bugs: when a loop is slow (e.g. 10–17 min release per one-line fix, serially discovering blockers one stage at a time), change the process immediately — batch fixes, add fast paths, find blockers ahead in parallel with lanes, push the video forward by hand where the engine stalls — without waiting to be asked. Never repeat a slow cycle more than twice without redesigning it.
