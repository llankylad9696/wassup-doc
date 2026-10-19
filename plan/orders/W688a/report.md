# W688a report

## Steps

1. **Policy file — done.** Added the Titanic Works policy with the specified defaults and channel values, plus the first sixteen W686a source-register URLs (S1–S16), each retrieved on 2026-10-19.
2. **Pure library — done.** Added policy resolution and lock verification, allocation/graph segment projection, narration spans, originality and templating assessments, synthetic disclosure, packaging checks, episode signatures, and hash-bound receipts.
3. **Receipt schema — done.** Added `PlatformComplianceReceiptV1` with closed object shapes and the required receipt fields.
4. **Policy lock — done.** Added the Titanic Works lock with policy hash `sha256:da96b5389e2672bd8586df6c962f950f9a7e4d19a0e8095229db8176fd8267d8`.
5. **P00 freeze and rebind — done.** P00 hashes and verifies both compliance config files, resolves the selected profile policy, and maps changes to P03 rebind.
6. **Profile approval — done.** `approveChannelProfile` now requires a `byChannel` entry and accepts a root option defaulting to `process.cwd()`.
7. **Test and registry rows — implemented.** Added the W688a test and the three named registry rows. The W688a test passes. The registry test exposes an additional config-coverage requirement described below; adding those extra registry records would violate this order’s “nothing else in that file” restriction.

## Acceptance

- `node --check` on every changed `.mjs` file: **PASS** — platform compliance library, P00 context, P stage runtime, P engine rebind, channel profile validator, W688a test, and the updated W358 P00 fixture.
- `node -e` JSON parsing for both new config files and the receipt schema: **PASS**.
- `node build/tools/test_w688a_platform_compliance.mjs`: **PASS** — `test_w688a_platform_compliance: PASS`.
- `node build/tools/test_rule_registry.mjs`: **FAIL** — `build/tools/test_rule_registry.mjs:114` reports `build/config/platform_compliance_locks.json is missing from rule-registry config coverage`. That gate also requires config-governance rule IDs for each new JSON config. The order permits only the three named compliance rows and prohibits other changes to `rule_registry.json`.
- `node build/tools/test_architecture_regressions.mjs`: **PASS** — `TQP ARCHITECTURE REGRESSION PASS`.
- `npm.cmd run test:affected -- --base a560db1b05d000532ae6e0de166dc8e218383dd6`: **FAIL** — `AFFECTED_TESTS_SUMMARY passed=201 failed=2` (`traced=197`, `candidate=2`, `reused=traced-inputs:55`, `portableShare=98%`). The failures are `test_channel_profile_validator.mjs`, whose legacy `fixture-channel` now correctly lacks the newly required policy entry, and `test_rule_registry.mjs`, with the config-coverage failure above. The W358 P00 fixture omission from the first run was fixed within the permitted P00-input test exception; it passes in the final affected run.
- `git diff --check`: **PASS** — clean.
- `git diff --stat`: **PASS** — tracked changes are limited to listed files; `git status --short` also shows only the permitted new config, schema, library, and W688a test files.

No commit was made. The remaining acceptance failures require either expanding the allowed registry rows/config coverage and updating the existing profile-validator fixture test, or revising the work-order scope.
