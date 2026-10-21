# W701a implementation report

## Status

The release-train reuse repair is complete and validated. The other defect tests and the full 17-test timing inventory remain blocked because the cited source log, `plan/orders/W449/ship_20261021f_runner.out`, is absent from this checkout. The retained `ship142_runner.out` has a different audit (`executed=240 explained=165 defects=75`), so I did not substitute its broader test set.

## Changes

- `build/tools/test_engine_release_train.mjs` now creates fixtures under the test harness temp root (or the OS temp root for standalone runs), keeping generated state out of repo runtime paths.
- `build/tools/fixtures/engine_release_train_units_fixture.mjs` uses the same temp-root behavior.
- `build/tools/lib/release_train_fixture.mjs` resolves Git to an absolute executable path for fixture invocations. This is a test fixture edit outside the named list, permitted by the order’s fixture exception; no production code changed.

## Timing and affected-test evidence

- Before: `2691s`, as quoted in the W701a order history. The cited W449 runner file was not present to independently verify that value.
- After: `515961ms` (`test_engine_release_train: PASS`); the canonical cache record reports a complete `traced` input closure.
- First `npm.cmd run test:affected -- --base de3b9652e2ec15c9842a3c1efd8fd8df8dfa0e92`: passed seven selected tests.
- Second invocation reused all seven:

```text
REUSED_TEST build/tools/test_architecture_regressions.mjs
REUSED_TEST build/tools/test_engine_release_train_units_discovery.mjs
REUSED_TEST build/tools/test_engine_release_train_units_failures.mjs
REUSED_TEST build/tools/test_engine_release_train_units_new_failure.mjs
REUSED_TEST build/tools/test_engine_release_train_units_protected_failures.mjs
REUSED_TEST build/tools/test_engine_release_train_units.mjs
REUSED_TEST build/tools/test_engine_release_train.mjs
```

## Validation

- `node --check` passed for all three changed `.mjs` files.
- All five release-train unit groups passed on their own.
- `node build/tools/test_rule_registry.mjs` passed.
- `node build/tools/test_architecture_regressions.mjs` passed.
- `git diff --check` passed. No commit was made.

## Remaining input needed

Please provide `plan/orders/W449/ship_20261021f_runner.out` or identify the correct runner log containing the 17 `SHIP_REUSE_DEFECT` lines. That source is needed to name and time the exact tests without expanding the order to the different 75-defect audit.
