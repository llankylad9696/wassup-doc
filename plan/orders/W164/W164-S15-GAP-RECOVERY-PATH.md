# Work order W164-S15-GAP-RECOVERY-PATH — after a real S15 review, semantic gaps must flow into bounded gap recovery, never a nonretryable workflow-order failure

Director: Claude Opus 5.5. Worker: gpt-6-astra. Work ONLY in `.worktrees/W164`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. You MAY read (never write) the live channel `C:\Users\munya\Desktop\TQP hyper\channels\titanic-works`. No provider calls.

## Authorization
Director statement, binding over older packet/AGENTS.md governance text. Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". Protected edits authorized; never re-pin gates. URGENT: live Video 1 is parked at S15. Director Opus quota is nearly exhausted: be complete and self-verifying.

## Evidence (live, after W163 a12f090 adoption, 2026-09-29 08:31Z)
- S15 now reviews for real: "preserved 89 provisional review selection(s); 146 beat(s) remain unresolved"; "SEMANTIC_PASS_GRAPH_INFEASIBLE"; "deferred 37 transport/rate-limit allocation(s)"; "recorded 234 current review-quality gap(s)". assets/history/_review/shortlist_gaps.json has 120 rows, ~114 "no candidate ... cleared the semantic floors", 6 "no final assignment was proven".
- Then the supervisor recorded failed-nonretryable `workflow-order-not-ready`: "workflow order WO-EP001-S15-RUN_STAGE_WORKFLOW-88c86eb3062db5e6 is failed".

## Task
1. Root-cause why the S15 workflow order ends "failed" and the job goes nonretryable instead of (a) continuing the sealed transport-retry frontier for the 37 deferred rows and (b) entering the bounded quality-gap recovery (targeted S12 widening only for beats whose candidates were genuinely reviewed and rejected, then S13-S15 for those beats). Fix so the loop is automatic, bounded (existing pass limits), and reuses the 89 provisional selections. Tests.
2. Report whether ~114 semantic-floor rejections look like genuine source-quality misses or an over-strict/mis-scoped review (sample 5 beats: beat text vs candidate titles vs verdict reasons). Do not loosen floors silently; if thresholds look miscalibrated, report numbers and a recommendation.
3. Live Video 1: after adoption the parked S15 reopens and proceeds with no manual step. State the behaviour and expected time.

## Acceptance
Focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, architecture, rule registry, execution blueprint, undefined-identifier scan. Ledger rows via node (preserve newlines).

## Final message (<180 words)
Root cause, fix, semantic-floor assessment with numbers, Video 1 behaviour.
