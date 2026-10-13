---
name: feedback_adaptive_sourcing
description: "HARD RULE - every stage sources from all registered sources relevant to the need (data kind, beat, era/place, channel), adapting per episode/channel; never one hard-wired source"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 9f18febd-6335-4342-a323-da45cd1ae62c
  modified: 2026-10-08T14:21:28.835Z
---

User 2026-10-08 (asked which geocoder): "obviously wikidata but I don't want to just limit it to that... each sourcing should get from what is relevant for its use case... hard wired in throughout the entire project... adapts depending on the channel and beat/storyboard/need".

**Why:** the engine's intelligence is adapting sources per episode/project/channel in the sourcing-first format; single fixed sources caused dead ends (e.g. no coordinates source -> P06 blocked on map beats).

**How to apply:** design sourcing as capability registries (data kind -> candidate sources) with relevance-ranked selection per requirement context; new sources register by capability, not new code paths. Applies to media, data, coordinates, numeric series, 3D, audio, metadata. Recorded in plan/ONE_SHOT_BUILD/DECISIONS.md. Related: [[feedback_sourcing_first_architecture]], [[feedback_fix_providers_not_remove]], [[feedback_visual_fill_priority]].
