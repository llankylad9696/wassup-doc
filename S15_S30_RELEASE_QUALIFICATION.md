# S15-S30 repository qualification

`build/config/s15_s30_release_qualification.json` defines the provider-free repository fixture
coverage for every stage from S15 through S30. Run the canonical qualification from a clean source
checkout:

```powershell
node build/tools/qualify_s15_s30_release_candidate.mjs
```

It verifies the execution map, stage evidence contracts, channel-neutral S15 recovery and transport
invariants, durable workflow cursors, S27 frame review, and S28-S30 delivery checks. The runner
removes provider credentials, clears transmission authority, installs a network guard for every
fixture child, bounds each child process, and fails if source status changes.

Its output is repository simulation only and sets `liveProductionProof: false`. Fixture success is
not evidence that a real episode was rendered, independently reviewed, delivered, or closed.

## Normal production

Run the persistent supervisor in the configured channel project:

```powershell
npm.cmd run autopilot -- --watch
```

The supervisor dispatches the current S01-S30 workflow and writes delivery evidence from the live
MP4 and bound QA, audio, metadata, run, and execution-map identities. Destructive acceptance/reset
remains a separate maintenance operation.

## Promotion boundary

Only `build/audit/production_readiness_registry.json` can promote production readiness. It requires
complete real episode and context evidence with no manual state edits, normal-source exceptions,
unbounded retry, or false completion. Until those criteria are met, report the exact current
boundary; repository qualification alone does not establish production proof.
