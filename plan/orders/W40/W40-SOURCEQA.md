# Work order W40-SOURCEQA — visual source quality floors (from W38-AUDIT findings 10–11)

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Fast). Dispatch AFTER W34-SOT integrates (media_enhance/face_check ownership).

## Authorization
Authorized (work_orders id "W40-SOURCEQA" in .codex/control-packet.json). Local-only; no network, no paid calls, no git writes, no real-episode state.

## Task
1. **Quality floors at candidate review:** detect visible watermarks/stock-preview overlays/channel bugs (stable semi-transparent overlay detection across sampled frames + corner/center templates), heavy compression (blockiness/ringing metrics, bitrate-per-pixel for video), low effective resolution (upscaled-from-small detection), interlacing, letterbox — per-channel thresholds from the W37 contract; typed reject or route-to-restoration (W34 restoration) decisions with evidence.
2. **Near-duplicate control across the whole episode:** multi-sample perceptual hashes per source (not one coarse sample), cross-chapter comparison, and a contract-driven minimum reuse distance; flags the same footage arriving via different providers.
Tests on synthetic frames/clips; run review/census tests, test_architecture_regressions, plan/tools/regress.sh. List protected files changed.

## Allowed writes
build/tools/lib/review.mjs (quality-floor section only), build/tools/media_census.mjs, new build/tools/lib/source_quality.mjs, related tests, build/tools/lib/gate_integrity.mjs.
