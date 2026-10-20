Implemented W668 steps one through five. P06 now checks projected visual mix against bound channel targets and includes designed-only required opportunities in its bounded recovery frontier. The recomputation gate applies the same targets.

All requested syntax checks and tests passed, including all three `test_p06*.mjs` / `test_inventory_summary*.mjs` files, the rule registry, and architecture regressions. `git diff --check` is clean. Changes are limited to W668’s named files; no commit was made.

The step-by-step results are in [report.md](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.worktrees/W668/plan/orders/W668/report.md).