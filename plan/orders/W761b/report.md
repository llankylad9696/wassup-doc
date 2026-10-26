# W761b implementation report

## Result

The release train now finds pending `auto/adopt-*` branches, validates their green gate records, and blocks a normal ship while an uncollected branch remains. Auto-adopt writes an ignored runtime head mirror; collection binds that mirror to the branch head and leaves a `COLLECTED-YYYYMMDD.json` marker for the train.

`plan/tools/collect_auto_adopt.sh` validates the branch base and head, gate evidence, exact package versions in the manifest and lockfile, channel path isolation, and live lane ownership before applying changes. It refuses when a live lane shares the main `node_modules`, runs `npm install` against the collected lockfile, removes the pending record and head mirror, and records the collection marker.

Auto-adopt now compares discovered Remotion source refs and config identity with the current index. For new or changed sources, it runs the W769 intake over the complete catalog, qualifies changed or stale items, and records each item outcome in the branch report and pending record. A prior uncollected branch defers a new auto-adopt run so pending branches cannot stack on the same base.

No channel files were changed by the collection fixture. No commit was made in this W761b worktree.

## Validation

- `node build/tools/test_w761b_release_train_auto_adopt.mjs` — PASS. Covers CLI train blocking and branch naming, collection, pending cleanup, marker creation, unchanged channel sentinel, lockfile mismatch refusal, live shared-node_modules lane refusal, and Remotion intake plus per-item qualification.
- `node build/tools/test_w761_auto_adopt.mjs` — PASS.
- `npm.cmd run test:affected -- --base HEAD` — PASS, seven of seven:
  - `build/tools/test_architecture_regressions.mjs`
  - `build/tools/test_channel_projects.mjs`
  - `build/tools/test_maintenance_digest.mjs`
  - `build/tools/test_release_train.mjs`
  - `build/tools/test_w761_auto_adopt.mjs`
  - `build/tools/test_w761b_release_train_auto_adopt.mjs`
  - `build/tools/test_w766b_compliance_integration.mjs`
- `node --check` on the changed JavaScript files, `bash -n plan/tools/collect_auto_adopt.sh`, and `git diff --check` — PASS.
- `node build/tools/test_engine_release_train.mjs` — FAIL at channel sync. The fixture's `build/config/channel_freshness_policy.json` contains the literal `# fixture protected file`, so channel profile migration rejects it as invalid JSON. The fixture setup in `build/tools/lib/release_train_fixture.mjs` does not seed the current freshness policy; that file is outside this order's allowlist and was not changed.
- The exact `npm run test:affected -- --base HEAD` PowerShell invocation was blocked because this machine disables `npm.ps1`; the repository's `npm.cmd` equivalent above passed.

## Shared registration follow-ups

The shared files named by the order were left unchanged. Recommended rows for a follow-up:

- `build/tools/lib/gate_file_tiers.mjs`: add `plan/tools/collect_auto_adopt.sh` and `build/tools/test_w761b_release_train_auto_adopt.mjs` as `HARDCODED`. `build/tools/lib/release_train.mjs` and `build/tools/lib/maintenance_auto_adopt.mjs` are already registered.
- `build/config/affected_tests.json`: map `build/tools/lib/release_train.mjs` to both `build/tools/test_release_train.mjs` and `build/tools/test_w761b_release_train_auto_adopt.mjs`; map `build/tools/lib/maintenance_auto_adopt.mjs` to both `build/tools/test_w761_auto_adopt.mjs` and `build/tools/test_w761b_release_train_auto_adopt.mjs`; map `plan/tools/collect_auto_adopt.sh` and `build/tools/test_w761b_release_train_auto_adopt.mjs` to the new W761b test.
- `build/config/rule_registry.json`: extend `w611-batched-release-train` to cover pending auto-adopt branches and require exact branch-head, green-gate, lockfile, and shared-lane checks before collection; name `plan/tools/collect_auto_adopt.sh` and the W761b test as enforcement.

## Execution metadata

- Requested route: `gpt-6-luna`, effort `xhigh` (per the order). Returned model and effort telemetry: unavailable from this execution host.
- Protocol: direct workspace execution of the user-provided W761b order; report format is Markdown. Authority mode: the exact user-provided work order; no control-packet entry was required.
- Request/response identifiers and exact token usage: unavailable.
- Completion: implementation and authorized validation completed; the engine release-train fixture failure above remains an out-of-scope validation blocker.
- Next permitted action: a follow-up order may repair the release-train fixture's missing valid freshness policy and add the shared registration rows listed above.

## Changed paths and evidence hashes

- `build/tools/lib/release_train.mjs` — SHA-256 `21600C9C454701FBC0FD3B780A27B357E8B410C647BADF729C019447A2ABB6B2`
- `build/tools/lib/maintenance_auto_adopt.mjs` — SHA-256 `CF06377F0C3CF4B61EC06B45EBC7CC582E44E0BAF87E2148342503763B52FF96`
- `plan/tools/collect_auto_adopt.sh` — SHA-256 `F238D31E32A854FCE65348B2D46EC7B49DC0978F4A0DD12AEF82A10E3D87410E`
- `build/tools/test_w761b_release_train_auto_adopt.mjs` — SHA-256 `817D4F74A6141A719C7451DCE6346B9B49D191DF401680C9DB7955C2867E3FF2`
- `plan/orders/W761b/report.md` — this report.
