# Workstation acceptance

These commands are bounded and fail closed. Replace `<repo>` with the canonical checkout and
`<release-sha>` with the exact integrated commit. Do not delete or reset runtime state.

## Dependencies and repository checks

```powershell
Set-Location <repo>
$env:PRODUCTION_AGENT = 'agent'
npm.cmd ci
npm.cmd audit
node build/tools/qualify_s15_s30_release_candidate.mjs
node build/tools/verify_project_hardening.mjs --critical
node build/tools/verify_project_hardening.mjs --all
node build/tools/verify_project_hardening.mjs --stress --rounds 5
npm.cmd run test:architecture
npm.cmd run test:gates
npm.cmd run test:blueprint
npm.cmd run lint:architecture
git status --porcelain
```

The qualification command requires a clean checkout. Run it in a detached clean worktree when the
live runtime has legitimate untracked evidence.

## Capability and credential checks

```powershell
node build/tools/refresh_omniroute_models.mjs
node build/tools/refresh_omniroute_free_inventory.mjs
omniroute.cmd health --output json
```

These commands may report catalog presence, health or cooldown. Catalog presence is not
qualification; authoritative media review requires a qualified exact model/contract with resolved
provider, model and project/key-bucket telemetry.

## EP002 backup and binding

```powershell
node build/tools/accept_s15_s30_workstation.mjs `
  --expected-release-sha <release-sha> `
  --episode EP002
```

Review the generated backup and binding report before any production execution. Confirm that the
job, candidate batch, selections, parent snapshot, ledger, stage journal, leases and artifact
hashes all bind to EP002. Do not accept a synthetic EP900 cursor.

## Current S15 resume

```powershell
node build/tools/autopilot_s15_resume.mjs --once
```

Confirm the output is the current exact continuation, `transmissionOpened=false`, and provider
and network calls are zero before opening any separately authorized review unit. Consume existing
admissible evidence first, then hydrate, plan, solve and verify provider-free.

## Bounded live acceptance

```powershell
node build/tools/accept_s15_s30_workstation.mjs `
  --expected-release-sha <release-sha> `
  --episode EP002 `
  --execute-production
```

The only accepted live completion status is `live-s15-s30-accepted`. It requires S15 COMPLETE,
zero unresolved/provisional rows, a current independent attestation bound to selections, a
completed canonical job, and current S28/S29/S30 evidence.

## Starting another episode/profile/channel

Use the normal supervisor entry point only:

```powershell
npm.cmd run autopilot -- --watch
```

Episode, profile, channel and project variation must be runtime/configuration input. Do not edit
universal source for ordinary variation. Verify the new run identity, capability qualification,
work-order cursor and source-cleanliness gate before enabling provider work.

## Source cleanliness and close

```powershell
git status --porcelain
node build/tools/final_acceptance.mjs
```

Do not claim S30 from a filename, a green fixture, or a synthetic report. Preserve all audit,
hash, rollback and runtime evidence on close.
