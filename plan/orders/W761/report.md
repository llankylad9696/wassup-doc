# W761 implementation report

## Result

Implemented the gated auto-adopt path in the authorized files. Package and registry candidates are discovered from the engine policy, and any adoption is isolated to a fresh `auto/adopt-YYYYMMDD` worktree branch. Passing candidates receive a report and `build/runtime/auto_adopt/pending_release.json`; a failing gate removes the candidate branch and records a bounded auto order. The daily digest reports current, pending, failed, or deferred status. Structured npm discovery errors now fail closed instead of appearing as an empty, current package list.

No package or catalog was adopted during this order. The real dry run found one package update and made no install, branch, release, or channel change.

## Current dry-run output

Ran `node build/tools/maintenance_daily.mjs --auto-adopt-dry-run` with `npm_config_cache` directed to the temporary directory because the sandbox denied access to its default npm cache. Output:

```json
{"status":"PASS","findings":0,"skipped":false,"autoAdopt":{"schemaVersion":1,"checkedAt":"2026-10-26T02:39:07.798Z","date":"20261026","status":"dry-run","dryRun":true,"packages":[{"name":"maplibre-gl","current":"6.15.0","latest":"6.16.0","major":false}],"registryItems":[],"remotionItems":[],"remotionIntake":{"status":"intake-not-built","sourceConfig":"build/config/remotion_library_intake.json","entrypoint":"build/tools/remotion_library_intake.mjs","excluded":[]},"majorVersionUpdates":[],"wouldAdopt":1,"registryDeferred":null},"digest":null,"report":"build/runtime/maintenance/daily_report.json"}
```

The HyperFrames registry had no changes. The W755 Remotion intake config and runner are absent, so the dry run reports `intake-not-built`. No fixture, audit-delta, affected-test, or treatment gate was run because this was a dry run.

## Validation

- `node build/tools/test_w761_auto_adopt.mjs` — PASS. Covers exact lockfile updates on an isolated branch, pending-release evidence, unchanged source HEAD and channel sentinel, failed-gate auto order without a branch, dry-run isolation, and structured npm errors.
- `node build/tools/test_hyperframes_registry_watch.mjs` — PASS.
- `node build/tools/test_qualification_refresh.mjs` — PASS, four tests.
- `node plan/tools/test_prepare_lane_dependencies.mjs` — PASS, eleven tests.
- `npm.cmd run test:affected -- --base HEAD` — PASS, nine of nine:
  - `build/tools/test_architecture_regressions.mjs`
  - `build/tools/test_channel_projects.mjs`
  - `build/tools/test_hyperframes_catalog.mjs`
  - `build/tools/test_hyperframes_registry_watch.mjs`
  - `build/tools/test_job_revision.mjs`
  - `build/tools/test_maintenance_digest.mjs`
  - `build/tools/test_maintenance.mjs`
  - `build/tools/test_rule_registry.mjs`
  - `build/tools/test_w761_auto_adopt.mjs`
- `node --check` on the changed dependency collector and W761 test — PASS.
- `git diff --check` — PASS.

The normal npm cache attempt returned a structured `EPERM` error in this sandbox. The collector now records such an error as failed dependency discovery; the successful dry run above used the permitted temporary cache.

## Follow-ups outside this order's file list

1. The current `plan/tools/ship_release.sh` does not read `pending_release.json` or collect `auto/adopt-*` branches. The pending branch is recorded, but the next batch ship will not include it automatically until that release integration is added. That script was not in W761's authorized file list.
2. Implement the W755 Remotion library intake config and runner so MIT/MIT-0 library changes can be discovered and qualified. Until then, Remotion library intake remains explicitly unavailable.
3. The order forbids edits to the three shared registration files. Add these rows in a follow-up:

   - `gate_file_tiers.mjs`: classify `build/tools/lib/maintenance_auto_adopt.mjs`, `build/tools/lib/maintenance_dependencies.mjs`, and `build/tools/test_w761_auto_adopt.mjs` as `HARDCODED`; add `build/config/maintenance_policy.json` to `rule_registry.json` `configCoverage` as `HARDCODED`. `maintenance_daily.mjs` and `hyperframes_registry_watch.mjs` are already in the hardcoded list.
   - `affected_tests.json`: map `build/tools/lib/maintenance_auto_adopt.mjs` to `build/tools/test_w761_auto_adopt.mjs`; map `build/tools/lib/maintenance_dependencies.mjs` to `build/tools/test_w761_auto_adopt.mjs` and `build/tools/test_maintenance.mjs`; map `build/config/maintenance_policy.json` to `build/tools/test_w761_auto_adopt.mjs`, `build/tools/test_hyperframes_registry_watch.mjs`, and `build/tools/test_maintenance.mjs`. Keep the existing daily and registry watcher mappings.
   - `rule_registry.json`: add an enforced rule that package, registry, and Remotion changes are prepared only in an isolated exact-version branch, require the listed gates, write pending-release evidence only after green gates, and leave the source checkout and channels unchanged. Enforce it through `build/tools/lib/maintenance_auto_adopt.mjs` and `build/tools/test_w761_auto_adopt.mjs`.

## Worktree scope

Tracked changes are limited to the four authorized existing files. New files are the authorized auto-adopt helper and test plus this report. No commit was made.
