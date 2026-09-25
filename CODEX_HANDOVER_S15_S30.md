# S15-S30 engine handover

This is the current channel-neutral handover for the final production stages. Channel identity and
creative inputs come from the approved channel project; the engine repository carries reusable
contracts and templates. This document describes repository proof separately from real production
proof.

## Repository qualification

The executable qualification manifest is `build/config/s15_s30_release_qualification.json`. It
covers each stage from S15 through S30 once and runs synthetic, provider-free fixtures:

```powershell
node build/tools/qualify_s15_s30_release_candidate.mjs
```

The qualification verifies stage ownership, current evidence, bounded recovery, zero-egress guards,
and S28-S30 delivery contracts. It reports `liveProductionProof: false`; fixture coverage does not
prove a real episode or channel has completed the pipeline.

## Normal production route

Start the persistent supervisor from the configured channel project:

```powershell
npm.cmd run autopilot -- --watch
```

The outer supervisor owns intake, configured production mode, preflight, bounded recovery, guarded
assembly, review orchestration, delivery verification, and non-destructive close. S28 verifies the
actual current MP4 and bound QA/audio/metadata evidence; S29 records verified delivery; S30 closes
without deleting episode evidence.

## Recovery and authority

- Resume only from the live cursor, journal, stage status, current work orders, and their accepted
  evidence. A filename or old render does not prove completion.
- Keep semantic, coverage, assignment, action-window, rights, transport/defer, and ledger causes
  typed. A transport failure is not a semantic miss.
- Preserve bounded S15 recovery and exact current-batch review scope. Do not widen a consumed
  recovery frontier or retry unchanged output without new evidence.
- Transmission requires the exact episode, purpose, and provider authorization immediately before
  dispatch. Recovery authority does not grant media egress.
- Producer and independent reviewer identities remain distinct where required. Rights,
  provenance, candidate identity, review identity, and assignment identity stay bound to current
  evidence.

## Production-proof boundary

`build/audit/production_readiness_registry.json` owns the distinction between tested contracts and
production-proven behavior. A real S01-S30 run must satisfy that registry without manual state
edits, normal-source exceptions, unbounded retries, or false completion. Until then, report the
current evidence boundary and next permitted action.

Historical runbooks remain reference material. Their episode-specific paths and retired recovery
examples do not define current production behavior.
