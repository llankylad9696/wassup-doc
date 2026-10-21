# W701b report

## Status

Complete. Release evidence stores test input paths by content-addressed trace-set digest. Every production reader passes the checkout that contains its evidence, and channel sync carries trace sets with release evidence. Both trace-set and legacy inline records validate, including channel adoption. No production file outside the amended file list was needed.

## Changes

- `build/tools/engine_release.mjs`: compact each result's `inputIdentity` to `traceSetSha256`, write one content-addressed trace-set file per distinct set, and hydrate paths when reusing canonical evidence.
- `build/tools/protected_validation_evidence.mjs`: resolve and validate either trace-set references or legacy inline paths; verify referenced trace-set blobs in annotated releases.
- Reader roots: `channel_sync` passes `engineRoot`; `production_mode` passes `ROOT`; `run_preflight` passes the channel `root`; `automatic_repair` and both `provider_qualification_release` readers pass their `root`; `build_delegation` accepts and passes `root`; the affected-tests fixture passes its temporary `root`. Existing `engine_release` and protected-evidence readers already pass `root`.
- `channel_sync` already overlays tracked `build/releases/**` artifacts from the tagged release. This covers `build/releases/tracesets/**`; the release-train fixture verifies the synced trace-set bytes equal the tagged Git blobs.
- `build/tools/test_engine_release_train.mjs` fixture addition converts generation-zero evidence to the legacy inline shape and exercises channel adoption; its generation-one scenario verifies copied trace-set artifacts. The test fixture edit is the smallest change needed for the amended end-to-end legacy adoption requirement.
- Completed in the existing W701b commit: compact-evidence regression, rule-registry enforcement, and release-train fixture packaging of referenced trace sets.

## Validation

- `node --check` on all 13 changed `.mjs` files: PASS.
- `node build/tools/test_engine_release_evidence_compact.mjs`: PASS; 1,141,374 bytes for six hundred tests sharing eight hundred sixty paths. Missing and tampered trace sets fail; legacy inline evidence passes.
- `node build/tools/test_engine_release_train.mjs`: PASS; end-to-end sync and adoption, including old inline evidence and current trace-set references (356,852 ms).
- `node build/tools/test_w698c_run_preflight.mjs`: PASS.
- `node build/tools/test_adoption_drift.mjs`: PASS.
- `node build/tools/test_rule_registry.mjs`: PASS (364 rules; all config files tiered).
- `node build/tools/test_architecture_regressions.mjs`: PASS.
- `git diff --check`: PASS.
- Implementation changes are limited to amended-order files plus the reported test-fixture edit; `report.md` is the required report. `plan/orders/W701b/W701b.md` was already modified at task start with the user-provided amendment and was not changed during implementation.

## Work-order metadata

- Order: W701b; authority: Opus director order and the standing user statement cited in the order. No control-packet entry was required; work resumed at the specified exact starting commit.
- Requested model: `gpt-6-luna`. Returned model/effort, request/response identifiers, and exact token usage: unavailable from this execution host.
- Protocol: direct execution in `.worktrees/W701b`; no network used.
- Completion: complete; no commit, release operation, push, or publication performed.
- Blockers: none.
- Next permitted action: the director may include this work in the next release batch because the end-to-end train and all acceptance checks pass.

## SHA-256 evidence

- `build/tools/channel_sync.mjs`: `7b47ae1e6fe0b8ea16ddc2e14d7fc0c3d02795a67125dce953f369d3b8c93e46`
- `build/tools/fixtures/affected_tests_pool_fixture.mjs`: `bc2cb8ba08bef61a6a07aabbbb062e2ef383a926228acf4de58df8fb8f2c01aa`
- `build/tools/lib/automatic_repair.mjs`: `1205c656cfed00d73f39fa880302bcfe3b21beab628fd2543c7d0202b5069e81`
- `build/tools/lib/build_delegation.mjs`: `86610398b83817d562ca98fec31fd6d72940c0d624129b9a7771cf35da727c90`
- `build/tools/lib/provider_qualification_release.mjs`: `fdb6aa9bac7c76fa4b54ad3f5b067d7206907afb6af8a4ce11fa9f75019f26a0`
- `build/tools/production_mode.mjs`: `4396d57a1576c8d639091f8ce149318033d2b863c191e4fb0e54b373fb87238b`
- `build/tools/run_preflight.mjs`: `a4212f5febbab3d24fbb25c4220ee89a5513fcc5b90c4854bd74937ea2a6af2b`
- `build/tools/test_engine_release_train.mjs`: `072bcd5a4c76c869827e658725bcbe1ffeafdc7ea9e7809b7dd3243a709e9b19`
- `build/tools/engine_release.mjs`: `271102ebf0ebf036bf84a13455fa9b2f8167f0d64c0a2348bd2ea0cfffd1b089`
- `build/tools/protected_validation_evidence.mjs`: `a97010d905c8e318d90a17b61ceebe71984f37e95ccb8d11d1b7ad424aaafd09`
- `build/tools/test_engine_release_evidence_compact.mjs`: `4245c8f343fbe87e69a5873d213478922c0e0c2efeddb02db5577c6a95a53a8b`
- `build/tools/lib/gate_file_tiers.mjs`: `ac6866362a7fbe166771490a52bcaef7a1a4ef12dccb609b028e91dfeff82b78`
- `build/config/rule_registry.json`: `06403baa8c15e8d244c573049a90c48f1df7cd7365596f29e7f224c3a513b541`
- `build/tools/lib/release_train_fixture.mjs`: `337d158f8bba016f40a2f8a2bbdaf3366fe48890a65847bb9ced2ae385343533`
