# Work order W173-VERIFIER-LADDER-PROOF — S15 verifier refuses the ladder's bounded proofs; supervisor refuses to reopen

Director: Claude Opus 5.5 (quota nearly exhausted; this order must be self-verifying). Worker: gpt-6-luna (Codex). Work ONLY in `.worktrees/W173` (HEAD = shipped engine incl. W172). Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. NEVER write the live channel `C:\Users\munya\Desktop\TQP hyper\channels\titanic-works`; read it and copy the non-media state you need (job, work orders, stage journal, assets/history/_review/*.json, candidate batch json, review ledgers) into `.worktrees/W173/.tmp/shadow/`. No provider calls.

## Authorization
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". Protected edits authorized; never re-pin gates; never weaken the verifier's truthfulness checks — make the producer truthful and the verifier understand the new ladder outcomes.

## Live evidence (after W172 adoption, 2026-09-30 ~04:10Z)
- S15 draft (media:review:llm) now completes; then the independent verifier `history:review` (build/tools/verify_media_review.mjs:242) fails: "MEDIA REVIEW REFUSED: - b_b0c578fda00f_shot001_historical: bounded-proof passReviews must truthfully reflect provider/query coverage" repeated for many allocations (b_19c0ef4fae51_*, b_bee1a83091cf_*, ...). Full text: channel build/runtime/autopilot_watch.stderr.log.
- Supervisor now reports {"status":"failed-nonretryable","reason":"reapproval predates terminal failure"} and stays parked. Resume audit: "S15 FAILED_NONRETRYABLE ... STOP history:review exit: exit 1"; S14 COMPLETED_STALE class=b cause=review-artifact-materialization AUTO_PROCEED.
- Also seen in stderr: "Error: stage journal lock timeout" and "EPERM: operation not permitted, rename ...episode_cursor.json.<pid>.tmp -> episode_cursor.json" — check whether these are benign contention or cause failures; make cursor writes retry on EPERM (Windows AV/indexer locks) if not already.

## Tasks
1. Find exactly how the W166/W168/W169/W172 ladder (resolve_review_gaps / terminal_review_recovery / terminal_assignment) writes bounded-proof `passReviews` and why verify_media_review judges them untruthful against provider/query coverage (likely: widening passes, archival queries or carried-forward verdicts after W172 not reflected, or coverage recorded for an older batch). Fix the producer so proofs are truthful, and teach the verifier the new ladder outcomes (narrative-broll floor, still-motion, designed registry, generated) without loosening truthfulness.
2. "reapproval predates terminal failure": make the supervisor reopen automatically when the failure was recorded under an older engine tree or the failing verifier's inputs changed (standing grant covers reapproval; record it via the supported authority path, never hand-edit job records). Once per engine tree, repeat-guarded. Tests.
3. Shadow proof: on the copied state, run the S15 verifier (and the draft step with stubbed providers/ledger verdicts if needed) and show `history:review` passes. Report counts per rung and moving-footage share.

## Acceptance
Shadow transcript summary, focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, preship guards + affected tests (hardening all-suite may refuse dirty tree; say so). Defect ledger rows. Report: root cause, files, tests, shadow result, expected live behaviour. End with exactly one line `W173-READY-TO-SHIP: yes` (tests pass AND the verifier passes on the shadow) or `W173-READY-TO-SHIP: no`.
