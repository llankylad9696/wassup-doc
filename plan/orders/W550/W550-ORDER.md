# W550 Ship does only what changed: phase-level reuse for every ship step + fast reuse verification

Kind: complex

START FROM: current HEAD (after ship 102). If W547 (f8160ae: ship preflight walk reuse, runner-owned temp) is not on main yet,
build on that commit.
HISTORY: (read, do not redo) DECISIONS W530 (every ship fastest; reuse passed parts, rerun only new/changed/failed), W538 (never
redo finished work, build + production), W541 (no silent alternate paths). W454 canonical test cache + W538/W549 tracer make
TEST reuse work: ship 101 ran 2 of 485 tests. W547 adds SHIP_PREFLIGHT_REUSE (re-parse only changed channel JSON).
W539 single preship pool. W530 ship_wallclock_review prints SHIP_WALLCLOCK_REVIEW after every ship.
User 2026-10-13: "surely pre ship should be super fast ... because they are all reusing old saved information and only adding
what needs to be shipped and what needs to be rerun because of the ship only not everything just what is absolutely necessary".

Evidence (plan/orders/W449/ship10{0,1,2}_runner.out, .tmp/preship.log): ship 101 test_pool phase = 1217 s but test execution
wall = 374 s; ~840 s was spent BEFORE any fresh test started, in runAffectedTests' serial getCanonicalTestCache loop over 485
tests (build/tools/affected_tests.mjs ~L1033), node at 100% CPU with no children. Every failed ship restarts from zero: ship
101 failed on one timed-out test, so ship 102 redid ship preflight (105 s, 166k JSON files), W287 snapshot export (~85 s),
preship bootstrap, full reuse verification, then engine:release/sync/adopt.

Do:
1. Reuse verification cost: profile (node --cpu-prof) getCanonicalTestCache over the real 485-test set in a fixture copy of the
   cache; make it hash each traced input once per run (shared memo in createCanonicalProofContext, keyed by path+size+mtime
   with a content hash only on change), stat directories once, and start fresh tests as soon as their own miss is known
   (stream misses into the pool; do not wait for the full loop). Target: verifying 485 unchanged tests < 30 s. Print
   PRESHIP_REUSE_VERIFY seconds=S tests=N hashedFiles=F.
2. Ship phase reuse: ship_release.sh records each phase's input identity + result (preflight, W287 snapshot, preship
   bootstrap, test pool, engine:release, channel_sync, adopt). A rerun with the same identity reuses the passed phase and
   prints SHIP_PHASE_REUSED <phase> <identity>; a failed phase reruns only its failed units (the pool already does this for
   tests). Identity = exactly the inputs the phase reads (closed table per phase, W540 style); undeclared input = hard failure
   (never silent reuse). W287 snapshot reused when its inputs (qualification lineage files) are unchanged.
3. engine:release after a passing preship reuses the preship's test evidence for the same engine tree (verify it does; if it
   re-runs any suite, make it reuse and print RELEASE_SUITE_REUSED).
4. Tests: unchanged rerun reuses every phase; one changed input reruns only its phase and downstream dependents; a failed
   phase resumes from that phase; undeclared input fails closed; reuse-verify memo hashes a file once and detects a change.
Ownership: plan/tools/ship_release.sh, plan/tools/preship_check.sh, build/tools/affected_tests.mjs (cache-check loop only),
build/tools/lib/canonical_test_cache*.mjs, build/tools/engine_release.mjs (suite reuse check only), new
build/tools/lib/ship_phase_reuse.mjs, new tests. No network. Do NOT run a ship.
Acceptance (run all, report each): node --check / bash -n; new tests; test_canonical_test_reuse.mjs; test_affected_tests_pool.mjs;
test_preship_single_pool.mjs; plan/tools/test_ship_release.mjs; test_engine_release_comparison_reuse.mjs; test_rule_registry.mjs;
test_architecture_regressions.mjs. Report: files changed, measured reuse-verify seconds before/after on the fixture, and the
projected ship wall clock for (a) unchanged rerun, (b) one-file change.
