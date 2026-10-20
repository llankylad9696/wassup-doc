Implemented W646 design steps 1–3 and wrote the acceptance results to [report.md](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.worktrees/W646/plan/orders/W646/report.md).

The priority selection, focused pool tests, registry check, and architecture regressions passed. `npm.cmd run test:affected` failed when the lane could not write a canonical trace under the shared `.git` directory (`EPERM`); `test_pool_slice_stream.mjs` failed under load but passed on isolated retry.

`git diff --check` passed. Changes are limited to the four design files and the required report.