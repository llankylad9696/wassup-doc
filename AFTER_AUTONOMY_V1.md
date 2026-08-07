# After Autonomy V1 — deferred scope

Standing north star, recorded 2026-08-07. **Nothing here is in flight.** It exists so that scope
stops expanding faster than the system stabilises, and so the current work does not foreclose it.

Nothing in this file may be started until all of the following have passed:

    autonomous completion
    cross-context portability
    fixture matrix + chaos matrix
    real canary episode — channel/niche A
    real canary episode — channel/niche B

## The gate that governs everything below

**No new architectural work without evidence from a failing fixture or a real canary.** The system
has been audited enough. The next phase must be measurement-driven, not another speculative audit
producing another 200 findings.

## Production Intelligence & Optimization (deferred phase)

Objective: make the agent the best practical implementation for this production environment across

- semantic media selection; evidence/media-function matching
- candidate retrieval and ranking
- duplicate and visual-family detection; whole-video visual diversity
- motion and editing intelligence
- audience/channel adaptation
- reliability; autonomous recovery
- latency; concurrency; caching; incremental work
- API/LLM usage; render performance; disk and network usage
- cross-episode media and rejection memory
- cross-project portability; observability
- cost per finished minute

## What current work MUST preserve

This is the only part with a claim on present-day decisions. Where it costs no extra scope, keep
emitting machine-readable data sufficient to later reconstruct:

    stage durations                  model/provider calls
    tokens and cost                  cache hits and misses
    retry/fallback reason            candidate counts
    unique-asset counts              selection and rejection
    provider yield                   media reuse
    semantic-review outcome          render duration
    warnings and failures

Rule of thumb: when a stage already knows a number, record it rather than discarding it. Do not
build telemetry infrastructure for its own sake — that is this phase's work, not today's. But never
throw away a measurement that already exists, because the optimisation pass cannot be
measurement-driven if the measurements were never written down.

`build/audit/AUTONOMY_REMEDIATION_BASELINE.md` holds the Phase 0 before-numbers this will be
measured against.

## The portability requirement is not deferred

It is a Phase 3/4 deliverable and is restated here because the optimisation phase must not erode it:

    episode -> episode      audience -> audience    niche -> niche
    channel -> channel      format  -> format       language -> language
    project -> project

all without editing universal pipeline code. A new channel needs a profile, a new niche an adapter,
a new episode only episode inputs.

## Explicitly deferred capability work

UI, EditGraph, LanceDB, OR-Tools sequence optimisation, SAM 2, Depth Anything (Small only — the
larger variants are CC-BY-NC and unusable on a monetised channel), PaddleOCR, C2PA, the
analytics-learning loop, advanced research connectors, OpenTelemetry.

Each still passes the Phase 7.0 adoption gate if and when it is picked up, and anything duplicating
existing capability without measured improvement is rejected.
