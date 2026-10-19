# W657 report

## Step 3: dead assertion cause

`build/tools/test_architecture_regressions.mjs:216` branches on `activeExecutionMap.pipelineId === "p00-p13-v1"`. In this checkout that condition is true, so the P00–P13 branch prints its PASS line at `:244` and skips the `else` beginning at `:245`. The credited-excerpt assertions were inside that skipped legacy branch at the old `:381` and `:390`; therefore a stale expectation of six did not fail the direct regression command. I moved the assertions to the shared path before the branch at `:211`, retaining the download-disabled assertion and every other assertion.

## Eleven-value failure proof

Temporarily changed the first shared expected cap from ten to eleven, then ran `node build/tools/test_architecture_regressions.mjs`: **FAIL**, exit code 1. It reported `AssertionError` at `build/tools/test_architecture_regressions.mjs:213`, with actual `10` and expected `11`. Restored the expected cap to ten; the subsequent regression run passed.

## Acceptance

| Command | Exit | Last line |
|---|---:|---|
| `node --check build/tools/audit_gate_security.mjs` | 0 | *(no output)* |
| `node --check build/tools/test_architecture_regressions.mjs` | 0 | *(no output)* |
| `node build/tools/audit_gate_security.mjs` | 0 | `}` (JSON status `PASS`, findingCount `0`) |
| `node build/tools/test_architecture_regressions.mjs` | 0 | `TQP ARCHITECTURE REGRESSION PASS: P00-P13 map/package/gate bijection, supervisor-owned startup and recovery, typed receipt validation, and no selectable legacy stage routes verified.` |
| `git status --short` | 0 | Three changed paths only (full output below) |

Changed files: `build/tools/audit_gate_security.mjs`, `build/tools/test_architecture_regressions.mjs`, and `plan/orders/W657/report.md`.

```text
 M build/tools/audit_gate_security.mjs
 M build/tools/test_architecture_regressions.mjs
?? plan/orders/W657/report.md
```
