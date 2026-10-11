# W479 split test_engine_release_train.mjs into two shards that run in parallel (16 min serial critical path)

Kind: mechanical

START FROM: HEAD (W463 memo, W474, W477, W478 merged; git-heavy lane now runs 3 wide, 6efbe85). Measured 2026-10-11:
the test takes 982-1020 s alone and is the longest item on the preship critical path.

Do (no assertion may be removed or weakened; only move code):
1. New build/tools/lib/release_train_fixture.mjs: move the shared helpers and fixture state builders that both shards
   need (git/gitBytes with the memo, write, commit, tagRelease, commitRelease, fetchExactReleaseTag,
   seedSyntheticQualificationGenesis, recordRun, adoptReleaseWithStageContext, runRelease, seedEngineRepo, and the
   constants they use) as exports. Each shard creates its own temp root via createTestRuntime (never shares one).
2. New build/tools/test_engine_release_train_units.mjs: the independent unit checks testHardeningTestCatalog,
   testRuntimeStateUntracking, testGitlinkEngineIdentity, testScriptGateBytesAreExact, testAffectedTestDiscovery,
   testExactHeadInWorktree, testFailureClassification (and only the helpers they use), run in that order.
3. build/tools/test_engine_release_train.mjs keeps the chained release/adoption scenario only (from seedEngineRepo();
   const first = runRelease(); to the affected-test selection asserts), importing helpers from the new lib.
4. Each shard prints `SECTION <name> <ms>` after every top-level section (units: after each function; main: after each
   runRelease/adoptReleaseWithStageContext block) so the next profile shows where time goes.
5. Register the new files: test_engine_release_train_units.mjs as "git-heavy" in build/tools/lib/hardening_test_catalog.mjs
   RESOURCE_BY_TEST and with the same timeout as the release train in build/tools/lib/test_timeouts.mjs; the new lib in
   build/tools/lib/gate_integrity.mjs GATE_FILES_AUTO; any affected-test mapping in build/config/affected_tests.json that
   names test_engine_release_train.mjs also names the units shard. If CRITICAL_TESTS lists the release train, add the
   units shard next to it.

Files: build/tools/test_engine_release_train.mjs, build/tools/test_engine_release_train_units.mjs (new),
build/tools/lib/release_train_fixture.mjs (new), build/tools/lib/hardening_test_catalog.mjs, build/tools/lib/test_timeouts.mjs,
build/tools/lib/gate_integrity.mjs, build/config/affected_tests.json.

Acceptance (lanes get spawnSync git EPERM: say so if blocked; the director runs these on the host):
- node --check on every changed/new file
- node build/tools/test_engine_release_train.mjs
- node build/tools/test_engine_release_train_units.mjs
- node build/tools/test_architecture_regressions.mjs
- node build/tools/test_affected_tests_pool.mjs

Report: the assertion count per original function before/after (must match) and the moved helper list.
