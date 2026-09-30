# Work order W172-S15-LADDER-LIVE — the W166 ladder never runs live: the review draft step exits 1 first

Director: Claude Opus 5.5 (quota nearly exhausted; this order must be self-verifying). Worker: gpt-6-luna (Codex). Work ONLY in `.worktrees/W172` (HEAD = shipped engine with W166-W171). Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. NEVER write the live channel `C:\Users\munya\Desktop\TQP hyper\channels\titanic-works`; you may read it and copy the state files you need (job, work orders, stage journal, assets/history/_review json, candidate batch json — not media binaries) into a scratch directory under `.worktrees/W172/.tmp/` for a shadow run. No provider calls (stub providers in the shadow run; use existing ledger verdicts).

## Authorization
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". User 2026-09-30 (verbatim): "make sure this is hard wired to always be the case for this video and all future videos". Protected edits authorized; never re-pin gates.

## Live evidence (engine with W166-W169 adopted 2026-09-30 ~02:00Z)
- Supervisor reopened the job, ran quality-gap recovery ("qualityGapRecovery":true,"widenedGaps":167) through S12-S14, then S15 again.
- build/runtime/autopilot_watch.stderr.log: "llm_review_media: preserved 68 provisional review selection(s); 167 beat(s) remain unresolved and cannot be applied." / "SEMANTIC_PASS_GRAPH_INFEASIBLE -- refusing to write a selection set that cannot satisfy MAX_ASSET_REUSE 3 / MIN_REUSE_GAP 4." / "recorded 329 current review-quality gap(s)".
- Work order WO-EP001-S15-RUN_STAGE_WORKFLOW-c6bc0bfb1a5a2871 (step draft-independent-media-review, script media:review:llm) failed: "nonretryable: media:review:llm exit: exit 1" at 2026-09-30T03:28Z. Job failed-nonretryable at S15 again; provisional selections fell from 85 to 68.
- After the W170 release was adopted (~02:34Z) the job did NOT reopen (engine fingerprint changed again). Resume audit: "S15 FAILED_NONRETRYABLE ... STOP workflow order ... is failed". S12-S14 are COMPLETED_VALID (reuse).

## Tasks
1. Root cause: why does media:review:llm exit 1 on an infeasible selection graph instead of sealing the provisional selections + gaps and handing unresolved beats to the W166/W168/W169 ladder (role floors, narrative-broll, still-motion, designed registry, generated last)? The ladder must run whenever review completes, feasible or not. Infeasibility caused by reuse limits (MAX_ASSET_REUSE 3 / MIN_REUSE_GAP 4) must be resolved by the ladder filling the conflicting beats with other rungs, not by failing. Also check why provisional selections dropped 85 -> 68 (widening should never lose earlier accepted picks).
2. Reopen policy: a failed-nonretryable job whose failure was recorded under an older engine tree hash must reopen once per new engine fingerprint (bounded by the existing repeat guard), not once ever. Tests.
3. Shadow run: on the copied Video 1 state with stubbed providers and existing ledger verdicts, run the S15 workflow end to end and show it completes (S15 COMPLETED, S16 claimable) with the rung mix and moving-footage share. This is the acceptance proof; a fixture-only pass is not enough.
4. Make sure the reused-verdict path does not re-spend review calls on already-reviewed pairs.

## Acceptance
Shadow-run transcript summary, focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, and `bash plan/tools/preship_check.sh <last release commit>` guards + affected tests (the hardening all-suite may refuse the dirty tree; report that separately). Defect ledger rows. Report: root cause, files changed, tests, shadow-run result, expected live behaviour after adoption. End the report with a single line `W172-READY-TO-SHIP: yes` or `W172-READY-TO-SHIP: no` (yes only if the shadow run completed S15 and tests pass).
