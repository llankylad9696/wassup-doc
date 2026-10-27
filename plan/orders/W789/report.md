# W789 report (director takeover, 2026-10-27 16:20)

The lane implemented the order (machine-wide test budget lease, memory cap, pool sizing from the grant) and passed its focused
tests, then spent over 300 min waiting on a 36-test `test:affected` run that its own new budget capped to one worker on a host
saturated by the gated update. Director stopped the lane and finished it:

- Added `test_w761_auto_adopt.mjs` as git-heavy in `build/tools/lib/hardening_test_catalog.mjs` (it builds an auto-adopt
  candidate worktree). `test_affected_tests_pool.mjs` failed on main for this reason (pre-existing, not a W789 regression).
- Focused acceptance, run by the director in this worktree: test_machine_test_budget, test_pool_worker_budget,
  test_affected_tests_pool, test_pool_memory_gate, test_preship_single_pool: all exit 0. `git diff --check` clean.
- Affected suite: run by the collect gate (collect_lane.sh baseline rule classifies pre-existing failures).

- Registered both new files in build/tools/lib/gate_file_tiers.mjs (HARDCODED, beside hardening_test_catalog); test_architecture_regressions passes.

Files: build/tools/lib/gate_file_tiers.mjs, build/tools/lib/machine_test_budget.mjs (new), build/tools/test_machine_test_budget.mjs (new), build/tools/affected_tests.mjs,
build/tools/lib/hardening_test_catalog.mjs, build/tools/test_pool_worker_budget.mjs.
