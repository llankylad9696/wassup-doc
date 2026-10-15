## W591 acceptance

The tracer repair is in W591, uncommitted. Journal I/O now uses untraced filesystem functions, journals stay in their owning trace directory, and the collector counts validated generated-fixture child bodies when checking whether a child trace is present. This addresses both ship-126 failures: journal I/O appearing as changed inputs and parent-directory journals adding extra trace bodies.

| Check | Result |
|---|---|
| `node --check` on every changed `.mjs`; changed JSON parsed | **PASS** |
| `test_w579_trace_journal.mjs` | **PASS** |
| `test_rule_registry.mjs` | **PASS** |
| `test_architecture_regressions.mjs` | **PASS** |
| Exact `npm run test:affected ...` command | **FAIL:** 323 passed, 4 failed because this worktree’s local `ffmpeg-static` and `pmtiles` installs cannot resolve their package entry points. All requested W591 tests passed within that run. |
| Traced `test_engine_release_train.mjs` | **PASS:** TRACEABLE, 36 root bodies, 2,576 inputs; **779.157 s** in the affected suite. |

Measured under the outer runner, fixture body counts stayed unchanged from the HEAD tracer: `test_canonical_test_reuse` **1 → 1**, `test_affected_tests_pool` **1 → 1**, and `test_preship_single_pool` **2 → 2**.

Release-train was **UNTRACEABLE** before the final collector fix (**308.158 s** isolated) and **TRACEABLE** afterward (**249.462 s** isolated). The earlier ship-130 observation was UNTRACEABLE at **3,366 s**. The four package failures are outside W591’s owned source paths, so the full suite is not green. No commit, ship, network access, or live-channel action was made.