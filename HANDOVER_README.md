# Wassup Doc S01-S30 production handover

This is the authoritative handover for branch `codex/overnight-p1-repairs`.
It replaces older branch- or PR-specific integration notes.

The release must be integrated as one coherent change. Do not cherry-pick individual fixes: the
S15 recovery contracts, durable work-order cursor, provider routing, downstream restart behavior,
regressions and CI assertions are designed and tested together.

## 1. What is proven and what is not

Repository-side production readiness is proven only when the GitHub Actions workflow named
`Full project hardening` is green for the exact branch head being merged. The workflow runs:

- the complete offline regression suite on Windows and Node 22;
- five rounds of concurrency, recovery and restart stress on Windows and Node 22;
- the critical compatibility suite on Windows and Node 24;
- dependency security audit and source-cleanliness checks.

This repository does not contain the authoritative live EP002 runtime. In particular, the checked-in
`build/episode_cursor.json` is a synthetic EP900 fixture and must never be treated as EP002 truth.
The production workstation's job store, runtime state, media, review evidence and stage journal are
the only valid source for the current EP002 boundary.

Therefore the release has two separate completion claims:

1. **Repository integration-ready:** exact branch head passes the hosted matrix and the local
   workstation checks described below.
2. **Live production-proven:** the preserved EP002 runtime resumes through canonical S15, reaches
   verified S30 on the exact current protected engine with Grocery Verdict channel identity and no
   manual hidden-state surgery.

Do not claim the second merely because the first is green.

Current live EP002 remains at S15 with `164 resolved / 30 unresolved / 164 provisional / 0 final`.
The exact smallest critical unit is `item10_wonder_bread_shot016_stock / wikimedia:41911578`.
Its capability decision and the one bounded alternate qualification are recorded in the current
maintenance packet and terminal resolution; the unresolved image-review requirement is external,
not a permission to widen or replay the S15 frontier.

## 2. Major repairs in this release

### S15 monotonic restoration and exact residual execution

- The durable parent assignment is preserved instead of being replaced by a small continuation.
- Restored residual planning derives only the exact missing evidence units.
- Review admissibility identity is separated from executable/projection identity, so harmless code
  movement does not make semantically equivalent evidence stale.
- A validated residual verdict can be hydrated atomically into canonical evidence without invoking
  the broad reviewer flush that previously regressed assignment state.
- Hydration preserves existing assignments, exclusions, unrelated verdicts, source-work lineage,
  artifact identity and the parent snapshot; it writes a hash-bound receipt and never selects a
  candidate directly.
- The stable restored-residual compiler refuses duplicate tokens, concurrent compiles and an
  overwrite of an existing canonical continuation.
- The supervisor can resume a provider-free exact continuation before considering another external
  review call.

### Durable workflow restart cursor

- Completed workflow units carry hash-bound input, output and step-contract checkpoints.
- `EP###` tokens in stored work orders are normalized before comparison with the active episode.
- Drift invalidates the exact changed unit, later units in the same stage and transitive downstream
  stages declared in `production/EXECUTION_MAP.json`.
- Independent branches remain reusable. For example, S19 drift replays S19 and S21 onward without
  discarding a still-valid S20 branch.
- Legacy completed orders without checkpoints are replayed once rather than silently trusted.
- Freshly completed units are sealed after the supervisor pass, making crash/restart behavior
  deterministic.

### Downstream reliability and efficiency

- S17 residual registration is idempotent and reuses already registered outputs.
- S19 music generation keeps per-cue checkpoints and does not create a provider client when no
  generation request remains.
- S20 SFX generation keeps per-cue hash-bound checkpoints; empty or fully checkpointed plans exit
  before AI33 is instantiated.
- S24 slicing uses content/hash-bound chapter resume evidence.
- S27 semantic frame extraction reuses exact cached frames, is bound to current `scriptBeatId` and
  canonical item structure, and uses adaptive review concurrency rather than a fixed 48-lane burst.
- Candidate/media object caching uses compact Windows-safe runtime paths.
- Hosted tests fail on any source mutation and identify the exact mutating test.

## 3. S15 strategies that remain permanently dead

Do not rediscover or replay any of the following:

- broad normal ledger reconciliation against the restored parent assignment;
- broad S12-S14 replay merely because engine code changed;
- generic provider sweeps without a typed residual proving source deficiency;
- resurrection of exhausted exact recovery continuations;
- reconstruction from current prompt/executable identity alone;
- application of provisional or incomplete selections;
- attempts to rehabilitate the old stale pre-stable-contract verdict;
- review of every residual unit at once.

The operating sequence is always:

```text
admissible evidence -> canonical atomic hydration -> provider-free planner/solver -> residual measure
```

Only if the graph proves another exact review unit is necessary may a new bounded review be opened.

## 4. Anti-loop rule

Fingerprint a strategy by stage, residual, failure class, provider/model/contract, state boundary and
strategy. If the same fingerprint occurs twice without lower residual, new admissible evidence, a
new feasible edge, stage transition, durable repair or newly qualified capability, mark the strategy
**dead**.

A third cosmetic variation of the same approach is forbidden. Return to architecture and change the
state owner, representation, capability, provider-free route or implementation boundary.

## 5. Pre-merge verification

Run from PowerShell on the real Windows workstation:

```powershell
$ErrorActionPreference = 'Stop'
$env:PRODUCTION_AGENT = 'agent'

git fetch --prune origin
git switch codex/s15-s30-production-readiness
git pull --ff-only origin codex/s15-s30-production-readiness

if (git status --porcelain) {
  git status --short
  throw 'Worktree must be clean before verification.'
}

$release = git rev-parse HEAD
Write-Host "release=$release"

npm ci
npm audit
node build/tools/verify_project_hardening.mjs --all
node build/tools/verify_project_hardening.mjs --stress --rounds 5
node build/tools/verify_project_hardening.mjs --critical
npm run test:architecture
npm run test:gates
npm run test:blueprint
npm run lint:architecture

if (git status --porcelain) {
  git status --short
  throw 'Verification mutated repository source.'
}
```

`lint:architecture` deliberately includes workstation-local capability checks. A missing executable,
skill or writable/lockable runtime directory is a machine defect, not permission to weaken the
validator.

Before merging, verify that the latest `Full project hardening` run is green for the exact `$release`
SHA. A green run for an older head is not transferable.

## 6. Merge into main

Prefer the pull request from `codex/s15-s30-production-readiness` to `main`. Preserve the branch as a
coherent merge unless repository policy requires another merge method.

If performing the merge locally:

```powershell
git fetch --prune origin
git switch main
git pull --ff-only origin main

git merge-base --is-ancestor HEAD origin/codex/s15-s30-production-readiness
if ($LASTEXITCODE -ne 0) {
  throw 'main diverged; reconcile on the release branch and rerun the matrix.'
}

git merge --no-ff origin/codex/s15-s30-production-readiness -m "Merge S01-S30 production readiness hardening"
```

Do not resolve a conflict by discarding protected runtime/recovery code or manually reconstructing a
file from selected commits. Resolve on the release branch, rerun the exact matrix, then merge.

## 7. Re-pin the protected baseline once

This release changes protected engine and test files. Do not hand-edit `build/gate_manifest.json`.
Use the audited build-delegation route after explicit user authorization:

```powershell
$env:PRODUCTION_AGENT = 'agent'
node build/tools/build_delegation.mjs --status
```

If no valid build delegation is active:

```powershell
node build/tools/build_delegation.mjs --activate --user-authorized --reason "User authorized integration of the S01-S30 production-readiness release and one changed-baseline gate re-pin"
```

After the committed merge and local verification:

```powershell
npm run mode -- --reapprove-gates --reason "Integrate S01-S30 hardening: monotonic S15 restoration, atomic residual hydration, durable workflow restart cursor, resumable downstream producers, adaptive semantic QA and source-clean CI"
npm run test:gates
```

The new record must identify delegated agent authority and a real delegation ID. It must not claim
that an agent-run re-pin was performed directly by the user.

Then revoke build-only authority before production:

```powershell
node build/tools/build_delegation.mjs --revoke --reason "S01-S30 integration and protected baseline re-pin completed"
node build/tools/build_delegation.mjs --status
```

## 8. Preserve the EP002 runtime before switching code

The live runtime is not in the branch. Before replacing workstation code, preserve the exact local
state outside the repository or in a filesystem snapshot. At minimum preserve:

- `production/jobs/` and reservations;
- `build/runtime/` and maintenance/recovery evidence;
- `build/stage_journal.json` and the live cursor/intake bindings;
- `assets/history/_review/` and the media knowledge ledger data directory;
- current EP002 candidates, shortlist, strips, selections and attestations;
- `videos/EP002/`, generated media and reviewed audio manifests;
- local credentials/configuration that are intentionally untracked.

Do not run `reset`, delete checkpoints, replace the job manifest, hand-edit the cursor, or copy the
checked-in synthetic EP900 cursor over the workstation state.

## 9. Canonical EP002 resume

After code integration, dependency install, protected re-pin and restoration of the preserved local
runtime:

```powershell
$env:PRODUCTION_AGENT = 'codex'
npm run resume
```

Read the newly generated `build/episode_cursor.json`, especially:

- `episode`;
- `stage`;
- `recovery.firstRequired`;
- `contextFiles.requiredNow`;
- gate and host-capability state.

The file must identify EP002 before any EP002 production action. If it identifies a fixture or a
foreign episode, stop and repair the binding through the canonical intake/resume path; never edit the
cursor by hand.

Normal production then runs through the persistent supervisor:

```powershell
npm.cmd run autopilot -- --watch
```

The autopilot preflight now performs both restored-residual S15 reconciliation and durable workflow
checkpoint reconciliation. A completed valid unit is reused; stale units and only their dependents
are replayed.

## 10. Consume an already-paid S15 verdict before another provider call

First let autopilot discover and resume any canonical exact continuation. Do not mint a new token if
the canonical continuation already exists.

If the preserved successful verdict has not yet been hydrated, use the dedicated tool only with the
exact immutable paths and hashes recorded by its execution seal. Do not guess filenames or unit
identity.

```powershell
$selectionFile = 'assets/history/_review/selections.json'
$expectedSelectionsSha256 = (Get-FileHash $selectionFile -Algorithm SHA256).Hash.ToLowerInvariant()

node build/tools/hydrate_s15_restored_residual_verdict.mjs `
  --sidecar <exact-result-sidecar-from-the-paid-run> `
  --execution-seal <exact-execution-seal-from-the-paid-run> `
  --plan <exact-plan-path-recorded-by-the-seal> `
  --route-summary <exact-route-summary-path-recorded-by-the-seal> `
  --unit <exact-allocationId::candidateId> `
  --parent-snapshot <current-restored-parent-snapshot> `
  --receipt <new-repository-local-receipt-path> `
  --expected-selections-sha256 $expectedSelectionsSha256
```

The tool must report `status=persisted` or `status=already-applied`, with `networkRequests=0`, `providerCalls=0`, and `transmissionOpened=false`. It fails closed if the parent snapshot, selections preimage, route,
contracts, unit, artifact or ledger evidence changed.

Immediately run the provider-free restored planner/solver through autopilot and measure the residual.
The next required proof is a lower unresolved count. If the hydrated edge does not lower the count,
do not automatically pay for another review; inspect the graph and choose the next critical edge.

## 11. S15 completion contract

S15 passes only when all of the following are true:

1. assignment state is complete and has no provisional/unresolved allocation;
2. every selected edge is admissible under the stable semantic contract;
3. verifier exclusions and reuse/spacing constraints are respected;
4. `assets/history/_review/review_attestation.json` is current, complete and independently authored;
5. the canonical `history:review` verifier passes;
6. S16 accepts the exact selections/attestation batch.

Never bypass S16's refusal of incomplete or stale S15 evidence.

## 12. S16-S30 operating procedure

For every boundary:

```text
run canonical stage -> run canonical verifier -> persist pass -> advance immediately
```

On failure:

```text
capture exact blocker -> architecture decision -> bounded typed work order -> focused test ->
protected validation only if protected bytes changed -> integrate -> resume from durable evidence
```

The current downstream implementation includes:

- S16 attested selection application with reusable source/object identity;
- S17 conditional residual generation and independent review;
- S18 deterministic media census;
- S19 authored, validated, generated/owned/silent, independently reviewed and applied music;
- S20 authored/validated, generated-or-empty and independently reviewed SFX;
- S21 bounded authored storyboard/review cycle;
- S22 deterministic compile/render-input bridge;
- S23 composition generation through the canonical npm route;
- S24 resumable chapter slicing;
- S25 guarded assembly/render/audit/concat/metadata path;
- S26 deterministic run-summary route;
- S27 cached, lineage-bound adaptive semantic frame QA;
- S28 final media/audio/semantic/visual/metadata verification;
- S29 atomic delivery completion;
- S30 non-destructive project close.

Do not invoke raw internal scripts in place of mapped npm/stage-runner routes.

## 13. Provider and authority rules

The routing preference remains:

```text
local deterministic -> qualified free -> cheap/prepaid -> paid only when justified
```

Provider rotation solves capacity, not bad schemas, stale provenance, state loss or inadmissible
evidence. Image and temporal qualifications remain separate.

Keep these authorities separate:

1. engineering/build authority;
2. production recovery authority;
3. media/source transmission authority;
4. provider qualification authority.

Before any bounded media call, require a sealed exact unit, zero-egress proof and scoped transmission
authority; revoke it after the unit.

## 14. Completion and rollback

Repository integration is complete when:

- the exact merge head passes hosted Node 22 full, five-round stress and Node 24 critical jobs;
- `npm audit` reports no vulnerabilities;
- local full/stress/critical, architecture, gates, blueprint and workstation capability checks pass;
- verification leaves the worktree clean;
- the protected baseline is re-pinned once through audited delegated authority;
- build delegation is revoked;
- main is pushed and the remote SHA matches;
- the live resolver resumes EP002 without manual state edits or broad replay.

Live production completion additionally requires S15 PASS through verified S30 with final delivery and
project-close evidence.

If an unpushed merge fails, abort/reset only the unpushed merge after preserving unrelated work. If a
shared merge fails, revert it; do not rewrite shared history:

```powershell
git log --oneline --merges -n 5
git revert -m 1 <merge-commit-sha>
npm ci
node build/tools/verify_project_hardening.mjs --all
npm run test:gates
git push origin main
```

Never roll back by deleting runtime evidence, weakening a gate or hand-editing state.

## 15. Final real-production threshold — 2026-09-03 user override

Grocery Verdict / EP002 is the **only** real production lane required for Build-1 final acceptance.
The qualifying EP002 proof must be prospective, complete through S30, bound to Grocery Verdict, and
match the exact current protected engine fingerprint/manifest commit with no hidden manual state
edits, false completion, unbounded retry, normal-source code edits or accepted-progress regression.

The former three-real-episode/two-real-context threshold and new-real-channel/ProfilePack canary
requirement are superseded. Generic portability is still required, but it is demonstrated through
EP901-EP905 synthetic/fixture campaigns plus generic cross-context/ProfilePack mechanism regressions;
qualification evidence must never be relabeled as real production proof.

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
