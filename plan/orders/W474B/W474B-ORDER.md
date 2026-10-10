# W474B finish W474 (host failures) + stop tests leaking 17 GB into %TEMP% (director, 2026-10-10)

Kind: architecture

START FROM: the W474 lane result in .worktrees/W474 (uncommitted; report plan/orders/W474/W474.report.md). Run in that SAME worktree:
LANE_WORKTREE=.worktrees/W474. Keep W474's design; fix what the host run found.

Host run (director, git works on the host) FAILED:
1. test_w474_validate_once: "cannot resolve shared Git directory for release coordination: spawnSync git ENOENT"
   (release_marker.mjs:10 via canonicalTestCachePath) — the normalised test/identity environment drops PATH (or the
   executable lookup) so git cannot be found. Environment normalisation must change IDENTITY hashing only, never the
   environment a child actually runs with (PATH, SystemRoot, ComSpec, PATHEXT etc. must stay). Log: plan/orders/W474B/host_test_w474_validate_once.log
2. test_canonical_test_reuse: "a tampered trace set is never reused" -> TypeError reading traceSetSha256 of null at
   test_canonical_test_reuse.mjs:284, plus a strictEqual hash mismatch earlier in the log. Log: plan/orders/W474B/host_test_canonical_test_reuse.log
   Decide whether the test or the code is wrong; fix the root.
Not yet run on host: test_affected_tests_pool, test_w470_plan_inputs, test_hardening_harness, test_engine_release_train.

NEW (user 2026-10-10: keep storage lean): %TEMP% holds 11,018 directories / 17.4 GB left by tests (recovery-*, recovery-controller-*,
automatic-repair-worktree-*, ledger-*, w22c-*, journal-lock-*, engine-release-train-*, engine-release-baseline-*). Fix at the root:
- The hardening/affected-test runner (affected_tests.mjs pool + serial path, quietTestEnvironment in hardening_test_catalog.mjs) and
  engine_release.mjs give every test child TEMP/TMP/TMPDIR = <repo>/.tmp/test-runtime/<run-id>/<test-name>/ (inside the repo), and
  remove that directory after the child exits (pass or fail; keep only on failure for diagnosis, bounded to the last 3 failures).
- engine_release.mjs baseline/train checkouts (engine-release-baseline-*, engine-release-train-*) are created under <repo>/.tmp and
  removed in finally{}.
- Removal uses a contained helper: realpath must be inside <repo>/.tmp/test-runtime, unlink reparse points first, never follow links.
- Test: a child that writes into os.tmpdir() leaves nothing in the real %TEMP% and nothing under .tmp/test-runtime after a pass.
Files: everything in the W474 order's Files list, plus build/tools/lib/contained_temp.mjs (new, if needed) and build/tools/test_w474b_temp_containment.mjs (new).
Acceptance (if git EPERM blocks you, say so; the director reruns on host):
- node build/tools/test_w474_validate_once.mjs
- node build/tools/test_canonical_test_reuse.mjs
- node build/tools/test_w474b_temp_containment.mjs
- node build/tools/test_affected_tests_pool.mjs
- node build/tools/test_w470_plan_inputs.mjs
- node build/tools/test_hardening_harness.mjs
- node build/tools/test_architecture_regressions.mjs
No commits. Never delete anything outside the repo.
