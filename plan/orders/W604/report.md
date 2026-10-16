W604 is complete in this worktree. **No commit or ship was made.** The final two identical preship selections each passed **358 tests, reused all 358, ran none, and recorded zero candidate-scope results**. They took **78.6 seconds** and **73.3 seconds**.

The tracer now records audited Git queries as `@git` inputs, recognizes the observed ffmpeg/ffprobe options and lavfi filters, and recovers completed child traces through the journal. Fixture writes use test temp storage, while incomplete traces remain visible and cannot authorize reuse across engine trees. The work is in [test_input_trace.mjs](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W604/build/tools/lib/test_input_trace.mjs>), [affected_tests.mjs](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W604/build/tools/affected_tests.mjs>), and their fixtures. A one-library fixture change reran **one** consuming test, reused the unrelated test, and produced **zero** candidate scopes.

| Slow test | Before, ship 131 | After, alone | After, preship |
| --- | ---: | ---: | ---: |
| `test_engine_release_train` | 1,087 s | 263.7 s | 334.6 s |
| `test_p_recovery_memo` | 254 s | 18.9 s | 116.1 s |
| `test_p_recovery_memo_inputs` | 266 s | 22.8 s | 129.0 s |
| `test_p_recovery_memo_currency` | 398 s | 47.4 s | 140.8 s |
| `test_p_recovery_memo_closed` | 301 s | 23.4 s | 126.5 s |

The latest reported ship had **74 candidate-scope runs**; this selection had **zero**. The explicit allowlist has three entries: `test_p_stage_trace_paths_only` (intentional paths-only child, 8.0 s), `test_w538_trace_tools` (intentional unknown tools and filter, 4.2 s), and `test_resume_anytime` (unreadable external Codex executable, 17.1 s). Two appeared in the preship selection.

**Acceptance:** `node --check` on every changed `.mjs`, every changed test alone, `test_rule_registry`, `test_architecture_regressions`, and the three requested cache tests under `npm.cmd run test:affected` all **PASS**. The `--base HEAD` summary was skipped as Resume 2 directs. The first full pass took 414.3 seconds and ran 14 tests. An intermediate pass reran one broad-closure test because a newly named preship log appeared under `.tmp`; holding that log path constant produced the final two all-reused passes.

The ten widest current closures, in descending input count, are `test_p_supervisor` (4,593), `test_affected_tests_pool_runner` (3,898), `pool_first_w103_offline` (3,728), the four recovery memo tests (2,924–2,925), `test_architecture_regressions` (2,533), `test_engine_release_train` (2,501), and `test_affected_tests_pool` (2,495). Their fan-out remains W622’s scope.