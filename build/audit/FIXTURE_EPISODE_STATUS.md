# Synthetic fixture episode — current status

Originally opened 2026-08-07 as the Phase 2/3 offline-production fixture record. This file is now a
status document, not an open-blocker list. `production/EXECUTION_MAP.json`, the hardening suite and
the current runtime resolver remain authoritative.

## Purpose

A fixture must exercise real local pipeline contracts without spending transcription/provider/model
quota merely to prove deterministic plumbing. It may replace paid/provider outputs with bounded
synthetic inputs, but it must never fabricate evidence that a real episode could consume.

The reserved fixture-episode machinery therefore keeps two independent safety boundaries:

1. fixture episode IDs are reserved and checked at every fixture entry point;
2. synthetic scenario/evidence carries the fixture marker and cannot be promoted into a real
   episode.

Real frozen fixture media remains real media with truthful source/licence/hash metadata. A synthetic
scenario marker is not a licence.

## Current fixture surface

`npm run fixture -- --spec build/fixtures/countdown_three.json [--force]` produces the reserved
EP900-class fixture inputs: AssemblyAI-shaped word timing, narration/audio, deterministic beats,
fixture media, episode-scoped history/review inputs and a fixture manifest. The committed core media
corpus under `assets/fixtures/corpus/` is hash-pinned and usable offline; regeneration must verify
rather than silently repair those bytes.

Provider selection/preflight for a reserved fixture episode is fixture-aware and scoped to the local
fixture adapter. Real episodes cannot select the fixture provider. This closed the historical
preflight/tier problem recorded in the first version of this document.

## Former `build/data.mjs` autonomy blocker — RESOLVED

The original fixture audit correctly found that `compile_storyboard.mjs` was only a validator and
that no then-current producer owned `build/data.mjs`. That is no longer true.

The current production route is the deterministic aggregate render bridge:

    npm run storyboard:bridge
      -> build/tools/run_render_bridge.mjs --aggregate
      -> build/render_input.json
      -> build/data.mjs
      -> build/snap_report.json

The package route itself declares `build/data.mjs` as bridge evidence. `test_render_bridge.mjs` and
the render-input regression exercise the producer/serializer contract. A fixture-only `data.mjs`
writer was therefore never added; the same production bridge serves fixtures and real episodes.

Do not resurrect the old statement that `build/data.mjs` has no producer. If this contract regresses,
the bridge/render-input tests must fail rather than this document becoming the enforcement point.

## What fixture evidence does and does not prove

The fixture suite proves local contracts, portability boundaries, failure handling and deterministic
producer/validator relationships without pretending to be a real episode. It does **not** prove that
live credentials, provider availability, paid visual judgment quality, a real long-form render, or a
complete real S01-S30 episode succeeded.

Accordingly, the current engine readiness registry keeps the universal S01-S30 contract at `TESTED`
while full real-episode completion remains `NOT_YET_PROVEN` until EP002 and the subsequent
repeatability sequence close truthfully.

## Safety traps retained

- Never give `fixture-local` a normal production provider tier. Reserved-episode selection owns the
  fixture branch explicitly.
- Never write the durable cross-episode real review ledger from the fixture generator.
- Never label fixture rights as CC0/CC-BY merely to satisfy a gate.
- Never let provider-search cache hide a changed fixture candidate definition; fixture regeneration
  clears only its own fixture-local cache entries.
- Never generate the artifact under test merely to make a fixture green. The production producer
  must be the component exercised.
- Keep frozen-corpus bytes hash-pinned; a regression corpus that silently refetches itself cannot
  prove identity.

## Readiness relationship

A green fixture is necessary regression evidence, not the finish line. The real acceptance boundary
is documented in `build/audit/production_readiness_registry.json`: the protected release must be
integrated on the workstation, real EP002 must reach S30 without manufactured work, and repeated
real episodes/contexts must then demonstrate the no-manual-state/no-source-edit/no-unbounded-retry
criteria before the engine is described as fully production-proven.
