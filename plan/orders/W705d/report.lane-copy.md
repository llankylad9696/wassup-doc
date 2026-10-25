Implemented W705d. The nine named tests pass from both W705d and the engine-root launch context. P04’s replay check now measures work counts and reports a tenfold ratio.

The live-state guard passes, but skips all nine tests because this worktree has no current canonical traces. Its pattern checks passed.

See the [W705d report](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W705d/plan/orders/W705d/report.md>) for per-test proof and the proposed registry and test-mapping JSON. `git diff --check` passed; no commit was made.