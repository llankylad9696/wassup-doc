## Authorization and rules (shared by W181-W184)
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". User 2026-09-30 (verbatim excerpt): "I need you to optimise everything, how the keys work and rotatate properly so a review takes minutes not hours, Making sure wall clock time is as low as possible per episode, making sure this system is good for episode to episode channel to channel project to project It needs to be a reliable system that adapts".

Protected edits authorized; never re-pin gates by hand; never weaken truthfulness/rights/secret checks; never print or persist key values. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. NEVER write the live channel `C:\Users\munya\Desktop\TQP hyper\channels\titanic-works` (read it, or copy non-media state into your worktree .tmp/shadow/).

Parallel lanes: W181 owns S15-S18 apply/census files; W182 owns LLM client, rate tracker, key pool, review concurrency; W183 owns S19-S30; W184 owns S12 sourcing providers. Stay in your area; if you must touch another area keep the change minimal and say so.

## Acceptance (all)
Focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, `npm.cmd run test:blueprint` (no hardcoded EP ids in new files; synthetic-fixture tests go on the existing allow-list with a reason), defect ledger row(s). A protected gate pin left untouched is NOT a reason to answer "no". Report concisely. End with exactly one line `<ORDER>-READY-TO-SHIP: yes` or `<ORDER>-READY-TO-SHIP: no`.

Never write tests that only pass while changes are uncommitted (e.g. asserting a file differs from HEAD). Tests must pass after the director commits your diff.
