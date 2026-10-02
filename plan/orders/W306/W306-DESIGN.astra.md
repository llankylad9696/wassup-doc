Decision: **do not preship main or W260 yet**. Main has one intended W253A test mismatch and environment failures. W260 adds a real configuration registration defect plus the same environment failures. No quality gate should be weakened.

## Failure classification

| Test | Classification | Root cause and evidence | Exact fix |
|---|---|---|---|
| `build/tools/test_archival_sources.mjs` | **Stale test vs intended change** | W253A (`eccd586`) changed DPLA parsing to top-level `rights` and `mediaMaster`. The test at line 257 still expects `sourceResource.rights`; the log shows `actual: null`, expected `NoC-US`. | Update the DPLA fixture and assertions in `build/tools/test_archival_sources.mjs` to use top-level `rights` and `mediaMaster`. Keep the restrictive-rights assertions, including rejection when rights are absent or unknown. Do not revert W253A. |
| `build/tools/test_channel_neutral_engine_invariants.mjs` | **Cascade from stale test** | Its failure is explicitly `source rights and provenance must remain explicit and restrictive failed in test_archival_sources.mjs`. It has no independent failure. | Fix `test_archival_sources.mjs`; rerun this invariant. Do not weaken the channel-neutral invariant. |
| `build/tools/test_sot_phase_b.mjs` | **Worktree/test-runner environment, pending isolated confirmation** | The assertion is `null !== 0` at line 70. A null child-process status means the subprocess did not exit normally; the supplied log contains no SOT semantic assertion or stderr. | Re-run from the correctly bootstrapped W260 worktree with subprocess `error`, `signal`, and stderr surfaced. Ensure the runner uses the W260 repository root and resolves the current engine implementation files. Do not change the expected exit code. If it still returns `status: null` after setup, diagnose the reported child-process error before editing code. |
| `engine/tests/test_pipeline_e2e_fixture.mjs` | **Worktree environment** | W260 gives the direct cause: `catalog render requires the pinned HyperFrames 0.8.67 package` at line 555. | Install and expose the repository-pinned HyperFrames **0.8.67** package in the preship worktree before running tests. Verify the resolver sees exactly `0.8.67`. No pipeline or test-gate change is required. |
| `build/tools/test_failure_policy.mjs` | **Real W260 regression, with incomplete evidence in the excerpt** | It passes on main and fails only on W260. The supplied excerpt omits its assertion, but the adjacent W260 registry failure identifies a newly integrated configuration omission: `supervisor_side_lane.json` is in zero gate-integrity tiers. | Inspect the first assertion from the full isolated failure output, then add the side-lane policy/config to the canonical failure-policy registry at its intended enforcement level. Do not add an allowlist exception or downgrade the policy. This fix must be paired with the registry fix below. |
| `build/tools/test_rule_registry.mjs` | **Real W260 regression** | The log is conclusive: `build/config/supervisor_side_lane.json must appear in exactly one gate-integrity tier`, actual `0`, expected `1`, at line 70. | Add `build/config/supervisor_side_lane.json` to exactly one appropriate gate-integrity tier in the canonical tier manifest. Check that it is not duplicated in another tier. |
| `build/tools/test_worker_orchestration.mjs` | **Worktree environment** | `reuse_identity.mjs:121` throws `reuse identity requires at least one current engine implementation file`. The same error occurs only in the W260 fresh-worktree paths. | Bootstrap the worktree so the configured engine implementation paths resolve to at least one real file, relative to the W260 repository root. Ensure the temporary test fixture inherits or copies those files. Do not change `build/tools/lib/reuse_identity.mjs` to accept an empty set. |
| `engine/tests/pool_first_w103_offline.test.mjs` | **Worktree/test-fixture environment** | Its temporary fixture `.tmp/w103-pool-first-8Fh0x4` fails with the same `reuse identity requires at least one current engine implementation file` error from `media_pool_adapter.mjs:1132`. | Fix the fixture bootstrap/path resolution so the temporary W103 worktree contains the current engine implementation files and resolves them from the fixture root. Keep the W103 identity requirement intact. |
| `engine/tests/pool_shadow_telemetry.test.mjs` | **Worktree/test-fixture environment** | `s12_reuse_identity.mjs` reports `S12 reuse identity source is missing: build/tools/lib/media_pool_adapter.mjs`. The failure occurs before the legacy hash comparison. | Make the shadow fixture include `build/tools/lib/media_pool_adapter.mjs`, or resolve that source against the W260 repository root instead of the reduced fixture directory. Only after this passes should expected hashes or fixture bytes be reviewed. |
| `engine/tests/test_pipeline_e2e_fixture.mjs` on main | **Worktree environment** | Main’s excerpt shows only the affected-test failure; W260 supplies the underlying missing-package error. | Apply the same pinned HyperFrames 0.8.67 worktree setup to main. |

The W260 `test_failure_policy` diagnosis needs one verification step because its assertion text is absent from `W260.failures.txt`. It must not be “fixed” by changing the test expectation based solely on the 7,993-byte output.

## Luna lane decision spec

### Decisions

1. Apply the lane on W260 commit `2475aac`.
2. Treat W253A (`eccd586`) as intentional. Update the archival-source test contract to the top-level DPLA schema.
3. Register `build/config/supervisor_side_lane.json` in exactly one gate-integrity tier and in the corresponding failure-policy registry.
4. Repair preship worktree and temporary-fixture provisioning for:
   - HyperFrames 0.8.67.
   - Current engine implementation files.
   - `build/tools/lib/media_pool_adapter.mjs` for the S12 shadow fixture.
5. Preserve all fail-closed identity, rights, provenance, and gate-integrity requirements.
6. Do not alter production reuse-identity logic to make missing files acceptable.

### Files

Expected code/test/config touch points:

- `build/tools/test_archival_sources.mjs`
- The canonical gate-integrity tier manifest consumed by `build/tools/test_rule_registry.mjs`
- The canonical failure-policy registry consumed by `build/tools/test_failure_policy.mjs`
- The preship worktree bootstrap used by `test:affected`
- The temporary-fixture setup used by:
  - `engine/tests/pool_first_w103_offline.test.mjs`
  - `engine/tests/pool_shadow_telemetry.test.mjs`
  - `build/tools/test_worker_orchestration.mjs`

Files requiring investigation but no weakening change:

- `build/tools/lib/reuse_identity.mjs`
- `build/tools/lib/model_worker_pool.mjs`
- `build/tools/lib/s12_reuse_identity.mjs`
- `build/tools/lib/media_pool_adapter.mjs`
- `build/tools/test_sot_phase_b.mjs`

### Steps

1. Create the Luna lane from W260 at `2475aac`.
2. Update `build/tools/test_archival_sources.mjs` for top-level DPLA `rights` and `mediaMaster`. Add or retain checks proving that missing and non-permissive rights remain rejected.
3. Locate the tier manifest referenced by `build/tools/test_rule_registry.mjs`. Add `build/config/supervisor_side_lane.json` once, in its intended tier.
4. Run `build/tools/test_failure_policy.mjs` in isolation, capture its first assertion, and update the canonical policy registration if it requires a separate side-lane entry.
5. Fix the preship bootstrap:
   - install dependencies from the repository lockfile;
   - install/expose pinned HyperFrames `0.8.67`;
   - resolve engine implementation paths relative to the worktree root;
   - verify at least one engine implementation file exists before launching worker tests.
6. Fix temporary fixture provisioning so the W103, S12, and worker tests carry the required source files. In particular, make `build/tools/lib/media_pool_adapter.mjs` available to the S12 fixture.
7. Run the isolated failures, then the complete affected suite from a second clean W260 worktree.

### Tests

Run these first after each relevant fix:

```text
build/tools/test_archival_sources.mjs
build/tools/test_channel_neutral_engine_invariants.mjs
build/tools/test_sot_phase_b.mjs
build/tools/test_failure_policy.mjs
build/tools/test_rule_registry.mjs
build/tools/test_worker_orchestration.mjs
engine/tests/pool_first_w103_offline.test.mjs
engine/tests/pool_shadow_telemetry.test.mjs
engine/tests/test_pipeline_e2e_fixture.mjs
```

Then run the repository’s normal affected preship command, shown in the logs as `test:affected`, on a fresh worktree. Repeat the full run from a second clean checkout to prove that package installation and engine-file resolution are part of setup rather than artifacts of the developer workspace.

### Acceptance

The Luna lane is accepted only when:

- Main’s original four failures are gone.
- W260’s original nine failures are gone.
- HyperFrames resolves to exactly `0.8.67`.
- Worker and pool tests compute reuse identity from at least one current engine implementation file.
- `build/tools/lib/media_pool_adapter.mjs` is available to the S12 fixture through normal fixture setup.
- `build/config/supervisor_side_lane.json` appears in exactly one gate-integrity tier.
- Failure-policy behavior remains fail-closed and passes its original assertions.
- DPLA rights and provenance remain explicit and restrictive.
- No gate tier is removed, broadened, or made advisory solely to clear a test.
- The clean-worktree affected suite reports zero failures.

### Out of scope

- Reverting W253A or restoring nested DPLA rights parsing.
- Making missing HyperFrames packages silently optional.
- Allowing reuse identity to proceed without an engine implementation file.
- Removing `supervisor_side_lane.json` from gate-integrity coverage.
- Blindly regenerating pool-shadow hashes before the source fixture is correct.
- Changing production gate semantics to accommodate a stale test or incomplete worktree setup.
