# W660 implementation report

## Step 1

Confirmed `gitCwd` is defined in scope in the traced spawn preparation function. Updated Git path argument resolution to use `gitCwd`; non-Git tools continue to use `cwd`.

## Step 2

Added a `real-dir/` file and initialized a separate `sub/` Git repository in the fixture root with `-c core.autocrlf=false` before tracing. The traced child runs `git -C sub ls-files --others -z -- real-dir`, and the parent asserts that `real-dir` is absent from `trace.trees`.

## Acceptance commands

| Command | Exit | Last output line |
| --- | ---: | --- |
| `node --check build/tools/lib/test_input_trace.mjs` | 0 | `<no output>` |
| `node --check build/tools/test_w538_trace_tools.mjs` | 0 | `<no output>` |
| `node build/tools/test_w538_trace_tools.mjs` | 0 | `test_w538_trace_tools: PASS` |
| `node build/tools/test_w538_trace_tools.mjs --paths-only` | 0 | `test_w538_trace_tools: PASS` |
| `node build/tools/test_workspace_hygiene.mjs` | 0 | `test_workspace_hygiene: PASS (dead temps, Python caches, archive-only leftovers, preship inventory, packet runtime sidecar)` |
| `node build/tools/test_p_stage_trace_paths_only.mjs` | 0 | `test_p_stage_trace_paths_only: PASS` |
| `node build/tools/test_w579_trace_journal.mjs` | 0 | `test_w579_trace_journal: PASS` |

## Changed files

- `build/tools/lib/test_input_trace.mjs`
- `build/tools/test_w538_trace_tools.mjs`
- `plan/orders/W660/report.md`
