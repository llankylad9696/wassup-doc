# Work order W235-FAST-SHIP: one ship takes 47-55 min; most of it re-runs tests that already passed on the same tree

Worker: gpt-6-luna. Work ONLY in `.worktrees/W235` (fresh at HEAD). ORDER = W235. Never touch the live channel, `.worktrees/ENG-rel`, or the running ship. No commits.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W234, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Measured timeline (ship of b328f40, 2026-10-02; `.tmp/ship_cap2.log`, `.worktrees/ENG-rel/build/runtime/engine_release_ledger.jsonl`)
- W103 publish: 0.4 min.
- preship (`plan/tools/preship_check.sh`, PRESHIP_ROOT = the release worktree): 23 min. Since W223 it runs the same protected critical/all/stress suites as engine:release.
- engine:release: 24 min = startup/change-set 2 + `validation:affected-tests` 9 + suite:critical 1 + suite:all 4.5 + suite:stress 5.3 + canonical-plan/evidence 2. In suite:all, 130 of 239 tests were cache-reused; the rest re-ran although preship had just passed them on the same tree.
- stop autopilot + stale sweeps + channel_sync + adopt: about 10 min (09:42 to 09:52 in `.tmp/ship_cap.log`).
- engine:release runs BEFORE the autopilot is stopped, so a release failure costs no production time beyond the preship failure it duplicates.

## Tasks
1. **One test pass per tree.** Each test result for a given candidate tree hash is computed once per ship. Options, pick the safest: (a) preship seeds the canonical test cache (`seedCanonicalTestCache` / `getCanonicalTestCache`) with hash-bound results that engine:release then reuses, including stress if its evidence can be safely hash-bound; or (b) preship drops the protected suites again and keeps only its fast checks, since engine:release runs before autopilot stop. Re-pin evidence must stay hash-bound and valid: `engine:release` must never fail with "delegated gate re-pin requires hash-bound critical suite output evidence". Reused results must carry the same evidence fields as fresh ones.
2. **No duplicate affected-test pass.** When the full `all` suite runs in the same release, `validation:affected-tests` must not re-run tests the suite covers (reuse or skip with the same failure classification semantics).
3. **Post-release phase.** Profile stop/sweeps/sync/adopt (10 min). Report the top costs and fix any that are redundant work (e.g. repeated stale-state sweeps, full-tree hashing done twice), without weakening any check.
4. Target: a passing ship from start to adopted in 20 min or less. Report a before/after estimate per step with evidence (dry runs on the worktree are fine; do not run a real ship).
5. Add tests that pin the reuse (a test passed in preship is not re-executed in the release on the same tree; a changed tree re-executes it).

## Rules
- Do not weaken any suite, coverage, evidence or re-pin rule. Same coverage, less repetition.
- Acceptance: focused tests, `node --check` on changed files, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, the release-train/engine_release tests, `test_release_marker.mjs`, `test_hardening_harness.mjs`.
- End with exactly `W235-READY-TO-SHIP: yes` or `W235-READY-TO-SHIP: no`.
