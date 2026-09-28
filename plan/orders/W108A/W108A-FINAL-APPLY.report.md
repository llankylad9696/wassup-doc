Implemented W108-A in `.worktrees/W108A`: S16 checks current pool, placement, rights, batch, and exact-use identities; verifies selected bytes; and registers pool-first assets as metadata only. Pool-first remains unselectable. Updated the affected-test mappings and rule registry, plus the W07 guard for the new S16 branch.

Files: [media_library.mjs](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W108A/build/tools/media_library.mjs>), [fetch_history_media.mjs](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W108A/build/tools/fetch_history_media.mjs>), [pool_apply.test.mjs](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W108A/engine/tests/pool_apply.test.mjs>).

The legacy fixture confirms unchanged manifest/output hashes, artifact bytes, journal binding, and fingerprint when pool-only inputs are added. Frozen W101 files are unchanged.

`test:affected` passed all 13 mapped tests. Architecture, rule registry, execution blueprint, syntax, and diff checks passed. No commits or packet/overnight edits.