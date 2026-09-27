# Source audio and video clips (SOT)

This contract describes the current script-planning and episode-manifest boundaries for source audio/video clips. It is implemented by `build/tools/lib/sot_plan.mjs`, `build/tools/lib/sot_phase_b.mjs`, and the current SOT policy files.

## Script planning

A planned SOT beat uses `kind: "sot"` and carries a stable ID, supported purpose, verbatim quote text, speaker role, source preferences, a maximum duration, caption style, narration lead-in/lead-out expectations, and sensitivity flags. `validateSotBeat()` checks the shared vocabulary and limits from `build/config/sot_policy.json` against the registered domain strategy's SOT policy in `build/config/domain_strategies.json`. An unknown strategy, disabled SOT policy, unsupported role, or out-of-bounds duration fails closed.

## Episode manifest

The episode manifest is `scripts/EPxxx/sot.json` and accepts schema version 1 or 2. Each clip records a safe project-relative media file, HTTPS source URL, rights basis and evidence, source and used time bounds, attribution, speaker role, transcript, narration timing, and optional safety and audio decisions. The validator checks manifest identity, required evidence, file containment and existence, valid time ranges, and non-overlapping narration windows.

`buildSotStoryboardBeats()` validates the manifest and creates hash-bound media decisions with a visible source-credit overlay. Sensitive or rejected uses fail closed through the current clip-use decision and SOT policy. `buildSotRenderWindows()` projects locked beats onto chapter intervals. `buildSotMixCues()` emits cues only for clips whose audio mode is `separate-source`; baked-in audio remains attached to the source clip.

## Ownership

The script and episode manifest carry the exact content, source, timing, and rights evidence. Domain strategies own channel-specific enablement and limits; `sot_policy.json` owns shared validation vocabulary and shared defaults. Current production gates and media review remain authoritative for whether an asset is eligible and applied.

Current sources: `build/tools/lib/sot_plan.mjs`, `build/tools/lib/sot_phase_b.mjs`, `build/config/sot_policy.json`, and `build/config/domain_strategies.json`. The superseded phase-A design text is preserved at `archive/docs/2026-09-27/SOT_CONTRACT.md`.
