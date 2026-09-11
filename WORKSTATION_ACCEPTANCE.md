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

## Build-1 authority check

For the active Build-1 build, Agent.Space Astra (`gpt-6-astra`) is the architecture and
important-decision authority. Confirm the Codex/worker configuration resolves the Agent.Space route
(`https://api.agent.space/v1`) and that `AGENT_SPACE_API_KEY` is present without printing or writing
the secret. When a route decision is required, discover `https://api.agent.space/v1/models` first;
retain the returned model/response identity and route telemetry with the bounded Astra work order.
The key authenticates model calls; it does not itself create subagents. Luna/Luna-xhigh execution
lanes are created by the Codex collaboration layer and must use isolated worktrees plus a current
state-bound Astra order. Native/local Sol and legacy Sol orders are not valid Build-1 authority.

## Capability and credential checks

```powershell
node build/tools/refresh_omniroute_models.mjs
node build/tools/refresh_omniroute_free_inventory.mjs
omniroute.cmd health --output json
```

These commands may report catalog presence, health or cooldown. Catalog presence is not
qualification; authoritative media review requires a qualified exact model/contract with resolved
provider, model and project/key-bucket telemetry.

OmniRoute/BluesMinds/AgentRouter/OrcaRouter checks are supplementary provider qualification only;
they do not replace the Astra authority check or authorize a fallback by themselves.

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

Independent preparation, qualification and UI lanes may proceed concurrently in isolated worktrees;
canonical integration, protected validation/re-pin and release acceptance remain single-writer
operations. A provider defer pauses only its dependent chain and must not idle unrelated ready work.

## Source cleanliness and close

```powershell
git status --porcelain
node build/tools/final_acceptance.mjs
```

Do not claim S30 from a filename, a green fixture, or a synthetic report. Preserve all audit,
hash, rollback and runtime evidence on close.
