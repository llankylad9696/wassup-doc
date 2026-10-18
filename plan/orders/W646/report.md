# W646 implementation report

Implemented design steps 1-3. The longest one or two recorded tests meeting both duration thresholds are selected as normal-priority pool tests. The runner prints one `POOL_PRIORITY normal=...` line, lowers other children to below-normal priority on a best-effort basis, and supports `TQP_POOL_PRIORITY=0`. Added the focused test, gate tier entry, and registry rule.

## Acceptance

- `node build/tools/test_pool_priority.mjs` — PASS (`test_pool_priority: PASS`).
- `node build/tools/test_affected_tests_pool.mjs` — PASS (exit 0; pool reuse, identity, and import discovery checks passed).
- `node build/tools/test_affected_tests_pool_runner.mjs` — PASS (exit 0; shared inventory, ordered results, resource lanes, and failure reporting passed).
- `node build/tools/test_affected_tests_pool_shared.mjs` — PASS (exit 0).
- `node build/tools/test_pool_worker_budget.mjs` — PASS (`test_pool_worker_budget: PASS`).
- `node build/tools/test_preship_fail_fast.mjs` — PASS (`preship fail-fast first wave: PASS`).
- `node build/tools/test_rule_registry.mjs` — PASS (`298 rules; 15 AGENTS HARD RULE declarations; all config files tiered`).
- `node build/tools/test_architecture_regressions.mjs` — PASS (`TQP ARCHITECTURE REGRESSION PASS`).
- `npm.cmd run test:affected` — FAIL. Decisive line: `test:affected: EPERM: operation not permitted, open 'C:\Users\munya\Desktop\TQP hyper\Wassup Doc\.git\canonical_test_traces\4204b725cb616295689f93a9aa21a56f1ad004a3fe0a35507f88742951b3ce33.json.28656.a79e2ef9-1937-4239-9799-a8778a49930c.tmp'`. The lane cannot write this canonical trace in the shared `.git` directory. `test_pool_slice_stream.mjs` also failed under load and passed on its isolated retry (`FLAKY_UNDER_LOAD`).

## Diff stat

Output of `git diff --stat`:

```text
 build/config/rule_registry.json     | 10 ++++++++++
 build/tools/affected_tests.mjs      | 18 ++++++++++++++++++
 build/tools/lib/gate_file_tiers.mjs |  1 +
 3 files changed, 29 insertions(+)
```

Git's stat excludes the two untracked deliverables at report time: `build/tools/test_pool_priority.mjs` and this report.

## Changed paths

- `build/tools/affected_tests.mjs`
- `build/tools/test_pool_priority.mjs` (new)
- `build/tools/lib/gate_file_tiers.mjs`
- `build/config/rule_registry.json`
- `plan/orders/W646/report.md` (required report)
