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

## Post-EP002 efficiency benchmark and optimization pass (deferred V1.1)

Do not run this pass during EP002 or use it to justify reopening a healthy production stage.
After EP002 reaches S30, freeze the approved V1 engine and run one instrumented clean EP003
through three benchmark shapes:

    cold episode       no reusable episode evidence
    warm/restart       an unchanged episode resumed after interruption
    small change       one bounded input/profile change with maximum safe reuse

For every stage, preserve one comparable scorecard containing wall time, CPU time, productive
work, provider wait, cooldown, blocked time, model/provider calls, tokens, estimated cost,
cache/ledger hits and misses, input/output counts, network bytes, model/provider identity,
reused versus recomputed work, retries, failures, and peak memory. Classify elapsed time as
`PRODUCTIVE_PRODUCTION`, `PROVIDER_WAIT`, `COOLDOWN`, `BLOCKED_EXTERNAL`, `BLOCKED_USER`,
`ENGINEERING_REPAIR`, or `IDLE`; keep engineering time separate from production time.

Compute work amplification rather than relying on wall time alone:

    model calls / useful judgments
    provider queries / selected or rejected assets
    bytes downloaded / bytes used
    rendered frames / frames delivered
    recomputed artifacts / changed inputs

Use stage envelopes as alarm thresholds, not promises. Rank the largest measured bottleneck by
wall time, cost, amplification, repeated work, and intervention count; change one cause at a
time; rerun the same benchmark; and require consecutive no-source-edit episodes before calling
the improvement stable. Audit S01-S14 explicitly for hidden scans, duplicate uploads, repeated
research, unnecessary probes, plan-call amplification, full rescans, and missed exact reuse.
Keep the current S12-S14 incremental reuse and checkpoint evidence intact unless telemetry proves
that a narrower change is required. Do not add a new orchestration framework, database, VLM
roster, or agent layer merely because it sounds faster; every V1.1 change needs a failing fixture
or measured canary result and must remain portable across episodes, channels, niches, and projects.

## The portability requirement is not deferred

It is a Phase 3/4 deliverable and is restated here because the optimisation phase must not erode it:

    episode -> episode      audience -> audience    niche -> niche
    channel -> channel      format  -> format       language -> language
    project -> project

all without editing universal pipeline code. A new channel needs a profile, a new niche an adapter,
a new episode only episode inputs.

## Adaptive Creative Director (deferred, but shapes what we must not foreclose)

The end state is not "an autonomous media pipeline". The storyboard/planning layer must become an
adaptive creative director: the production strategy is RESOLVED, not fixed.

    platform -> channel -> audience -> niche -> format -> language/locale -> episode -> beat

later joined by measured competitor-format evidence, the media/evidence actually available, recent
visual history, and channel performance history.

That resolved context must be able to influence: story structure, hook strategy, open-loop
placement and resolution, pacing envelope, information density, scene type, media function, media
selection, document/still/motion treatment, maps, globes, routes, charts, diagrams, annotation
style, text animation, captions, SFX, music, transitions, pattern interrupts, and source/evidence
visibility.

**None of it may be expressed as universal fixed percentages, modulo rotations, fixed timings or
renderer heuristics.** Those are precisely what Phase 4/5 exist to remove (`author_media_plan`'s
fixed `2.2/3.1/4.9` pacing and modulo routing, `FORMAT_DNA.json`'s fixed fractions).

Creative actions become **semantic roles** — `timestamp_reveal`, `map_location_ping`, `route_trace`,
`document_highlight`, `number_reveal`, `quote_type_on`, `timeline_tick`. The channel profile decides
their visual and audio grammar; episode and beat intelligence decide whether and when each is
appropriate. **The renderer executes those decisions; it does not invent them.** Any renderer that
chooses a treatment on its own is a bug against this model.

Competitor research becomes evidence-backed envelopes and priors — measured format, pacing and
retention patterns from successful videos in the relevant niche/audience/format — never templates
to copy. Our own repeated YouTube retention evidence supersedes competitor priors wherever we have
enough of it.

Every meaningful creative decision should eventually retain:

    owner layer + reason + confidence + alternatives/rejections

so the optimisation and analytics loop can explain why a visual or editing decision was made. The
Phase 3 resolved-context stack already carries `resolutionReasons` per field; that is the seed of
this, and it must not be dropped for being verbose.

## Explicitly deferred capability work

UI, EditGraph, LanceDB, OR-Tools sequence optimisation, SAM 2, Depth Anything (Small only — the
larger variants are CC-BY-NC and unusable on a monetised channel), PaddleOCR, C2PA, the
analytics-learning loop, advanced research connectors, OpenTelemetry.

Each still passes the Phase 7.0 adoption gate if and when it is picked up, and anything duplicating
existing capability without measured improvement is rejected.
