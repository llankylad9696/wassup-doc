# W775 implementation report

## Result

Implemented the shared process helper and migrated the HyperFrames render wrapper plus the three `npx` launch paths. The observed starting revision was `c10243811383eca2628e898ab996f43d890bfa31`; the worktree was clean and its runtime sidecar matched HEAD.

- `killTree` uses hidden Windows `taskkill.exe /pid <pid> /T /F`, falls back to `child.kill`, and kills detached POSIX process groups.
- `directCommand` resolves a Windows npm `.cmd` or `.bat` shim to `node.exe` and its JavaScript entrypoint. Unresolvable shims return `null` so callers fail closed.
- `spawnTree` forces `windowsHide: true` and `shell: false`.
- `hyperframes_render_wrapper.mjs` uses tree kills and detached process groups on POSIX. `audit_all.mjs`, `render_chapter.mjs`, and `snapshot_regression.mjs` resolve the local `node_modules/.bin/npx` shim directly. The render still passes `--gpu`.
- `SHELL_TRUE_AUDITED` is empty; the architecture regression scans `build/tools` and, in engine projects, `plan/tools`.

The HyperFrames application reinforced using one launch boundary for hidden windows and shim-free execution, and one termination boundary for process trees. No application code was copied.

## Validation

- `node --check` passed for all seven changed `.mjs` files.
- `node build/tools/test_process_tree.mjs` passed. It parsed the npm shim fixture, refused an unresolvable shim, verified the injected Windows `taskkill` invocation, killed a real parent and child process tree, and reported 34 current raw-kill files against the 35-file baseline.
- `node build/tools/test_architecture_regressions.mjs` passed.
- `git diff --check` passed.
- `npm.cmd run test:affected -- --base HEAD` exited one. The runner selected 285 tests, then stopped on `affected test mutated repository state: build/tools/test_w771_catalog_harness.mjs`. During that run, `plan/orders/W771/proto/w771-block.jpg` changed and `debug.log` appeared; the fixture was restored byte-for-byte from HEAD and the generated log was removed. No W771 paths remain changed.
- The runner classified `build/tools/test_p_supervisor.mjs` and `build/tools/test_w722_media_process_pool.mjs` as `FLAKY_UNDER_LOAD`; it reported that both passed alone. The affected suite did not finish green, so the remaining selected tests are not claimed as passing.

There were four explicit `shell: true` launch sites before this change: two in `audit_all.mjs`, one in `render_chapter.mjs`, and one in `snapshot_regression.mjs`. The architecture regression now finds zero.

## Current non-test raw `.kill(` file list

The helper `build/tools/lib/process_tree.mjs` and test files are excluded from this list. The W775 migration removed `hyperframes_render_wrapper.mjs` from the pre-change list; remaining files are:

```text
build/tools/affected_tests.mjs
build/tools/auto_repair_runner.mjs
build/tools/engine_pulse_sidecar.mjs
build/tools/lib/artifact_journal.mjs
build/tools/lib/autopilot_drain.mjs
build/tools/lib/autopilot_supervisor.mjs
build/tools/lib/channel_runtime_state.mjs
build/tools/lib/codex_text_client.mjs
build/tools/lib/engine_pulse.mjs
build/tools/lib/gemini_admission.mjs
build/tools/lib/luna_image_watchthrough_qualification.mjs
build/tools/lib/media_process.mjs
build/tools/lib/p_pipeline_migration.mjs
build/tools/lib/p05_luna_judge.mjs
build/tools/lib/provider_clients.mjs
build/tools/lib/release_marker.mjs
build/tools/lib/resume_cursor_projection.mjs
build/tools/lib/reuse_ledger.mjs
build/tools/lib/ship_quiet.mjs
build/tools/lib/siglip_scorer.mjs
build/tools/lib/stage_journal.mjs
build/tools/lib/stage_retry_store.mjs
build/tools/lib/stale_state.mjs
build/tools/lib/supervisor_side_lane.mjs
build/tools/lib/treatment_fixture_qa.mjs
build/tools/lib/work_orders.mjs
build/tools/media_library.mjs
build/tools/refresh_provider_qualifications.mjs
build/tools/refresh_route_qualifications.mjs
build/tools/stage_runner.mjs
build/tools/storage_preflight.mjs
plan/tools/collect_auto_adopt.sh
plan/tools/rehearse_a04.mjs
plan/tools/storage_guard.mjs
```

## Rows for the shared registries

Per the order, `build/tools/lib/gate_file_tiers.mjs`, `build/config/affected_tests.json`, and `build/config/rule_registry.json` were not edited.

- Gate tier: add `build/tools/lib/process_tree.mjs` as `HARDCODED`, consistent with the existing protected HyperFrames process wrapper.
- Affected tests: map `build/tools/lib/process_tree.mjs` to `build/tools/test_process_tree.mjs` and `build/tools/test_architecture_regressions.mjs`.
- Rule registry: add id `process-tree-kill`; state that new raw child `.kill(` callsites are prohibited and the non-test file list may only shrink; enforce it with `build/tools/test_process_tree.mjs` symbol `RAW_KILL_BASELINE`.

## Changed paths

```text
build/tools/lib/process_tree.mjs
build/tools/test_process_tree.mjs
build/tools/lib/hyperframes_render_wrapper.mjs
build/tools/render_chapter.mjs
build/tools/audit_all.mjs
build/tools/snapshot_regression.mjs
build/tools/test_architecture_regressions.mjs
plan/orders/W775/report.md
```

## Director collection (Opus, 2026-10-27)
- Defect fixed at collection: `npx` resolved to node_modules/.bin/npx.cmd, which no npm project has (the fixture shim hid it); every `npx hyperframes ...` in render_chapter/audit_all/snapshot_regression would have failed closed. Now `localBinCommand(root, ["hyperframes", ...])` runs the pinned local bin; regression runs the real bin and checks the pinned version.
- Ratchet scans code files only (it counted build/tools/CLAUDE.md, which documents the rule).
- Shared rows applied: gate tier HARDCODED (process_tree + its test), affected_tests mapping, rule process-tree-kill.
