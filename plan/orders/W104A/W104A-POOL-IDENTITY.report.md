Implemented W104A in `.worktrees/W104A`. Pool-first identity now binds the S12 batch, W139 sidecar, journal, and recovery fingerprints; the frozen W101 selector remains unselectable.

Changed [batch_hash.mjs](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W104A/build/tools/lib/batch_hash.mjs>), [fetch_history_media.mjs](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W104A/build/tools/fetch_history_media.mjs>), [stage_journal.mjs](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W104A/build/tools/lib/stage_journal.mjs>), [autopilot_supervisor.mjs](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W104A/build/tools/lib/autopilot_supervisor.mjs>), execution map and registries, plus `engine/tests/pool_batch_identity.test.mjs`.

The fixture test confirms legacy batch/item hashes and W139 sidecar digests match pre-change values; legacy journal and recovery identities stay unchanged.

All requested checks passed, including `test:affected`, architecture, rule registry, execution blueprint, and `node --check`. The affected-test runner noted the pre-existing untouched control packet as unmapped; it exited successfully. No commit made.