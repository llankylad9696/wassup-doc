# W655 report

## Steps

1. Added the shared integrity-read scope and the paths-only trace exclusion in `test_input_trace.mjs`.
2. Wrapped `gate_integrity.mjs` hash reads in the integrity-read scope and added the requested comment.
3. Added paths-only and full-mode integrity read tracing scenarios to `test_p_stage_trace_paths_only.mjs`.

## Acceptance

| Command | Exit code | Last line |
| --- | ---: | --- |
| `node --check build/tools/lib/test_input_trace.mjs` | 0 | (no output) |
| `node --check build/tools/lib/gate_integrity.mjs` | 0 | (no output) |
| `node --check build/tools/test_p_stage_trace_paths_only.mjs` | 0 | (no output) |
| `node build/tools/test_p_stage_trace_paths_only.mjs` | 0 | `test_p_stage_trace_paths_only: PASS` |
| `node build/tools/test_p_engine_rebind.mjs` | 0 | `ℹ duration_ms 3417.7105` |
| `node build/tools/test_w538_trace_tools.mjs` | 0 | `test_w538_trace_tools: PASS` |
| `node build/tools/test_w579_trace_journal.mjs` | 0 | `test_w579_trace_journal: PASS` |
| `node build/tools/test_gate_integrity.mjs` | 0 | `SKIP: test_gate_integrity.mjs absent` |

`git status --short` checked after writing this report; only the four W655 files are changed.
| `git status --short` | 0 | `?? plan/orders/W655/report.md` |
