---
name: project-readiness-20261002
description: 2026-10-02 the user stopped Video 1 for a full end-to-end readiness pass with real live tests; plan of record plan/READINESS_20261002.md (Astra-reviewed); EP001 restarts at S09 only after "go"
metadata:
  type: project
---

User 2026-10-02 (verbatim excerpt): "Maybe we should stop episode 1, do a full clean of the architechture of the system how it works end to end making sure it is COMPLETELY working end to end and THEN run episode 1 ... you can do live calls ... I give you the budget to do so not synthetic tests real tests. With ASTRA saving opus quota. For episode 1 just keep script and voice over etc".

**State:**
- EP001 autopilot stopped 19:0x on 2026-10-02 at S12. S01-S08 outputs are kept.
- Plan of record: `plan/READINESS_20261002.md` (gap classes, workstreams, Astra review = revised waves).
- Wave 0/1 lanes:
  - W260 integration of held patches;
  - W261 capability reachability (why S09 planned no 3D, plus every other unreachable capability);
  - W262 state lifecycle;
  - W263 execution resilience;
  - W264 security/compliance;
  - W265 contracts/observability;
  - W266 render/audio;
  - also running: W255 (S12 search/assembly split), W256 (invocation ledger segments), W257 (all-provider docs audit), W258 (3D).
- Wave 2: packaging/delivery, release/recovery, cross-niche creative QA, qualification: a real short S01-S30 episode, then a shadow EP001 S09-S30, then an Astra "go".

**How to apply:**
- Do not restart EP001 until the exit criteria in the plan are met and Astra says go.
- After compaction, read the plan file and the lane reports.

Related: [[feedback-astra-for-decisions]], [[feedback-fix-providers-not-remove]], [[project-post-video1-backlog]].

2026-10-02 ~21:00 user decisions: APPROVED the W270 P00-P13 sourcing-first engine (plan/orders/W270/STAGE_PLAN.astra.md) plus addendum (treatment opportunities in P03, two-pass P07 base+overlay allocation, channel builder + visual signature with mandatory essentials). Word-level timing is the pacing truth (no phoneme gate). Qualify ALL 51 disabled treatments in parallel so every treatment is always usable ("full real deal final agent"). Target: Hoover restart by Mon 2026-10-05 night, before Opus reset Wed 2026-10-07 18:00 UTC. Treatment baseline harness: build/tools/render_treatment_fixture.mjs (GPU render + Gemini contact-sheet review); output plan/orders/W271/.

2026-10-03 ~10:05 user:
- Titanic Works channel profile APPROVED. Build ChannelProfileV2 with the channel builder; essentials: 3D cutaways, maps, charts, count-up, tracked tags, before/after. Record this user statement as the approval.
- FINAL CLEANUP requested once green: lean docs (AGENTS.md etc.) for the P00-P13 system only; remove stale worktrees, branches, old work orders, bloat; no stale files on C:. Runs must never reach old-system state, and nothing may point to the old system.
- Deletions outside the repo: show the list first (2026-09-23 wipe rule).

2026-10-03 ~16:50 (user): "go with your recommendation, start as soon as essentials pass".
- EP001 starts as soon as every Titanic Works essential family has at least one qualified treatment: 3D, maps, data-viz, tracked tags, before/after.
- Treatments that still fail stay blocked, and the treatment ladder falls back to the next qualified one. Their fixes ship in a later release.
- Repo cleanup (W326, Luna) runs in parallel. The user wants only the final P00-P13 agent left in Wassup Doc: no S01-S30 mentions, no stale docs, no old build content.

2026-10-03 (user): "approve remote once you are sure it is perfectly safe to do so".
Applies once the engine is final: W326 merged, docs current, guard reports zero findings, suite green.
1. Fast-forward local main to codex/astra (main is an ancestor). Switch the checkout with symbolic-ref, so no files change.
2. Before deleting any branch, local or remote, that is not merged into main, tag its tip as archive/<branch> and push the tags. Nothing is lost.
3. Push main to origin, then delete the stale remote branches (Build-1*, chatgpt/*, codex/*, openai/*) and the stale local branches and worktrees.
