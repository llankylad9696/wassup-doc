---
name: feedback-parallel-and-clean
description: HARD RULE: any work that can run in parallel must be running now (lane or myself), incl. "backlog" fixes independent of the live job; no stale leftovers
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-09-27T11:03:32.680Z
---

Everything that can run at the same time must run at the same time, and the system must have no stale leftovers from previous runs or the prototype.

User (verbatim, 2026-09-27): "everything that can be worked on at the same time to bring us to completion should be that has always been the rule" and "there should be no stale things or leftovers from previous runs or even the prototype all should be clean and smooth".

**Why:** On 2026-09-27 the director fixed Video 1's S09 blockers one release at a time, about 12 minutes each, while no lanes ran. Each fix exposed the next stale item: a lock file, spent retry markers, a repair record, a probe reading pre-sync config. The user saw this as looping.

**How to apply:**
- While a live job is blocked, also run offline dry-run lanes over the downstream stages, so their defects are fixed before the job reaches them.
- Run cleanup, design and review lanes in parallel with those.
- Integrate lane fixes as a batch and ship one release, not one release per fix.
- Stale state is cleaned by a single sweeper (W114, `build/tools/lib/stale_state.mjs`), not by patching each instance.

Related: [[feedback-fix-the-class]], [[feedback-improve-as-we-go]].

Docs are part of "clean". User (verbatim, 2026-09-27): "have you been updating everything relevant with where we stand now?" The answer was no. About 50 prototype-era docs had rotted, and a lane refused work because of a stale AGENTS.md routing rule. The W116 lane consolidates the docs. From now on, update the canonical docs in the same commit as any behaviour or routing change.

**2026-09-28 addendum:** user checked mid-day whether work was still maximally parallel — it wasn't (only 1 lane while 3 were ready). Rule: dispatch every lane whose prerequisites are met immediately, including during a release (the release marker throttles lane tests; read/code phases don't contend). "Wait for the release" is not a reason to hold ready lanes. Use Agent.Space/Astra for independent reviews of high-stakes changes (evidence/recovery tools) in parallel with integration.

**2026-10-02:** the user asked for Luna lanes to work the backlog in parallel whenever they don't affect Video 1. On quota: "I don't mind it running out before wednesday but only if video 1 is complete by then" (the weekly limit resets Wed 2026-10-07 18:00 UTC). Keep about 4 lanes busy on isolated worktrees, ship their work only at safe points, and keep Opus usage lean.

**2026-10-02 (user had to remind me twice: "why do i have to keep reminding you"):** lanes launched with `nohup ... &` finish silently and sat idle for about an hour.
- Launch every lane via the Bash tool with `run_in_background: true` (one task per lane), so each completion notifies me.
- On every lane notification: integrate or hold, then dispatch the next backlog item in the same turn. Keep about 5 lanes busy while quota allows.

**2026-10-11 HARD RULE (user):** "do the channel-side adoption reuse fix now in parallel in fact as a hard rule anytime there is work to be done in parallel make sure it is being done". A fix noted as "backlog" while it is independent of the running job is NOT backlog: start it (lane or myself) in the same turn. Before ending any turn, check: is every independent ready item running?
