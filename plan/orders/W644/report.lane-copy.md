Implemented the four design steps and added the registry rule. No junction or symlink was created, followed, or removed.

Acceptance passed for the new source test, stale-state test, collect-lane test, lane reuse test, rule registry, and Bash syntax check. `test_lane_build_one_shot.mjs` failed because its fixture tried to create `/c/Users/munya`, which the sandbox denied.

The full results and `git diff --stat` are in [report.md](/C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.worktrees/W644/plan/orders/W644/report.md).