# S15 restored-residual local resume

This recovery is intentionally local and provider-free. Do not open a pull request, dispatch the hardening workflow, or use a hosted runner for it.

## Preconditions

- Historical branch reference: codex/s15-s30-production-readiness was the checkout
  named by this recovery procedure. This reference is not a current checkout
  instruction and does not establish a current recovery branch or authorize recovery.
- Use the workstation containing the current untracked `production/jobs/<job-id>` runtime state.
- Confirm the paid verdict has already been hydrated into `assets/history/_review/selections.json` under the exact allocation/candidate/source-work/artifact identity.
- Keep provider transmission closed. Every successful preflight and compile result must report `providerCalls: 0`, `networkRequests: 0`, and `transmissionOpened: false`.
- The gate manifest must contain a committed production-recovery authority newer than the recorded S15 failure.

## Inspect the recovery without writing

```powershell
node build/tools/autopilot_s15_resume.mjs --dry-run
```

For the exact EP002 restored-residual boundary, the expected result is a provider-free plan with:

```text
status: planned
stage: S15
providerCalls: 0
networkRequests: 0
transmissionOpened: false
```

The dry-run does not compile a continuation, create work orders, or enter the mutating supervisor.

## Resume once

```powershell
node build/tools/autopilot_s15_resume.mjs --once
```

This is the supported operational restart path. Before calling the existing `AutopilotSupervisor`, it:

1. verifies the exact failed EP002/S15 boundary and current batch;
2. verifies the newer committed production-recovery authority;
3. reuses an already valid canonical exact continuation;
4. otherwise compiles one canonical zero-egress continuation; and
5. refuses stale, malformed, foreign, or non-provider-free canonical state rather than minting a replacement token.

The only canonical supervisor manifest is:

```text
assets/history/_review/typed_review_gap_recovery.continuation.json
```

A custom manifest path is rejected. A valid restart reuses the existing exact S15 review and `SOLVE_S15_ASSIGNMENT` work-order DAG and does not create generic `RUN_STAGE_WORKFLOW` replay work.

A result of `restored-residual-hydration-pending` means the ledger verdict is not yet present in canonical selections. A result of `restored-residual-external-review-pending` is parked without provider transmission because the immutable plan still contains genuinely missing external evidence. A result of `restored-residual-canonical-manifest-conflict` is fail-closed and requires inspection of the existing manifest, exact summary, and work-order store; do not delete or overwrite those receipts merely to retry.

## Watch mode

```powershell
node build/tools/autopilot_s15_resume.mjs --watch
```

Watch mode repeats the same preflight before each supervisor pass. It does not weaken the exact-boundary, authority, or zero-egress checks.

## Focused offline checks

```powershell
node build/tools/test_s15_restored_residual_supervisor_handoff.mjs
node build/tools/test_s15_restored_residual_autopilot_preflight.mjs
node build/tools/test_s15_restored_residual_continuation.mjs
```

The full offline critical suite is available locally without GitHub Actions:

```powershell
node build/tools/verify_project_hardening.mjs --critical
```

## Engineering-only compiler

The lower-level command remains available for controlled fixture work and first-time engineering inspection:

```powershell
node build/tools/compile_s15_restored_residual_continuation.mjs --job-id <current-job-id>
```

It is not the routine restart command because calling the raw compiler bypasses the supervisor preflight that validates and reuses an existing canonical DAG. Use `autopilot_s15_resume.mjs` for production recovery and repeated invocations.
