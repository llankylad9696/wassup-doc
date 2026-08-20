# MIGRATION_ROADMAP — adoption-gated architecture options

Status: **current as of 2026-08-20**.

This file is not an installation queue. It records capabilities that may become useful after a real
fixture, production canary, cost benchmark, or hardware change proves the current V1 implementation
cannot meet a requirement efficiently enough. `AFTER_AUTONOMY_V1.md` owns the adoption gate:

> No new architectural work without evidence from a failing fixture or a real canary.

The universal S01-S30 engine must remain able to change episode, audience, niche, channel, format,
language/locale and project through profile/context data rather than universal source edits. Any
future component must feed the existing provenance, review, state, render and delivery contracts; it
does not get a parallel authority.

## Current V1 capabilities that are **not** deferred

The following capability gaps from older architecture reviews are already covered by the current
engine and must not be reintroduced as duplicate projects:

- semantic beats and typed media intent;
- multi-provider acquisition with checkpoint/restart evidence;
- exact content/review identity and independent media review;
- global assignment/reuse/spacing logic;
- style-profile and domain-strategy resolution;
- resolved creative-contract foundation for cross-channel pacing/grammar;
- deterministic composition/render provenance;
- S27 independent semantic/visual QA;
- persistent supervisor, leases, stage journal and bounded recovery;
- zero-touch S28-S30 delivery/close contracts.

A local/GPU implementation may later replace or supplement a metered cloud worker, but it must use
the same authority and evidence schema. In particular, **do not build a second semantic-QA system**:
S27 already owns semantic/visual QA.

## TwelveLabs status correction

TwelveLabs is **not a current production route**. Older versions of this roadmap described it as a
cloud tier-2 arbitration lane. That wording is stale.

`build/analysis/twelvelabs_usage.json` is historical experiment evidence only. The current production
tree has no active TwelveLabs API client/endpoint dispatch, and no episode may assume a remaining
free allowance or spend TwelveLabs quota automatically. Re-adoption would require a current provider
contract/pricing check, a bounded usage ledger, a measured canary showing an actual advantage over
current S15/S27 routes, and integration through the existing review authority. See
`TOOLING_DECISIONS.md`.

## Hardware-gated local media-intelligence stack

Current workstation class recorded by the project: NVIDIA MX570A 2GB VRAM plus integrated graphics.
That is adequate for deterministic composition/encode but not for keeping a useful local multimodal
retrieval/review stack resident. A practical reconsideration trigger is approximately **>=8GB VRAM**
(12GB preferred) and >=32GB system RAM, plus a measured production bottleneck.

| Optional component | Potential role | Activation requirement |
|---|---|---|
| PySceneDetect + FFmpeg | turn long candidate clips into shot-level retrieval units | measured review/download waste from whole-clip handling |
| Qwen3-VL embedding | local multimodal retrieval over an owned shot catalog | suitable GPU + measured acquisition/review savings |
| Qwen3-VL reranker | narrow retrieved shots before authoritative review | catalog exists + benchmark beats current narrowing cost/quality |
| FAISS + SQLite shot catalog | cross-episode local media/rejection memory | measured duplicate fetch/rescan cost justifies new persistent index |
| SmolVLM-class local descriptor | precompute shot descriptions/action metadata | suitable GPU + benchmark against current contact-sheet/review route |
| CLAP | semantic owned SFX/BGM retrieval | measurable audio-search bottleneck + local hardware |
| MediaPipe face zones | time-indexed protected layout regions | repeated real layout failures not handled by current static/deterministic zones |
| faster-whisper/WhisperX | local ASR outage fallback | AssemblyAI availability/cost becomes a measured problem |
| local multimodal S27 worker | optional worker behind existing S27 contract | benchmark proves cheaper/faster without verdict-quality regression |

If that stack is ever activated, prefer this dependency order so one capability becomes the input to
the next rather than creating disconnected systems:

1. shot segmentation;
2. catalog identity/rights metadata;
3. embeddings;
4. reranking;
5. optional local descriptions;
6. optional audio/face-zone additions;
7. optional local S27 worker.

Do not install the complete stack merely because one component becomes available.

## Other adoption-gated capabilities

These remain optional and evidence-gated:

- richer deterministic map/3D lanes when a real episode cannot be expressed well by the current
  spatial visual primitives;
- EditGraph-like intermediate editing representation if the existing storyboard/render-input
  contract becomes a measured source of repeated transformations;
- OR-Tools/beam-search sequence optimization only if the current global selection/sequence rules
  leave a demonstrated quality or runtime gap;
- SAM/Depth Anything for deterministic subject separation only when real cutout/parallax workload
  makes the existing path inadequate and commercial licensing is verified;
- C2PA/content-credential output if a delivery/platform requirement makes it useful;
- OpenTelemetry if current episode/stage metrics prove insufficient for the post-V1 benchmark;
- packaged multi-agent/plugin UX only after the current single supervisor + deterministic gates are
  production-proven and packaging reduces, rather than adds, operational complexity.

## Explicitly rejected without new evidence

The following duplicate existing authorities and stay closed unless a measured failure changes the
premise:

- second production orchestrator (Temporal/Inngest/LangGraph/etc. for the same state machine);
- second general project database solely to mirror the journal/ledger/state files;
- parallel semantic-QA authority outside S27;
- alternative render/edit SaaS that bypasses project-controlled deterministic gates;
- browser/manual-export production dependencies;
- local/browser encoders duplicating native FFmpeg;
- commercially restricted media whose licence is incompatible with monetized output.

## Future renderer/map assets

If a real canary activates a new deterministic map/3D lane, prefer licence-clean assets such as CC0,
public-domain, or explicitly commercial-compatible CC-BY material with attribution captured at fetch
time. Every asset still enters the normal registration/hash/rights/review/census path, and every
render still exits through S22-S30 provenance and QA.

## Definition of a completed deferred item

A roadmap item is complete when one of these is true:

1. a real V1 defect required it, the smallest implementation is merged, regression-backed and
   production-proven;
2. the prerequisite does not exist yet, so the fail-closed boundary and activation trigger are
   documented/tested;
3. measurement showed no benefit or the capability duplicates an existing authority, so it is
   explicitly rejected/closed.

This definition prevents historical ideas from keeping V1 permanently "unfinished" while still
preserving an exact path to adopt genuinely useful upgrades later.
