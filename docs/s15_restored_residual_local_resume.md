# S15 restored-residual local resume

This recovery is intentionally local and provider-free. Do not open a pull request, dispatch the hardening workflow, or use a hosted runner for it.

## Preconditions

- Checkout `codex/s15-s30-production-readiness`.
- Use the workstation containing the current untracked `production/jobs/<job-id>` runtime state.
- Confirm the paid verdict has already been hydrated into `assets/history/_review/selections.json` under the exact allocation/candidate/source-work/artifact identity.
- Keep provider transmission closed. The compiler must report `providerCalls: 0`, `networkRequests: 0`, and `transmissionOpened: false`.

## Compile the canonical exact continuation

```powershell
node build/tools/compile_s15_restored_residual_continuation.mjs --job-id <current-job-id>
```

The command writes only the canonical supervisor manifest:

```text
assets/history/_review/typed_review_gap_recovery.continuation.json
```

A custom manifest path is rejected. The compiler reuses the existing exact S15 review and `SOLVE_S15_ASSIGNMENT` work-order DAG; it does not create `RUN_STAGE_WORKFLOW` replay work.

Expected successful result:

```text
status: restored-residual-continuation-compiled
eligible: true
providerCalls: 0
networkRequests: 0
transmissionOpened: false
```

A result of `restored-residual-hydration-pending` means the ledger verdict is not yet present in canonical selections. A result of `restored-residual-external-review-pending` means the current immutable plan still contains genuinely missing external evidence; do not force a provider-free resume.

## Run focused offline checks

```powershell
node build/tools/test_s15_restored_residual_supervisor_handoff.mjs
node build/tools/test_s15_restored_residual_continuation.mjs
```

The full offline critical suite is available locally, without GitHub Actions:

```powershell
node build/tools/verify_project_hardening.mjs --critical
```

## Resume the existing supervisor once

```powershell
npm run autopilot -- --once
```

The supervisor must accept the canonical prepared continuation, drain evidence-bearing review work provider-free, run the existing deterministic global solver, and remain fail-closed on identity drift, active missing review units, or any attempted generic replay.
