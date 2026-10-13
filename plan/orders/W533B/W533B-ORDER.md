# W533B Fix the W533 release-train split fixture (director-measured failure)

Kind: complex

START FROM: the existing W533 worktree diff (.worktrees/W533, uncommitted; apply plan/orders/W533B/W533.base.patch onto current HEAD
first). Director ran all 20 W533 entrypoints on the host (8-way parallel, wall 211 s). 14 passed, including the units, recovery-memo
and pool splits (max 100 s). All 6 release-train splits FAIL at the same point,
build/tools/fixtures/release_train_adopted_fixture.mjs line 60-61 (first channel adoption):
  REFUSED: release evidence is unavailable or unreadable at build/releases/<tree>.<projection>.json: ENOENT ... <tmp>\engine-rel\channels\fixture\build\releases\...
i.e. the fixture adopts in channelRoot before the channel holds the release evidence. The original test (HEAD
build/tools/test_engine_release_train.mjs lines ~200-330) fetches the exact release tag into the channel
(fetchExactReleaseTag), checks out the tag, customizes the channel and commits, and performs further steps before its first channel
adoption. Port that exact sequence into the shared fixture (no assertion removed, no step skipped); each split file must reach
the same state the original had at the point where its cases began.
Each split runs alone in about 50 s before failing, so the target (each < 120 s under 8-way load) is reachable.
Ownership: build/tools/fixtures/release_train_adopted_fixture.mjs and the six test_engine_release_train_*.mjs split files only.
The sandbox blocks git child processes; reason from the original file. The director runs the tests.
Acceptance: node --check on changed files. Report header lists exact files changed. Commit naming W533B (if blocked, leave the diff).
