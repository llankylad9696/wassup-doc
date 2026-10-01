# Work order W192-HARDENING-GREEN — make the full hardening suite pass for the W181-W191 engine so it can ship tonight

Worker: gpt-6-luna. Work ONLY in `.worktrees/W192` (fresh at current HEAD). ORDER = W192. No provider calls. Never write the live channel.

## Failures (ship preship, `verify_project_hardening` mode=all: 229/233 passed)
1. build/tools/test_niche_presets.mjs: deep-equal mismatch.
2. build/tools/test_resume_anytime_w156.mjs: `supervisor.reconcileStaleBoundary({dir, job, before, policy: {}}).result.ok` → "Cannot read properties of undefined (reading 'ok')".
3. build/tools/test_s15_parent_assignment_snapshot.mjs: "canonical parent delta is no longer admissible for residual_000/openverse:new".
4. build/tools/test_sot_phase_a.mjs: deep-equal mismatch; expected `[ 'beat subject', 'era or period', 'setting', 'visible action' ]`.

These come from intended behaviour changes in W181-W191 (plan/orders/W18x reports): beat roles, the W187 context-fit evidence requirement for narrative B-roll and the per-provider query planner, the W176/W177/W189 supervisor reopen and release-revision paths, and W181 S16 binding and ladder. For each failure decide: stale assertion pinned to old intended behaviour (update the test to assert the new intended behaviour, never weaken safety/rights/credit/truth checks), OR a real regression (fix the engine). State which, with evidence.

## Then
Run every one of these tests, then the full hardening inventory exactly as preship does (find the command in plan/tools/preship_check.sh / ship_release.sh; it may refuse a dirty tree, so run the same test list through the canonical runner without the clean-tree guard and report it), plus `node build/tools/affected_tests.mjs --preship --base 94ef02c --head HEAD`. Report counts.

## Rules
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Tests must pass after the director commits. End with exactly `W192-READY-TO-SHIP: yes` or `W192-READY-TO-SHIP: no`.
