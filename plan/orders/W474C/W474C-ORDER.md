# W474C fix the last W474/W474B host failure: initial release must still run the stress suite (director, 2026-10-10)

Kind: implementation

START FROM: .worktrees/W474 (W474 + W474B, uncommitted). Run in that worktree (LANE_WORKTREE). Director host run: 9/10 pass
(test_w474_validate_once, test_canonical_test_reuse, test_w474b_temp_containment, test_w471_pool_tail, test_affected_tests_pool,
test_w470_plan_inputs, test_hardening_harness, test_architecture_regressions, test_undefined_identifiers). test_engine_release_train
now runs in 105 s (was 748 s) but FAILS at test_engine_release_train.mjs:553 "the initial release runs the baseline stress suite"
(log: plan/orders/W474C/host_test_engine_release_train.log).
Preship never runs the stress suite, so preship-result reuse (W474 step 4) may cover only suites preship actually ran with the
identical identity; stress runs exactly when build/config/engine_release_policy.json requires it (initial release / supervisor,
concurrency, lease, journal paths changed). Fix engine_release.mjs (or the reuse selection) at the root; do NOT weaken the test.
Then re-check every other suite the reuse path skips against what preship really recorded.
Files: build/tools/engine_release.mjs, build/tools/protected_validation_evidence.mjs, build/tools/affected_tests.mjs (only if the
selection lives there), build/tools/test_w474_validate_once.mjs (add: initial release with a matching preship record still runs stress).
Acceptance: node build/tools/test_w474_validate_once.mjs ; node build/tools/test_engine_release_train.mjs (EPERM -> say so; director reruns).
No commits.
