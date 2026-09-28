# Work order W140-ENGINE-HYGIENE — clear the overnight engine backlog (class fixes, each with a test)

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W140`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Offline only. Never run `engine:release`.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session. The user gave full overnight authority to "implement any upgrades or fixes that will make the engine work better and reliably for future videos". No attestation records are required; the strict-JSON output contract does not apply to lanes. Protected edits authorized; never re-pin gates.

## Tasks (each: smallest safe change + regression test + one row in docs/DEFECT_LEDGER.md)
1. **Test fixtures out of plan/.** Tests read plan/orders/W23, W37, W48, W63 files (plan/ is director-only and not engine-owned; channels had to keep copies). Move the files the tests need into build/fixtures/orders/<id>/ and repoint the tests. Grep every test for `plan/orders` and `plan/` reads; none may remain except tests of plan/tools themselves.
2. **Channel-owned archive path.** build/config/engine_tree_policy.json treats archive/ as engine-owned inside channels. Declare a channel-owned archive path (e.g. `research/_archive/`) in the policy and make sync/adoption/guards honour it. Test.
3. **Nested repos and ignored dirs.** The engine fingerprint (engine tree hash) and capability lease (build/tools/lib/capability_lease.mjs) walked a nested `.engineering-repair` git repo and 51k untracked leftovers (ENOBUFS). Skip nested git repos (a directory containing .git) and gitignored directories by class, not by name. Test with a fixture nested repo.
4. **Ship log noise.** plan/tools/ship_release.sh prints the full stale-state sweep JSON (~100 KB). Print a one-line summary (counts per class, action taken) and write the full JSON to build/runtime/ship_reports/. Do not change ship behaviour otherwise.
5. **Release CPU contention.** Release test suites time out when lanes run heavy tests at the same time. Add a release-in-progress marker (written by engine:release, removed on exit incl. failure, stale-safe via PID liveness) that `test:affected`/heavy suites check and use to run with reduced concurrency (or wait with a bounded timeout). Test the marker lifecycle.

## Acceptance
`node --check` on changed files; focused tests; `npm.cmd run test:affected -- --base HEAD`; test_architecture_regressions; test_rule_registry; test_execution_blueprint.

## Final message (<200 words)
Per task: change, files, test. Anything skipped and why.
