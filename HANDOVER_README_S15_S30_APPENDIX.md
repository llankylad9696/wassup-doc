## S15-S30 release qualification and workstation acceptance

The executable repository qualification for this release is:

```powershell
node build/tools/qualify_s15_s30_release_candidate.mjs
```

Its machine-readable stage map is `build/config/s15_s30_release_qualification.json`. It covers every
stage from S15 through S30 with provider-free production-shaped fixtures and reports
`liveProductionProof: false`; it must never be represented as proof that the workstation-only EP002
runtime has already reached S30.

The cross-platform final acceptance controller is `build/tools/accept_s15_s30_workstation.mjs`, with
the PowerShell wrapper `WORKSTATION_ACCEPTANCE_S15_S30.ps1`. Run repository qualification first:

```powershell
.\WORKSTATION_ACCEPTANCE_S15_S30.ps1 `
  -ExpectedReleaseSha <40-character-release-sha> `
  -RepositoryOnly
```

Then preserve and inspect the real EP002 runtime without starting production:

```powershell
.\WORKSTATION_ACCEPTANCE_S15_S30.ps1 `
  -ExpectedReleaseSha <40-character-release-sha> `
  -Episode EP002
```

The bounded real-data run is explicit:

```powershell
.\WORKSTATION_ACCEPTANCE_S15_S30.ps1 `
  -ExpectedReleaseSha <40-character-release-sha> `
  -Episode EP002 `
  -ExecuteProduction
```

The only live completion status is `live-s15-s30-accepted`. Repository simulation alone may return
`repository-qualified`; preflight may return `ready-for-live-production`.

For an already-paid exact S15 verdict, the provider-free hydration success statuses are `persisted`
and `already-applied`. The zero-egress fields are `providerCalls: 0`, `networkRequests: 0`, and
`transmissionOpened: false`. Hydration must not alter assignment state directly; the restored
provider-free planner/solver owns the residual reduction. Leaving S15 additionally requires COMPLETE selections, zero unresolved/provisional rows, and an independent attestation bound to the exact selections SHA-256.

See `S15_S30_RELEASE_QUALIFICATION.md` for the qualification contract and
`CODEX_HANDOVER_S15_S30.md` for the Codex integration/acceptance procedure.
