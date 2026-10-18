# W640 report — preship fail-fast first wave

Status: implementation complete; final affected-suite acceptance is blocked by worktree boundary permissions.

## Acceptance commands

| Command | Result | Output/evidence |
|---|---|---|
| `node build/tools/test_preship_fail_fast.mjs` | PASS | `preship fail-fast first wave: PASS` |
| `node build/tools/test_preship_single_pool.mjs` | PASS | `preship single pool and failed-only retry: PASS` |
| `node build/tools/test_affected_tests_pool.mjs` | PASS | Exit code `0`; pool reuse fixture completed. |
| `node build/tools/test_affected_tests_memo.mjs` | PASS | `test_affected_tests_memo: PASS` |
| `node build/tools/test_rule_registry.mjs` | PASS | `test_rule_registry: PASS (289 rules; 15 AGENTS HARD RULE declarations; all config files tiered)` |
| `node build/tools/test_architecture_regressions.mjs` | PASS | `TQP ARCHITECTURE REGRESSION PASS: P00-P13 map/package/gate bijection, supervisor-owned startup and recovery, typed receipt validation, and no selectable legacy stage routes verified.` |
| `npm run test:affected` | FAIL (shell launch) | PowerShell refused `npm.ps1` because script execution is disabled. |
| `npm.cmd run test:affected` | FAIL (environment) | Test pool ran; final error: `EPERM: operation not permitted, open 'C:\Users\munya\Desktop\TQP hyper\Wassup Doc\.git\canonical_test_traces\16c2f0de14d49d3caf4f3d08a5735b94c03eb80f084b56ce86f84e5cc0f078d2.json.15812.f807fdb7-bead-4316-809a-a772a64d3f95.tmp'`. The shared `.git` directory is outside this worktree's writable boundary. Trace-incomplete diagnostics were emitted for `test_flash_detection`, `test_p_stage_trace_paths_only`, `test_resume_anytime`, and `test_w358_p00_p03_real`. Pool-only failures that passed their solo reruns were reported as `FLAKY_UNDER_LOAD` for `test_board`, `test_engine_release_comparison_reuse`, `test_operator_ui_integration`, and `test_pool_slice_stream`. |

The first `test_rule_registry` attempt failed because the new test symbol lacked a source occurrence and the rule had no non-test enforcement. Both were corrected; the listed final rerun passed.

## Gate tier registration

`build/tools/lib/gate_file_tiers.mjs` contains no `test_preship_single_pool.mjs` entry. Per design step 5, no tier-list change was made.

## Changed paths

- `build/tools/affected_tests.mjs`
- `build/tools/verify_project_hardening.mjs`
- `build/tools/test_preship_fail_fast.mjs` (new)
- `build/config/rule_registry.json`
- `plan/orders/W640/report.md` (this report)

## `git diff --stat`

```text
 build/config/rule_registry.json          | 19 +++++++++++++++++++
 build/tools/affected_tests.mjs           | 31 +++++++++++++++++++++++++++++++
 build/tools/verify_project_hardening.mjs | 27 +++++++++++++++++++++++++--
 3 files changed, 75 insertions(+), 2 deletions(-)
```

The default stat omits the untracked new test file until it is added to the index; no files were staged.
