# Final Codex handover: S15-S30 release qualification and live acceptance

This is the authoritative final S15-S30 operational handover. It supplements `HANDOVER_README.md` and supersedes any conflicting hydration-output wording in that older document.
It defines exactly what is repository-proven, what must be confirmed on the production workstation,
and the command that produces the final machine-readable acceptance report.

## Release identity

Work only from the exact commit supplied by the handoff. Record it before any action:

```powershell
$release = git rev-parse HEAD
```

Do not cherry-pick individual S15, workflow-cursor, media-generation, semantic-QA or test commits.
Those boundaries were designed and qualified together.

## Repository-side proof

The release contains an executable, provider-free qualification manifest:

```text
build/config/s15_s30_release_qualification.json
```

Run it directly with:

```powershell
node build/tools/qualify_s15_s30_release_candidate.mjs
```

The qualification runs in explicit `repository-simulated` mode; it is not live production proof.

The qualification:

- covers every stage S15 through S30 exactly once;
- verifies the contiguous execution map and stage ownership/evidence contracts;
- executes the deduplicated production-shaped fixture tests declared for each stage;
- removes provider credential variables, leaves transmission authority empty, and loads a socket/HTTP/fetch network guard into every fixture child;
- applies a finite timeout to every child;
- fails if any fixture mutates repository source;
- reports `liveProductionProof: false` so repository simulation cannot be mistaken for real EP002 completion.

The dedicated S24 regression additionally proves that chapter slices are reusable only when source
bytes, chapter bounds, output bytes and measured duration all still match, and that the complete
manifest is published atomically.

## One-command workstation acceptance

Use the committed Node acceptance controller. The PowerShell file is a thin argument wrapper around the same tested controller. It qualifies the exact release in a detached clean Git
worktree, leaving the live runtime untouched, then backs up the runtime before any production action.

Repository qualification only:

```powershell
node build/tools/accept_s15_s30_workstation.mjs `
  --expected-release-sha <40-character-release-sha> `
  --repository-only
```

Prepare and inspect the live EP002 binding and backup without executing production:

```powershell
node build/tools/accept_s15_s30_workstation.mjs `
  --expected-release-sha <40-character-release-sha> `
  --episode EP002
```

Execute the bounded live acceptance after reviewing the backup and required authorities:

```powershell
node build/tools/accept_s15_s30_workstation.mjs `
  --expected-release-sha <40-character-release-sha> `
  --episode EP002 `
  --execute-production
```

The acceptance controller writes:

```text
build/runtime/acceptance/s15_s30_workstation_acceptance_EP002_<timestamp>.json
```

The only final success status is:

```text
live-s15-s30-accepted
```

## Optional already-paid S15 verdict hydration

Do not guess paths. Supply hydration arguments only when the immutable paid-run sidecar, execution
seal, plan, route summary, exact unit, restored parent snapshot and receipt path have been identified
from durable EP002 evidence.

```powershell
node build/tools/accept_s15_s30_workstation.mjs `
  --expected-release-sha <40-character-release-sha> `
  --episode EP002 `
  --sidecar <exact-sidecar> `
  --execution-seal <exact-execution-seal> `
  --plan <exact-plan> `
  --route-summary <exact-route-summary> `
  --unit <allocationId::candidateId> `
  --parent-snapshot <exact-parent-snapshot> `
  --receipt <new-receipt-path>
```

Successful hydration is exactly one of:

```text
persisted
already-applied
```

and must report:

```text
providerCalls: 0
networkRequests: 0
transmissionOpened: false
```

The acceptance controller will not accept the older inaccurate wording `status=hydrated` or `networkCalls=0`.

## Live acceptance behavior

The live run is intentionally bounded:

- `npm run resume` must bind to EP002;
- autopilot runs one pass at a time;
- the pass count has a finite ceiling;
- a repeated unchanged blocker fingerprint stops after two occurrences;
- authority, provider, repair and transmission boundaries stop rather than being bypassed;
- protected source mutation fails the acceptance;
- leaving S15 requires `assignmentState.status=COMPLETE`, zero unresolved/provisional rows, and a current independent attestation whose `selectionFileSha256` binds the exact selections bytes;
- final completion requires the canonical job state to be `completed`;
- every S28, S29 and S30 evidence path declared by `production/EXECUTION_MAP.json` must exist;
- final files and directories are hash-projected into the acceptance report.

The acceptance controller does not activate build delegation, re-pin gates, reset runtime, grant transmission, qualify
a provider or mint credentials. Those remain separate explicit authorities.

## Permanent S15 anti-loop rules

The following remain dead:

- broad ledger reconciliation against the restored parent;
- broad provider/source sweeps without a typed source deficiency;
- resurrection of exhausted exact continuations;
- reconstruction from current executable/prompt identity alone;
- direct selection during evidence hydration;
- reviewing the entire residual frontier at once;
- generic S15 workflow-cursor replay.

The only allowed operating sequence is:

```text
admissible exact evidence
-> atomic canonical hydration
-> provider-free restored planner/solver
-> residual measurement
-> next minimum critical unit only if still necessary
```

## Handover acceptance decision

Codex may merge the release after repository qualification and exact-head review. It must not report
EP002 complete until the workstation report says `live-s15-s30-accepted`.

Repository qualification demonstrates that S15-S30 code paths, restart contracts, dummy fixtures and
final-delivery verification are ready for controlled live acceptance. The workstation report is the
truth source for the actual EP002 media, credentials, provider outcomes and final MP4.

For broader platform proof, continue to the threshold in `HANDOVER_README.md`: multiple real episodes
across more than one channel/context configuration, with no hidden manual state edits or accepted
progress regression.
