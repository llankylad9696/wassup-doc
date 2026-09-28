# Work order W120-RELAND-W117 — re-land W117 (itemless documentary + S24/S27/S28 fixes) with every protected suite green

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W120`. Do the work yourself in this worktree; never re-dispatch it. No commits; do not edit the control packet. Offline only.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session; the user is present and has directly ordered this work. No Opus-fallback eligibility record, Astra attestation, or current-head response attestation is required for a lane dispatched by plan/tools/lane.sh; the strict-JSON output contract does not apply to lanes. If a governance rule seems to block you, note it and proceed. Active EP001 delegation with protected-engineering-repair; protected edits authorized; never re-pin.

## Context
W117 (commit 3b331eb + bc4d56b, reverted on main by 6c82811 / 51be5d0) fixed real defects: itemless documentary scripts through S21–S30 (Video 1 needs this after the storyboard), S24 chapter-gap rejection, S27 current-frame coverage/render binding, S28 route + final-bytes binding, and re-pinned CORE_GIT_BLOB_SHA in build/tools/audit_semantic_frames.mjs. The release was blocked because protected-suite tests failed: engine/tests/test_mappers_s23_s30.mjs ("S27 mapper maps independent frame verdicts into chapter reviews", "S28 mapper binds final media ...": expected 'succeeded', got 'blocked') and engine/tests/test_w07_e_s27_s30.mjs:25 (same). Their fixtures predate the stricter contracts.

## Task
1. `git cherry-pick -n 3b331eb bc4d56b` in the worktree (or re-apply the diff).
2. Update those tests' fixtures so they satisfy the stricter contracts (complete current-frame coverage, render-hash/reviewer binding, S26 route, final bytes == S25 output) — do not weaken the new checks. Keep the tests' intent. Do not keep engine/tests/test_w117_p9p10_itemless_dryrun.mjs (it read the live channel repo).
3. Run the FULL protected release suites locally, not just affected tests: the critical and all suites exactly as `npm run engine:release` runs them (see build/config/engine_release_policy.json and build/tools/verify_project_hardening.mjs), and report pass counts. Also node --check and git diff --check.
4. Also add to plan/tools/preship_check.sh: always run every test under engine/tests/ whose name matches the stage IDs touched by the diff (e.g. a change under engine/stages/S27 runs engine/tests/*s27*/ *s23_s30*), so preship catches this class before a 20-minute release.

## Final message (<150 words)
Fixture changes, suite pass counts, preship rule added.
