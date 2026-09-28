Implemented in `.worktrees/W149`.

- Added [`isChannelProject`](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W149/build/tools/lib/engine_tree.mjs:53>) and [`runEngineOnly`](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W149/build/tools/lib/director_tooling.mjs:3>). Plan-specific assertions now log the requested SKIP in channel projects; channel gate checks omit `plan/` targets.
- Added a recursive source guard covering 204 test files and registered it in the critical suite and gate list. Updated the release docs and repair ledger.
- The five requested tests passed in W149 and in a no-`plan/` channel fixture. The guard passed in both contexts. `node --check` and `git diff --check` passed; `npm.cmd run test:affected -- --base HEAD` passed all ten selected tests.

A supplemental channel-fixture run of `test_engine_release_train` hit Windows path length in its temporary Git fixture; its W149 run passed in `test:affected`. No commit or gate re-pin; the pre-existing control-packet edit was left untouched.