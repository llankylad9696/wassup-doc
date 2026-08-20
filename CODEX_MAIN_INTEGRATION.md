# Codex main-integration handoff — full project hardening

This is the exact integration procedure for PR #1 / branch
`openai/full-project-hardening-20260819`. It is written for Codex running on the real Windows
workstation after the cloud hardening branch has finished and the GitHub Actions run for the exact
branch head is green.

The exact release SHA is intentionally read from `origin/openai/full-project-hardening-20260819`
and checked against PR #1 at handover time rather than hardcoded inside this file: a commit cannot
truthfully embed its own final SHA, and a copied SHA would become stale on the next documentation
fix. PR #1's final verification section records the immutable exact head/run pair after CI closes.

Do **not** cherry-pick individual commits from this branch. The branch contains one coherent
hardening release: CI truthfulness, worker scheduling/failure semantics, runtime/dependency
compatibility, performance telemetry, regression coverage, provider-qualification tooling,
dynamic cross-channel creative policy, portability boundaries and documentation corrections must
land as one unit so the tests describe the code that is actually installed.

## 1. Incident this release closes

The cloud hardening work was started because a CI path could report a misleading green state: test
source had been patched during workflow execution and exhaustive discovery was not a strict failure
boundary. A check could therefore validate bytes that were never committed while committed tests
still failed. The new contract is deliberately hostile to that failure mode:

- hardening CI has `contents: read` only;
- no required regression step is `continue-on-error`;
- CI does not run source-rewriting helper patches;
- every regression lane proves `git status --porcelain=v1 --untracked-files=all` is clean after tests;
- required GitHub Actions are pinned to immutable 40-hex revisions, not mutable tags;
- the full offline verifier discovers `build/tools/test_*.mjs` entrypoints instead of maintaining a
  stale hand list;
- live/provider tests require explicit opt-in and cannot accidentally spend quota in offline CI;
- no arbitrary sleep/timer is used to make a workflow appear stable.

If any future fix needs a test to pass, change the committed test or production code in a normal
reviewed commit. Never patch committed test files at CI runtime.

## 2. Runtime behavior this release hardens

The worker scheduler now treats provider-bound concurrency separately from local CPU capacity, so a
small runner cannot silently serialize remote work to one lane. It validates DAG topology before
side effects, bounds malformed quota inputs toward zero/one rather than NaN/unlimited work, drains
already-started siblings before returning a failure, releases reservations before returning, and
never lets failed or deferred work publish a successful reducer result.

A provider cooldown is **not** permission to globally sleep. A blocked dependency chain is marked
with its `nextEligibleAt`, while unrelated ready work continues immediately. The regression suite
explicitly proves that a cooling-down provider branch cannot idle an independent ready task. Normal
provider-specific backoff may still exist inside a transport adapter where respecting the remote
service is mandatory; it must never become a process-wide arbitrary sleep or an excuse to stop
other executable work.

Candidate acquisition is also resumable. `fetch_history_media.mjs --candidates` writes
`assets/history/_review/candidate_checkpoint.json` as non-usable, partial evidence after each
completed item. A terminal failure still refuses to publish a usable `candidates.json`, but the next
run may reuse byte-identical completed item records from the checkpoint. Do not delete that
checkpoint just because the failed batch itself was correctly marked unusable.

The cross-channel creative plane is now data-driven. S07 resolves the active channel/domain/style
profile into a hash-bound creative contract and also consumes the versioned transition,
audio-event, narrative-intelligence and presenter-mode policies. That means pacing, transition
families/ceilings, foley density/ducking, hook/open-loop/payoff rules and presenter mode can vary by
project data rather than universal source edits. `faceless` is active by default; registered avatar
modes remain fail-closed until a real adapter and required IDs exist.

## 3. What is deliberately **not** being installed

Do not turn this merge into a speculative architecture rewrite. The following remain adoption-gated
because the current project doctrine requires measured canary evidence and/or hardware that is not
present:

- local FAISS/vector residency and local multimodal embedding/reranking stack;
- local CLAP and GPU face-zone stack;
- a local VLM replacement for semantic QA;
- a second orchestration framework, second database, or parallel QA authority;
- the later analytics/performance-learning adaptive creative director.

Post-render semantic QA itself is already live at S27. Any future local VLM must feed the existing
S27 `review_sheet.json` / `semantic_qa_pass.json` contract and preserve independent
producer-versus-reviewer separation. Do not create another semantic-QA gate.

The external BluesMinds/AgentRouter/OrcaRouter work in this release is also intentionally split at a
truthful boundary: the adapter and qualification harness exist, but an unbenchmarked gateway is not
a production reviewer. The readiness registry therefore leaves all three production routes
`UNQUALIFIED`. See `build/audit/REVIEW_GATEWAY_QUALIFICATION.md`.

## 4. Pre-merge checks — exact branch, preserved local state

Open PowerShell in the repository root and run:

```powershell
$ErrorActionPreference = 'Stop'
$env:PRODUCTION_AGENT = 'agent'

git status --short
```

The production workstation may contain intentionally local runtime/episode state. **Do not delete,
reset, clean, or commit runtime artifacts merely to make Git clean.** If `git status --porcelain`
shows tracked/untracked engineering changes that would interfere with the merge, inventory them and
preserve them outside the merge before proceeding. For tracked local source changes, save a named
patch or stash only those engineering paths; for runtime paths that are ignored, leave them in
place. Never use `git clean -fdx` and never commit `.env`, episode databases/state, leases, provider
runtime evidence or generated media just to satisfy this step.

After the engineering worktree is safe for a merge:

```powershell
git fetch --prune origin
git switch main
git pull --ff-only origin main
git fetch origin openai/full-project-hardening-20260819

$hardening = git rev-parse origin/openai/full-project-hardening-20260819
$main = git rev-parse HEAD
Write-Host "main=$main"
Write-Host "hardening=$hardening"

git merge-base --is-ancestor HEAD origin/openai/full-project-hardening-20260819
if ($LASTEXITCODE -ne 0) {
  throw 'main has diverged from the reviewed hardening branch. Reconcile on the PR branch and rerun CI; do not blind-merge.'
}
```

Before changing `main`, open PR #1 and confirm the GitHub Actions workflow named
`Full project hardening` is green for **the exact `$hardening` SHA**. If the head moved after the
last green run, wait only for the new run while doing other independent review work; do not merge a
SHA that has not passed its own checks.

## 5. Integrate the branch as one release

On a still-safe, up-to-date `main`:

```powershell
git merge --no-ff origin/openai/full-project-hardening-20260819 -m "Merge full project hardening"
```

Do not squash or manually reconstruct files unless a repository policy forces it. The existing
branch history records the defect-by-defect hardening lineage and is useful for future bisection.

Immediately verify the merge result before pushing:

```powershell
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
  throw 'Verification mutated repository source. Do not push main.'
}
```

`lint:architecture` intentionally includes workstation-local capability checks and therefore belongs
here, not in hosted CI. If it fails because a required local tool/skill is genuinely absent, fix the
machine installation; do not weaken the architecture validator.

### Optional dependency-bloat cleanup before protected re-pin

The repository audit found four direct packages documented as staged/unconsumed rather than current
capabilities: `d3`, `@remotion/transitions`, `@remotion/three`, and `@types/d3`. The cloud branch does
not hand-edit `package-lock.json` to remove them. On the workstation, before the protected baseline
is re-pinned, verify each package with both repository import search and `npm why`.

If and only if a package is still a direct unused dependency with no required transitive/runtime
consumer, remove it through normal npm tooling, for example:

```powershell
npm why d3
npm why @remotion/transitions
npm why @remotion/three
npm why @types/d3
# After confirming unused direct dependencies:
# npm uninstall d3 @remotion/transitions @remotion/three @types/d3
```

If anything is removed, commit the npm-generated `package.json` + `package-lock.json` change as a
single dependency-hygiene commit, then rerun `npm ci`, `npm audit`, `verify_project_hardening --all`,
`--critical`, and the five-round stress suite before re-pinning. If `npm why` or import search shows a
real consumer, keep the package and document that evidence instead. Never manually prune the
lockfile and never remove a renderer dependency merely to reduce package count.

## 6. Re-establish the protected gate baseline exactly once

This merge (and any verified dependency-hygiene commit made immediately above) changes engine/test/
package files that participate in protected change control. Do not hand-edit
`build/gate_manifest.json`.

First inspect durable delegation state:

```powershell
$env:PRODUCTION_AGENT = 'agent'
node build/tools/build_delegation.mjs --status
```

If an active build delegation already exists, use it. If it is inactive, the user message that
supplies this handoff must explicitly authorize this integration before Codex activates one. With
that explicit user authorization in the current Codex session, use only the canonical audited
route:

```powershell
$env:PRODUCTION_AGENT = 'agent'
node build/tools/build_delegation.mjs --activate --user-authorized --reason "User authorized the full cloud hardening integration into main and one changed-baseline gate re-pin"
```

Then, from the clean committed merge:

```powershell
$env:PRODUCTION_AGENT = 'agent'
npm run mode -- --reapprove-gates --reason "Integrate full project hardening: immutable CI, worker failure/defer correctness, runtime compatibility, telemetry, dynamic cross-channel creative policy, provider qualification tooling, portability, and stale deferred-scope cleanup"
npm run test:gates
```

The resulting gate record must say `pinnedBy=agent`, `authority=delegated-by-user`, and contain a
real delegation ID. It must never claim `user` attribution for an agent-run re-pin.

Once the merge and re-pin are verified, revoke the build-only delegation before ordinary production
continues:

```powershell
$env:PRODUCTION_AGENT = 'agent'
node build/tools/build_delegation.mjs --revoke --reason "Main hardening integration and changed-baseline gate re-pin completed"
node build/tools/build_delegation.mjs --status
```

Do not carry build delegation into final/normal production.

## 7. Push and verify main

```powershell
git push origin main
$mainAfterPush = git rev-parse HEAD
Write-Host "pushed-main=$mainAfterPush"
```

Confirm the repository reports the same `main` SHA. If branch protection requires PR-side merge,
do the equivalent merge through PR #1 with the exact reviewed head and then pull `main --ff-only`;
do not create a second hand-built merge with different bytes.

## 8. Optional live-only review-gateway qualification

This is maintenance/qualification, not a merge prerequisite and not a reason to replay EP002.
BluesMinds and AgentRouter have confirmed configured opening credits; OrcaRouter funding is still
unknown until live billing evidence says otherwise. All three remain production `UNQUALIFIED` at
handover.

Read `build/audit/REVIEW_GATEWAY_QUALIFICATION.md` before spending credits. The safe sequence is:

1. run the gateway with `--live --gateway <id>` only to inspect that key's current model catalog;
2. choose an explicit non-`auto` model from the returned catalog;
3. prepare at least 20 already-adjudicated current-project image cases in the documented benchmark
   manifest shape;
4. rerun the same gateway with the explicit `--model`, at least two representative `--image` probes,
   and `--benchmark-manifest`;
5. accept an active qualification state only when every required check passes and actual served
   model identity is stable.

Example after substituting real project-local paths and an exact discovered model ID:

```powershell
node build/tools/qualify_review_gateways.mjs --live --gateway bluesminds --model <exact-model-id> --image <image-one> --image <image-two> --benchmark-manifest <manifest.json>
```

Do not infer temporal/video qualification from this image benchmark. Do not mark a gateway funded
from credential presence. Do not wire a passed maintenance benchmark into S15/S27 by editing runtime
state; production wiring remains a separate protected, regression-tested change.

## 9. Resume the real pipeline without manufacturing work

After integration, do not infer the production stage from this document. Use the canonical runtime
state:

```powershell
$env:PRODUCTION_AGENT = 'codex'
npm run resume
node build/tools/refresh_episode_cursor.mjs
```

Read `build/episode_cursor.json` and every file in `contextFiles.requiredNow`. Do not hand-edit the
job, cursor, stage journal, lease, review evidence, candidate batch, or preflight stamp. Execute only
the first incomplete stage or the exact bounded recovery named by the resolver.

Normal unattended production starts/resumes through:

```powershell
npm.cmd run autopilot -- --watch
```

The watcher must remain resident across external cooldowns. A provider cooldown may defer only the
work that actually depends on that provider; independent ready work should continue. Never add an
arbitrary `Start-Sleep`, `sleep`, `timeout /t`, or polling delay merely to keep a process alive.

## 10. EP002 / S15 safety after the merge

Do not use the merge as an excuse for a broad production replay. Existing exact review verdicts,
materialized aliases, candidate identities, and sparse recovery evidence remain durable unless the
canonical resolver proves their inputs changed.

In particular:

- no unchanged S08/S12 replay;
- no broad S13/S14 widening just because the engine was upgraded;
- no unchanged S15 loop;
- no provisional S15 selection may be applied as final;
- assignment conflicts do not automatically consume vision quota;
- S17 may generate only residuals whose typed terminal contract explicitly permits generation;
- evidence-bearing/named factual/action-video gaps remain fail-closed or source-recovery work.

Use the current resolver/journal, not old prose or chat history, to determine the live residual set.

## 11. Rollback if integration fails

If the merge has not been pushed, abort or reset only the unpushed merge commit after preserving any
unrelated local work. If it has been pushed/shared, revert the merge; do not rewrite shared history:

```powershell
git log --oneline --merges -n 5
git revert -m 1 <merge-commit-sha>
npm ci
node build/tools/verify_project_hardening.mjs --all
npm run test:gates
git push origin main
```

A rollback that changes protected bytes also requires the same canonical gate-integrity procedure.
Never repair a failed integration by weakening a gate, deleting runtime evidence, or hand-editing a
state file.

## 12. Definition of done

The integration is complete only when all of the following are true:

1. PR #1 exact head passed all hosted hardening lanes.
2. `main` contains the branch as one coherent merge.
3. `npm ci`, `npm audit`, full offline, five-round stress, critical, architecture, gate, blueprint,
   and workstation architecture checks pass on the real machine.
4. Verification leaves tracked source clean and preserves local runtime state.
5. Any optional dependency cleanup was performed only through npm after proving the direct package
   unused, committed, and re-tested.
6. Protected baseline is re-pinned once through the canonical audited authority path.
7. Build delegation is revoked before ordinary production.
8. `main` is pushed and remote SHA matches local.
9. The canonical resolver can resume the current episode without a manual state edit or an
   unjustified broad replay.

Provider qualification is a separate optional live capability proof and does not alter this merge
completion definition. Full engine `PRODUCTION_PROVEN` status is also later than integration: the
readiness registry requires three complete real episodes across two distinct contexts with zero
manual state edits, normal source edits, unbounded retries or false completion before that label is
valid.

Anything less is a partial install, not the requested full upgrade.
