# Work order W171-PRESHIP-GREEN - make the preship suite pass for the W166-W169 engine so it can ship

Director: Claude Opus 5.5. Worker: gpt-6-luna (Codex). Work ONLY in `.worktrees/W171` (current HEAD). Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. No provider calls. Never touch the live channel.

## Authorization
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". Protected edits authorized; never re-pin gates.

## Problem
`plan/tools/ship_release.sh titanic-works EP001` preship fails: `test:affected: affected test failed: build/tools/test_recovery_resume.mjs`. The current failure is the pinned S15 terminal-miss recovery contract ("S15 terminal miss recovery is explicit, image-only, and remains behind the independent verifier"): W166 intentionally replaced it with the role-floor + treatment-ladder contract (see plan/orders/W166, W168, W169 reports). Other tests pinned to the old contract may also fail.

## Task
1. Run the exact preship affected set the ship uses for the range since the last shipped release (read plan/tools/ship_release.sh for how it computes the base; the last release commit is e79cf4f) plus the all-suite it runs. Fix every failure.
2. Where a test pins the old contract, update it to assert the new intended behaviour (role floors, ladder order, evidence strictness preserved, generated narrative-only, independent verifier still gating) rather than pinned prose. Where a failure reveals a real engine bug, fix the engine. Never weaken a safety assertion (rights, evidence, verifier, secrets).
3. Add the missing affected-test mappings so the lane-level `test:affected -- --base HEAD` would have caught these.

## Acceptance
The full preship check that ship_release.sh runs passes locally in the worktree (state the exact commands and results). Report: files changed, each failure and its fix classification (stale pin / real bug), residual risks.
