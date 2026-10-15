**W601 is implemented and uncommitted.** The retry store now writes an atomic, hashed file per work unit, so updates no longer read and rewrite the full history. The rebind and operator snapshot readers use the store API. Migration of a copy of the live 5.5 MB file preserved all **2,747 work units** and **43 stage attempts**, left one renamed backup, and took **37.3 s** on a warmed run (**104.1 s** on the earlier cold run). No ship or live-channel write was performed.

| Stored units | Whole-file update | New update, settled median |
| ---: | ---: | ---: |
| 1,000 | 17.3 ms | 19.2 ms |
| 10,000 | 104.4 ms | 13.0 ms |
| 50,000 | 443.3 ms | 11.6 ms |

An **863 update replay** against the live-sized 2,747-unit copy took **104.6 s before** and **20.3 s after**. At only 1,000 stored units, the same replay was slower after the change (18.7 s versus 22.5 s); the benefit comes as history grows.

**Verification:** `node --check` passed for every changed JavaScript file. The retry-store tests, each of the four requested reader tests, `test_perf_invariants.mjs`, `test_rule_registry.mjs`, and `test_architecture_regressions.mjs` passed. The operator snapshot test also passed: **48 direct tests passed, zero failed**. `git diff --check` passed.

**Affected-test gate: FAIL.** Two runs of `npm.cmd run test:affected -- --base HEAD` ended with `test:affected: timed out waiting for reuse ledger lock`; neither emitted an `AFFECTED_TESTS_SUMMARY` line. Its shared ledger is under the engine’s common `.git` directory, outside W601. I left that ledger and lock untouched.

**P05 integration remains required before release.** [p05_checks.mjs](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W601/build/tools/p05_checks.mjs>) is outside this order’s edit scope. The director should replace its two direct-read lines with:

```js
const priorUnits=openStageRetryStore({root:context.root}).listWorkUnits({episode:context.episode,stageId:"P05"});
```

Until then, P05 cannot find prior units after migration.

| Other growing runtime store | Observed cost and growth | Owner |
| --- | --- | --- |
| Pipeline runs | ~2.1 GB, ~100k files across 29 run directories; historical average ~72 MB/run | P pipeline run store / `p_engine_rebind.mjs` |
| Checkpoints | ~1.5 GB, ~152k files across 28 run directories; historical average ~54 MB/run | `checkpoint_store.mjs` / `p_engine_rebind.mjs` |
| Provider pages | 630 MB, 15,902 files; 10,230 files totalling 326 MB were last modified on October 13 | `provider_frontier.mjs` |
| Stale sweep ledger | 236 MB, 597,888 rows across 15,913 sweeps; average ~14.8 KB/sweep | `stale_state.mjs` |
| Stage journals and timing | 7.5 MB of lock holds and 3.3 MB of timing rows; append with events | `stage_journal.mjs` / `stage_timing.mjs` |

Automatic approval review blocked recursive removal of the ignored `.tmp/W601-*` benchmark copies, so those temporary artifacts remain in this worktree.