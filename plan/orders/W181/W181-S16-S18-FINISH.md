# Work order W181-S16-S18-FINISH — fix the two W180 blockers so S15 hands straight to S16-S18

Worker: gpt-6-luna. Work ONLY in `.worktrees/W181` (fresh at current HEAD with the uncommitted W180 changes applied; build on them). Read and follow `plan/orders/_common_auth_20260930.md` (authorization, rules, acceptance). ORDER = W181.

## Evidence (plan/orders/W180/W180.report.md)
1. Canonical S16 apply blocked: candidate batch bound to plan hash `200e...`, copied current plan is `f2e...`. Find why the plan hash changed after S12 bound the batch (S09 re-run? projection sidecar? W168/W175 plan edits) and make the binding survive non-semantic plan changes (bind to the semantic plan identity the batch actually depends on), or re-bind through the supported path. Never loosen to "any plan".
2. S18 diagnostic blocked four consecutive evidence cards. The ladder/treatment planner must choose varied treatments (W169 variety guards) so this cannot happen.
3. Live job now: S15 loops review, widen, review with rate-limit deferrals ("REVIEW_FRONTIER_BOUNDS_EXHAUSTED", "preserved 93 provisional... 74 beat(s) remain unresolved", "SEMANTIC_PASS_GRAPH_INFEASIBLE"). Make it bounded: once widening bounds are exhausted the ladder resolves the rest in the same pass, with no further S12 widening cycles.

## Proof
Re-copy the CURRENT live state and run the shadow S15, S16, S17 (stub), S18 to PASS, with supervisor_probe showing S19 claimable. Report rung mix and moving-footage share.

## Authorization and rules (shared by W181-W184)
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". User 2026-09-30 (verbatim excerpt): "I need you to optimise everything, how the keys work and rotatate properly so a review takes minutes not hours, Making sure wall clock time is as low as possible per episode, making sure this system is good for episode to episode channel to channel project to project It needs to be a reliable system that adapts".

Protected edits authorized; never re-pin gates by hand; never weaken truthfulness/rights/secret checks; never print or persist key values. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. NEVER write the live channel `C:\Users\munya\Desktop\TQP hyper\channels\titanic-works` (read it, or copy non-media state into your worktree .tmp/shadow/).

Parallel lanes: W181 owns S15-S18 apply/census files; W182 owns LLM client, rate tracker, key pool, review concurrency; W183 owns S19-S30; W184 owns S12 sourcing providers. Stay in your area; if you must touch another area keep the change minimal and say so.

## Acceptance (all)
Focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, `npm.cmd run test:blueprint` (no hardcoded EP ids in new files; synthetic-fixture tests go on the existing allow-list with a reason), defect ledger row(s). A protected gate pin left untouched is NOT a reason to answer "no". Report concisely. End with exactly one line `<ORDER>-READY-TO-SHIP: yes` or `<ORDER>-READY-TO-SHIP: no`.
