W596 is implemented in four files, with no commit. The watcher and channel sync now run a quick sweep followed by a pruned deep sweep. Each pruned store produces one journal row with its path, owner, and immediate entry count. The watcher’s deep sweep also records a startup duration row in the stage timing journal. See [stale_state.mjs](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W596/build/tools/lib/stale_state.mjs>), [autopilot.mjs](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W596/build/tools/autopilot.mjs>), [channel_sync.mjs](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W596/build/tools/channel_sync.mjs>), and [test_stale_state.mjs](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W596/plan/tools/test_stale_state.mjs>).

| Pruned subtree | Lifecycle owner |
| --- | --- |
| `build/runtime/checkpoints` | `checkpoint_store.mjs`, `p_engine_rebind.mjs` |
| `build/runtime/provider_pages` | `provider_frontier.mjs` |
| `build/runtime/pipeline/*/runs/*` | P pipeline run store, `p_engine_rebind.mjs` |
| `build/runtime/pipeline/*/checks_cache` | `p05_checks.mjs`, `p05_claude_judge.mjs` |
| `build/runtime/claude_bridge` | `claude_session_bridge.mjs` |
| `build/runtime/stage_profiles` | `stage_wallclock_review.mjs` |
| `build/runtime/stale_state/archive` | `stale_state.mjs` |

On the fixture with 400 actionable rows, deep-sweep wall times were:

| Store files | Unpruned | Pruned |
| ---: | ---: | ---: |
| 10k | 9,849 ms | 3,682 ms |
| 50k | 44,946 ms | 4,513 ms |
| 100k | 124,330 ms | 8,659 ms |

The pruned timings were measured before a final one-line directory-count optimization, so they are conservative for the final code.

**Validation:** PASS — `node --check` for all four changed files; stale-state tests; `test_channel_projects.mjs`; `test_engine_release_train.mjs`; `test_w545_cleanup.mjs`; `test_no_local_media_retention.mjs`; `test_rule_registry.mjs`; `test_architecture_regressions.mjs`; and `git diff --check`. PowerShell blocked the `npm` script shim, so the equivalent `npm.cmd run test:affected -- --base HEAD` was used and passed: `AFFECTED_TESTS_SUMMARY passed=173 failed=0`.

The full unpruned deep sweep remains available through the existing sweep CLI. **Automatic daily invocation was not added:** that would require editing the daily maintenance runner, which is outside this order’s allowed files.