# Overnight plan — 2026-09-26 → Monday 2026-09-28 (director: Claude Opus 5.5)

User mandate (verbatim, 2026-09-26 evening): "I now want to leave you working overnight and expect a report in the morning ... you have full permission ... find the best efficient way to work and proceed ... I am hoping to start getting full videos done by monday morning ... You are the architecht with full authority to change anything or upgrade anything or fix anything any permissions you need you have them. Just make sure wall clock time is as low as possible, the agent works reliably episode to episode, channel to channel, project to project after this overhaul with no issues. I should be able to 'set and forget'"

Routing (user): Codex = Luna only (gpt-6-luna, priority). Agent.Space = any tier; ASTRA is the flagship for decisions/reviews, Sol/Luna as useful; Agent.Space Luna also covers Codex quota exhaustion.

## Goal
1. Video 1 (Titanic Works EP001, job folder production/jobs/titanic-works-v1) through S30, delivered to videos/EP001 — no upload/publish.
2. Engine set-and-forget: episode→episode, channel→channel, project→project.

## Working method (efficiency rules)
- Fix the failure CLASS, never the instance; one-time sweeps for leftovers.
- Batch fixes per release; preship gate (plan/tools/preship_check.sh) before every release; never ship a blind 15-20 min release.
- Lanes (Codex Luna) for bulk engineering; Astra (Agent.Space) for independent review/decisions; Opus for architecture + creative direction.
- Never edit a running bash script (lane.sh, ship_release.sh). Queue edits in "Pending edits" below.
- Keep this file current; it is the resume point after context compaction.

## Pending edits (apply when safe)
- plan/tools/lane.sh: add "The model request could not be completed" to agent_space_transient (W89/W90 lanes are using it).

## State log
- 21:01 release 11d9893 (W91 + Agent.Space transient retry) shipping; 2b16983 (Codex-direct Luna route) queued for the next release.
- S06: queries+research complete; script author re-runs after the release.
- Lanes running: W89 (S07-S30 readiness walk), W90 (30 stages -> 10 phases).

## Morning report checklist
Video 1 stage reached + artifacts; releases shipped; classes fixed; lanes integrated; open risks; what the user must do (if anything).
