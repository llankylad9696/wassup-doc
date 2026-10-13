---
name: feedback-fix-the-class
description: User called out repeated stale-tree/path fixes as time-wasting; fix the design flaw behind a failure class, not each instance
metadata:
  type: feedback
---
When a failure repeats in a new form (stale trees, wrong paths, leftover state), stop patching instances. Find and remove the design flaw that produces the class, then do a one-time sweep for remaining leftovers.

**Why:** On 2026-09-26 the user asked why we "keep encountering stale or outdated branches or trees... pointing to the wrong place". Several release cycles were lost to symptoms of one flaw: the channel received the engine by git merge. The fix that removed the class was an overlay sync (commit 853ff14). A pre-ship gate was also added (plan/tools/preship_check.sh).

**How to apply:** After the second failure in the same family, write down the shared root cause and fix it structurally before continuing. Tell the user plainly when they are right. Related: [[feedback-improve-as-we-go]], [[feedback-ship-release-workflow]].

2026-09-27, user (verbatim): "I don't want the fixes just for now it must be for the full system for full future proofing use". Every live failure must leave three things:
- an engine class fix;
- a regression test (preship enforces this, W119);
- a row in docs/DEFECT_LEDGER.md.

The permanent S01–S30 two-channel fixture run in the release suites catches downstream breakage before it reaches a channel.

2026-10-03: Luna lanes that pass their unit tests still shipped runtime crashes. W339 had a TDZ error and an undefined variable, and W330 caused a map hang. Each crash cost a full 35-minute GPU qualification run.
- For any lane that touches a render or review harness, run a live smoke test of the changed path before launching qualification. For example, review one contact sheet with node.
- Never run plan/tools/preship_check.sh in the main checkout. Its `npm ci` wipes the shared node_modules; it now refuses with exit code 64.
