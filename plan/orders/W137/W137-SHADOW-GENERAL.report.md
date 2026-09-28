Implemented in `.worktrees/W137`; no commits.

- [shadow_run.mjs](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W137/plan/tools/shadow_run.mjs>) now supports S01–S30, validates copied job/cursor state, mocks setup outputs for a fresh S01 channel, and hydrates prior evidence. Its test covers every start stage.
- [autopilot_drain.mjs](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W137/build/tools/lib/autopilot_drain.mjs>) and the supervisor/release flow drain at package boundaries, wait for zero live stage owners, then stop the supervisor tree. A timeout leaves live stages untouched.
- Added read-time migrations and coverage for delegation, job-state and work-order records.

**Verification:** `npm.cmd run test:affected -- --base HEAD` passed; all 41 CRITICAL tests passed when run directly. The CRITICAL wrapper’s clean-tree check conflicts with the pre-existing packet/order changes, which I preserved. Node syntax, `bash -n` and `git diff --check` passed.