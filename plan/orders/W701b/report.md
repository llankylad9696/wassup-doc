# W701b report

## Status

Implementation is partial and stopped at the work-order scope boundary. Release evidence rows now use content-addressed trace-set references, and the release writes their JSON files under `build/releases/tracesets/`. Validation reads both referenced sets and legacy inline `inputPaths`, rejects missing or changed bytes, and annotated-tag verification checks that referenced set blobs are committed with the evidence.

The release train reaches channel synchronization, where `build/tools/channel_sync.mjs:147` calls `validateProtectedValidationEvidence` without its `engineRoot`. The validator therefore looks under the channel-sync process directory and reports a referenced set missing. Fixing this requires a production edit outside W701b's file list. No change was made there, as the order requires stopping at that boundary.

## Changes

- `build/tools/engine_release.mjs`: compact canonical release plans, write one release trace-set file per distinct digest, hydrate refs when seeding the next canonical cache, and account for newly written sets during final input checks.
- `build/tools/protected_validation_evidence.mjs`: resolve and validate either input representation; verify trace-set blobs in the annotated tag.
- `build/tools/test_engine_release_evidence_compact.mjs`: new regression for six hundred tests sharing eight hundred sixty paths, missing and tampered sets, and legacy inline evidence.
- `build/tools/lib/gate_file_tiers.mjs` and `build/config/rule_registry.json`: protect and register the regression.
- `build/tools/lib/release_train_fixture.mjs`: permitted fixture update so fixture release commits include referenced trace-set files.
- `plan/orders/W701b/report.md`: this report.

## Validation

- `node --check` on every changed `.mjs` file: passed.
- Rule registry JSON parse: passed.
- `git diff --check`: passed.
- `node build/tools/test_engine_release_evidence_compact.mjs`: passed; formatted evidence size was 1,141,374 bytes. Tampered and missing sets failed validation; legacy inline evidence passed.
- `node build/tools/test_rule_registry.mjs`: passed (364 rules; all config files tiered).
- `node build/tools/test_architecture_regressions.mjs`: passed.
- `node build/tools/test_engine_release_train.mjs`: failed at `test_engine_release_train.mjs:242` during channel synchronization because the validator looked for trace set `de284c95924a07c0da3e8641aae3898a04176d8d0a5c62c9dabd525d74326f6e` under the wrong root. The required production call site is `build/tools/channel_sync.mjs:147`.

## Work order metadata

- Order: W701b; authority: director work order, with no control-packet entry required by the order.
- Requested model: `gpt-6-luna`. Returned model and effort: not exposed by this execution host.
- Protocol: direct worktree execution; no separate lane request/response IDs or token usage were exposed. Usage: unavailable.
- Completion: partial; no commit made; no network access used.
- Next permitted action: obtain an amended order covering `build/tools/channel_sync.mjs:147`, pass the engine root to the validator there, and rerun the release train.

## SHA-256 evidence

- `build/tools/engine_release.mjs`: `271102ebf0ebf036bf84a13455fa9b2f8167f0d64c0a2348bd2ea0cfffd1b089`
- `build/tools/protected_validation_evidence.mjs`: `a97010d905c8e318d90a17b61ceebe71984f37e95ccb8d11d1b7ad424aaafd09`
- `build/tools/test_engine_release_evidence_compact.mjs`: `4245c8f343fbe87e69a5873d213478922c0e0c2efeddb02db5577c6a95a53a8b`
- `build/tools/lib/gate_file_tiers.mjs`: `ac6866362a7fbe166771490a52bcaef7a1a4ef12dccb609b028e91dfeff82b78`
- `build/tools/lib/release_train_fixture.mjs`: `337d158f8bba016f40a2f8a2bbdaf3366fe48890a65847bb9ced2ae385343533`
- `build/config/rule_registry.json`: `06403baa8c15e8d244c573049a90c48f1df7cd7365596f29e7f224c3a513b541`
