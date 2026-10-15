W591’s journal repair is in the worktree, uncommitted. [The tracer](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W591/build/tools/lib/test_input_trace.mjs:24>) now uses fs functions captured before tracing for journal I/O. Journals stay in their owning trace directory; recovery copies a killed child’s *body* to an outer trace directory when needed. The restored [W579 test](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W591/build/tools/test_w579_trace_journal.mjs:1>) is registered in the gate tier, affected-test map, and rule registry. Paths-only P-stage tracing was left unchanged.

Ship 126 had two causes: journal reads and deletes went through the outer tracer, creating changed external inputs; and journals copied into parent trace directories became extra trace bodies. The changes address both.

| Check | Result |
|---|---|
| `node --check` on all four changed `.mjs` files; parse both changed JSON files | **PASS** |
| `node build/tools/test_w579_trace_journal.mjs` | **FAIL** — sandbox denies `spawnSync node.exe` with `EPERM` |
| `node build/tools/test_rule_registry.mjs` | **PASS** |
| `node build/tools/test_architecture_regressions.mjs` | **PASS** |
| Requested `npm run test:affected ...` | **FAIL before tests ran** — `spawnSync git EPERM` |
| Traced `test_engine_release_train.mjs` | **FAIL before its suite ran** — `git init` returned `EPERM`; wall clock **1,490 ms** |

A separately launched traced process was force-killed after reading `package.json`. Its journal recovered to a complete trace, and `collectTestTrace` accepted it in both the child and outer trace directories.

**Acceptance remains unverified:** the three fixture tests produced no usable before or after trace counts because `test:affected` could not start them. Release-train was historically **UNTRACEABLE**; its after-classification cannot be measured from the blocked run. The next step is to rerun the requested commands where Node can launch child processes.