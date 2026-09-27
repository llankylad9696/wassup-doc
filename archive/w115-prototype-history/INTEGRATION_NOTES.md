# Integration notes

## Release identity

- branch: `codex/overnight-p1-repairs`;
- source repair baseline: `1000d335056ca92b9726b47f2339b92b698f271f`;
- current documentation head before this evidence update: `162ab7bab1db080845646fbdbb533ad72616b72e` (verify the final head after commit/push);
- documentation commits are the subsequent history on this branch; verify the live head with
  `git rev-parse HEAD` and the remote comparison below;
- parent: `49deac921ce5a9394c67dc240834baf743166eb7`;
- causal range: `49deac9..31277b9`;
- remote: `origin/codex/overnight-p1-repairs` at the same SHA.

The accepted source delta changes only `build/tools/lib/autopilot_supervisor.mjs` and
`build/tools/test_s15_source_solver_residual_handoff.mjs`. Runtime evidence remains local and
must not be staged as source.

## Validation and gate

Focused, protected critical/all/stress and clean-checkout S15-S30 qualification all pass for the
exact commit. The protected gate was re-pinned under delegated build ID
`build-50a7ba9c-f08d-48d3-beef-09d0b0bc6769`. The delegation was closed after the repair.

## Integration procedure

```powershell
git fetch --prune origin
git switch codex/overnight-p1-repairs
git pull --ff-only origin codex/overnight-p1-repairs
git rev-parse HEAD
```

Do not reset, clean, or overwrite the EP002 runtime. Inspect `production/jobs/`, the review ledger,
stage journal, cursor, leases and current hashes before resuming. A synthetic EP900 cursor is not
EP002 proof.

## Runtime precautions

Keep media transmission closed until the zero-egress proof and a current qualified image route
agree on the exact sealed unit. Do not reopen the circuit-open Gemini image lane. Preserve all
completed source/review work and stale continuations as immutable history.

## Rollback

The source rollback anchor is `49deac921ce5a9394c67dc240834baf743166eb7`. Use normal reviewable Git
revert procedures only after preserving runtime evidence; never use a hard reset against the
workstation job or media state.

## Post-integration acceptance

Run the repository-only commands in `WORKSTATION_ACCEPTANCE.md`, then validate the real EP002
binding and backup before enabling the separately authorized production acceptance. Live success
requires current S15 COMPLETE, attestation, S28/S29/S30 evidence and a completed canonical job.

The current live boundary is an exact, sealed S15 capability blocker for
`item10_wonder_bread_shot016_stock / wikimedia:41911578`. See the capability decision packet and
terminal resolution under `build/runtime/maintenance/`; do not retry the circuit-open Gemini
lane or the failed BluesMinds qualification without materially new route/provenance evidence.
