# W474D last two host failures after W474C (director, 2026-10-10)

Kind: implementation

START FROM: .worktrees/W474 (W474+B+C, uncommitted); run there (LANE_WORKTREE). Director host run after W474C: 8/10 pass. FAIL:
1. test_w474_validate_once "initial release with matching preship evidence still invokes policy stress rounds": ENOENT
   .tmp/test-runtime/<run>/w474-validate-once/preship-stress/build/runtime/validation_recorded.json (fixture never writes the
   preship receipt it then reads, or the receipt path differs from the producer's). Log: plan/orders/W474D/host_test_w474_validate_once.log
2. test_engine_release_train.mjs:585 "release adoption reuses the exact preship protected critical validation": actual 2, expected 1
   (adoption still re-runs critical once more than intended). Log: plan/orders/W474D/host_test_engine_release_train.log
Fix the root cause of each (test or code: decide from the W474 design: one execution per identity across preship/release/adopt;
stress only per policy). Do not weaken assertions.
Files: build/tools/engine_release.mjs, build/tools/protected_validation_evidence.mjs, build/tools/affected_tests.mjs,
build/tools/production_mode.mjs (adopt path only, if that is where critical replays), build/tools/test_w474_validate_once.mjs,
build/tools/test_engine_release_train.mjs.
Acceptance: node build/tools/test_w474_validate_once.mjs ; node build/tools/test_engine_release_train.mjs (EPERM -> say so; director reruns on host).
No commits.
