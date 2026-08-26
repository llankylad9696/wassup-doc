# S15-S30 repository release qualification

This document is the executable repository-side qualification record for the S15-S30 release candidate.

It accompanies `CODEX_HANDOVER_S15_S30.md`. The executable manifest covers S15 through S30 exactly once. It does not claim that the workstation-only EP002 runtime has
already reached S30. The final real-data acceptance remains a separate, mandatory step because the
live job store, media, credentials, review ledger and protected runtime evidence are intentionally not
committed to Git.

## Qualification command

Run from a clean checkout of the exact release commit, or let the workstation acceptance script create a detached clean worktree automatically:

```powershell
$env:PRODUCTION_AGENT = 'agent'
node build/tools/qualify_s15_s30_release_candidate.mjs
```

The test reads `build/config/s15_s30_release_qualification.json`, verifies that every execution-map
stage from S15 through S30 has:

- a contiguous stage identity;
- a declared owner or recovery-authoritative checkpoint;
- canonical evidence;
- valid package-script references;
- one or more executable fixture tests.

It then executes the deduplicated fixture set with provider credentials removed, transmission
authority blank, a finite timeout and source-cleanliness checks before and after.

A pass is reported as:

```text
S15_S30_RELEASE_QUALIFICATION={... "passed":true ...}
```

The mode is deliberately `repository-simulated` and `liveProductionProof` remains `false`.

## Stage coverage

| Stage | Repository qualification |
|---|---|
| S15 | Restored-parent monotonicity, exact atomic verdict hydration, provider-free continuation, assignment reduction and autopilot handoff |
| S16 | Guarded attested-media application and hash-bound artifact handling |
| S17 | Idempotent generated-residual registration and restart-safe work ownership |
| S18 | Deterministic media census and recovery-authoritative checkpoint behavior |
| S19 | Music-plan validation, per-cue generation checkpoints and zero-provider reuse |
| S20 | Empty-plan and per-cue SFX generation/reuse contracts |
| S21 | Bounded editorial/storyboard authoring and independent review contracts |
| S22 | Deterministic aggregate bridge and validated render-input projection |
| S23 | Guarded episode-bound composition and canonical render-output contract |
| S24 | Source-, bounds-, output-hash- and duration-bound chapter slicing with atomic complete-manifest publication |
| S25 | Guarded render/assembly/media-toolchain output and reusable provenance |
| S26 | Deterministic run-summary transition into final verification |
| S27 | Exact semantic-frame cache reuse, lineage binding and bounded temporal review |
| S28 | Fail-closed final media/audio/semantic/visual/metadata verification |
| S29 | Atomic delivery completion bound to verified final evidence |
| S30 | Non-destructive close that cannot substitute for missing S28/S29 proof |

The manifest is the machine-readable source of truth for the exact test files behind this table.

## Required full matrix

The stage qualification is one layer of the release gate. The complete repository gate remains:

```powershell
npm ci
npm audit
node build/tools/qualify_s15_s30_release_candidate.mjs
node build/tools/verify_project_hardening.mjs --all
node build/tools/verify_project_hardening.mjs --critical
node build/tools/verify_project_hardening.mjs --stress --rounds 5
npm run test:architecture
npm run test:gates
npm run test:blueprint
npm run lint:architecture
```

Every command must run against the exact commit being handed to Codex, and `git status --porcelain`
must remain empty afterward.

## What this proves

A green qualification proves that the committed release:

- has executable repository coverage for every S15-S30 boundary;
- preserves the exact S15 recovery route rather than using broad reconciliation;
- treats S16-S30 durable work orders as the restart cursor;
- invalidates changed work and its dependents without discarding independent valid branches;
- contains bounded resumability for the known downstream expensive producers;
- keeps fixture qualification provider-free and network-free with a socket/HTTP/fetch guard loaded into every child process;
- fails the release if a fixture mutates repository source.

## What it cannot prove without the workstation

It cannot prove that the untracked EP002 runtime currently contains the expected sidecar, execution
seal, candidate bytes, selection preimage, ledger row, media files or credentials. It also cannot
claim that the final real EP002 MP4 passed S28-S30.

That final proof is performed by `build/tools/accept_s15_s30_workstation.mjs`; `WORKSTATION_ACCEPTANCE_S15_S30.ps1` is only a convenience wrapper.

## Final workstation acceptance

Repository-only verification:

```powershell
node build/tools/accept_s15_s30_workstation.mjs `
  --expected-release-sha <exact-release-sha> `
  --repository-only
```

Validate the real EP002 binding and create a runtime backup without starting production:

```powershell
node build/tools/accept_s15_s30_workstation.mjs `
  --expected-release-sha <exact-release-sha> `
  --episode EP002
```

After reviewing the backup and any exact S15 hydration inputs, run production:

```powershell
node build/tools/accept_s15_s30_workstation.mjs `
  --expected-release-sha <exact-release-sha> `
  --episode EP002 `
  --execute-production
```

The acceptance controller runs repository qualification in a detached clean worktree, leaving the live EP002 runtime untouched. It never grants engineering, transmission or provider-qualification authority. It stops at an
authority boundary and records the exact blocker instead of bypassing it.

## S15 hydration output contract

The provider-free hydration command returns one of these successful statuses:

```text
persisted
already-applied
```

It must also report:

```text
providerCalls: 0
networkRequests: 0
transmissionOpened: false
```

The older wording `status=hydrated` / `networkCalls=0` is not the CLI contract and must not be used as
an acceptance assertion.

## Release decision

The branch is ready to hand to Codex for controlled workstation acceptance only when:

1. the exact release SHA is green in the hosted Node 22 full, five-round stress and Node 24 critical lanes;
2. this S15-S30 qualification passes;
3. the repository remains clean;
4. `HANDOVER_README.md` and the workstation acceptance script are present at that SHA.

Live production is accepted only after the workstation report records:

- EP002 selected as the active episode;
- S15 complete with zero unresolved/provisional allocations and a current independent attestation;
- canonical progression through S16-S30;
- S15 selections COMPLETE with zero unresolved/provisional rows and a current hash-bound independent attestation;
- final job state completed;
- no source mutation or hidden state surgery;
- exact final evidence paths and hashes.
