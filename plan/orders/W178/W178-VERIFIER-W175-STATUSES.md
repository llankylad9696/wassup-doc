# Work order W178-VERIFIER-W175-STATUSES - live S15 verifier refuses the W175 ladder statuses; prove with shadow_s15 on the CURRENT live state

Director: Claude Opus 5.5 (quota nearly exhausted; self-verify). Worker: gpt-6-luna (Codex). Work ONLY in `.worktrees/W178` (HEAD = shipped engine incl. W175/W176/W177). Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. NEVER write the live channel `C:\Users\munya\Desktop\TQP hyper\channels\titanic-works`; copy its CURRENT non-media state (it changed since W174/W175 shadows) into `.worktrees/W178/.tmp/shadow/`. No provider calls.

## Authorization
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". Protected edits authorized; never re-pin gates; never weaken verifier truthfulness.

## Live evidence (2026-09-30 ~12:10Z, engine incl. W175)
Job reopened (W176 works). S15 draft: "preserved 100 provisional review selection(s); 67 beat(s) remain unresolved"; "current semantic/reuse gaps are sealed; handing the incomplete assignment to bounded S15 recovery". Then `independent-media-review` (history:review, build/tools/verify_media_review.mjs) refused; job failed-nonretryable. Refusal counts (latest block in channel build/runtime/autopilot_watch.stderr.log):
235 "ladder allocation does not identify the current candidate row identity or its rung evidence"; 162 "recorded rung evidence differs from the current allocation ladder"; 83 "ladder status held-at-role-floor differs from its current selection state"; 79 "visual class held does not match the verified held treatment"; 56 "visual class photo-backed-design does not match the verified designed-registry treatment"; 56 "ladder status provisional differs from its current selection state"; 54 "visual class still-motion does not match the verified held treatment"; 27 "recorded narrative-broll rung differs from current reviewed or planned registry evidence".
W175 changed producer statuses/visual classes (no terminal held, queued reviews, photo-backed-design) and the verifier/shared identity module (W174) do not agree with them, or the live receipt was produced before bounded S15 recovery ran.

## Tasks
1. Using build/tools/shadow_s15.mjs on the CURRENT copied state, reproduce the exact refusal set first (must match the live counts approximately). Then fix: one shared status/visual-class vocabulary and identity module used by producer and verifier; receipt written after bounded S15 recovery and final selection; queued-for-review allocations are a valid, verifiable interim status that keeps the job moving (S15 must not fail because reviews are queued — the queue is worked by the bounded review loop, then the ladder).
2. Re-run the shadow until `history:review` PASSES on the current copy. Report rung mix, moving-footage share, queued reviews.
3. The job must reopen after adoption (W176 once-per-engine-tree) — confirm with supervisor_probe on the copy.

## Acceptance
Shadow reproduce-then-pass transcript, focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, execution blueprint test (no hardcoded EP ids in new files; use existing allow-list pattern for synthetic fixtures), defect ledger row. Last line exactly `W178-READY-TO-SHIP: yes` or `W178-READY-TO-SHIP: no`.
