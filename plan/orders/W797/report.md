# W797 implementation report

Implemented the rendered-film checks from `W797.opus.md` in this checkout. The change adds P10 timing intent, P11 rendered-window audits, and P12 review evidence tied to the actual chapter review packets.

## Implementation

- **G1 beat timing:** P10 records each visual node’s aligned anchor word and entrance, land, hold, and exit times. P11 samples exact HyperFrames timestamps, detects a reveal still absent at the sourced tolerance, and flags text or graphic holds that remain pixel-identical beyond the dead-still limit. Documentary exemptions require the declared archival kind, reason, and evidence reference.
- **G9 narration/music masking:** P11 measures the retained voice and music stems separately over each aligned narration phrase that overlaps a music cue. It records the speech-band levels, voice-over-music margin, and exact source-window hash; a window under policy fails.
- **G4 overlay clearance:** P07 preserves references to the caption-safe area, tracked subject, and checked source text. P11 samples overlay selector boxes at the beginning, middle, and end of their windows, reconstructs the boxes from HyperFrames zoom crop metadata, and fails any protected-region intersection.
- **G10 bounded corrections:** P10 binds a repair manifest of changed node windows against the previous graph. P11 compares exact frame and chapter-audio window hashes outside those windows and blocks changed, missing, or undeclared untouched windows.
- **P12 review handoff:** P12 adds the HyperFrames `snapshot --review` JPEG sheets to the chapter reviewer’s image packets and sends the beat, narration/music, and overlay audit windows in the review transport’s `renderedReviewReceipts` context. A hash-bound reviewer receipt records the sheets, windows, reviewer identity, response identity, and delivered media hashes; P12 verifies the receipt against the current P11 audit and review evidence.
- **Upstream conformance:** Added official HyperFrames citations to the integration files and removed `render_oracle.mjs` from the uncited baseline. The shared rule registry, affected-test map, and gate-tier file were not edited, as ordered.

Policy values live in `build/config/rendered_review_policy.json`; each threshold names its source. The reveal tolerance follows the cited motion example, the dead-still limit follows the review guidance, the narration margin uses the cited mixing guidance and existing engine floor, and the speech band matches `AUDIO_QA_TARGETS.speechBand`.

## Proposed `rule_registry.json` rows

These rows are implemented and tested; shared-file registration remains for the authorized registry update.

```json
[
  {
    "id": "rendered_beat_timing",
    "statement": "P11 checks each P10-aligned visual beat against exact-time rendered frame evidence and blocks late reveals and undeclared dead-still text or graphics.",
    "source": "plan/orders/W797/W797.opus.md; HyperFrames motion.md and review.md",
    "enforcement": [
      {"kind":"gate","file":"build/tools/p11_render_chapters.mjs","symbol":"auditRenderedBeatTiming"},
      {"kind":"test","file":"build/tools/test_w797_rendered_review.mjs","symbol":"rendered beat snapshots","assertion":"late reveal and dead-still windows fail; archival exemption passes"}
    ],
    "status": "enforced"
  },
  {
    "id": "narration_mix_window_review",
    "statement": "P11 measures separate voice and music stems over every narration phrase that overlaps music and blocks a window below the sourced speech-band margin.",
    "source": "C:/Users/munya/.agents/skills/media-use/references/mixing.md#music-under-a-voice; build/tools/lib/audio_qa.mjs:AUDIO_QA_TARGETS.speechBand",
    "enforcement": [
      {"kind":"gate","file":"build/tools/p11_render_chapters.mjs","symbol":"measureNarrationMixWindows"},
      {"kind":"test","file":"build/tools/test_w797_rendered_review.mjs","symbol":"narration/music windows","assertion":"masked phrase fails and clear phrase passes"}
    ],
    "status": "enforced"
  },
  {
    "id": "overlay_clearance_rendered",
    "statement": "P07 binds protected caption, subject, and checked source-text regions; P11 blocks measured rendered overlay-box intersections and reports their windows.",
    "source": "C:/Users/munya/.agents/skills/hyperframes/references/overlays.md; HyperFrames CLI snapshot --at/--zoom JSON",
    "enforcement": [
      {"kind":"gate","file":"build/tools/p11_render_chapters.mjs","symbol":"auditOverlayClearance"},
      {"kind":"test","file":"build/tools/test_w797_rendered_review.mjs","symbol":"overlay boxes","assertion":"face, caption, and source-text intersections fail with windows"}
    ],
    "status": "enforced"
  },
  {
    "id": "bounded_render_correction",
    "statement": "P10 binds repair-touched time windows; P11 requires exact frame and audio-window hashes to remain unchanged outside those windows.",
    "source": "plan/orders/W795/facts.md#app-only-craft-and-lessons; plan/orders/W797/W797.opus.md",
    "enforcement": [
      {"kind":"gate","file":"build/tools/p10_lock_compile.mjs","symbol":"RenderedCorrectionManifestV1"},
      {"kind":"gate","file":"build/tools/p11_render_chapters.mjs","symbol":"auditBoundedRenderCorrection"},
      {"kind":"test","file":"build/tools/test_w797_rendered_review.mjs","symbol":"bounded repairs","assertion":"untouched frame and audio hash changes fail"}
    ],
    "status": "enforced"
  }
]
```

## Proposed `affected_tests.json` rows

```json
[
  {"path":"build/config/rendered_review_policy.json","tests":["build/tools/test_w797_rendered_review.mjs","build/tools/test_render_oracle.mjs","build/tools/test_chapter_audio_master.mjs"]},
  {"path":"build/tools/lib/rendered_beat_timing.mjs","tests":["build/tools/test_w797_rendered_review.mjs","build/tools/test_w777_chapter_motion_intent.mjs","build/tools/test_render_oracle.mjs"]},
  {"path":"build/tools/lib/overlay_clearance.mjs","tests":["build/tools/test_w797_rendered_review.mjs","build/tools/test_overlay_density_readability.mjs"]},
  {"path":"build/tools/lib/render_oracle.mjs","tests":["build/tools/test_w797_rendered_review.mjs","build/tools/test_render_oracle.mjs","build/tools/test_chapter_audio_master.mjs"]},
  {"path":"build/tools/p07_overlay_resolution.mjs","tests":["build/tools/test_p07_overlay.mjs","build/tools/test_overlay_density_readability.mjs","build/tools/test_w797_rendered_review.mjs"]},
  {"path":"build/tools/p10_lock_compile.mjs","tests":["build/tools/test_render_graph_compile.mjs","build/tools/test_w763_edit_rhythm.mjs","build/tools/test_w797_rendered_review.mjs"]},
  {"path":"build/tools/p11_render_chapters.mjs","tests":["build/tools/test_w797_rendered_review.mjs","build/tools/test_render_oracle.mjs","build/tools/test_w777_chapter_motion_intent.mjs","build/tools/test_chapter_audio_master.mjs","build/tools/test_w796_render_contract.mjs","build/tools/test_p11_render_route.mjs"]},
  {"path":"build/tools/lib/p12_delivery_supplier.mjs","tests":["build/tools/test_w797_rendered_review.mjs","build/tools/test_p12_supplier_contract.mjs"]},
  {"path":"build/tools/lib/p_delivery_adapters.mjs","tests":["build/tools/test_w797_rendered_review.mjs","build/tools/test_episode_clear_gate.mjs"]},
  {"path":"build/tools/test_w797_rendered_review.mjs","tests":["build/tools/test_w797_rendered_review.mjs"]}
]
```

## Proposed gate-tier rows

| Path | Current tier | Proposed tier | Reason |
|---|---|---|---|
| `build/config/rendered_review_policy.json` | Unregistered | `HARDCODED` | Source-cited review thresholds and exemption policy. |
| `build/tools/lib/rendered_beat_timing.mjs` | Unregistered | `AUTO` | P11 timing measurement and bounded-window comparison logic. |
| `build/tools/lib/overlay_clearance.mjs` | Unregistered | `AUTO` | P11 rendered geometry measurement and clearance gate. |
| `build/tools/lib/render_oracle.mjs` | Unregistered | `AUTO` | P11 narration/music window measurements and audit integration. |
| `build/tools/test_w797_rendered_review.mjs` | Unregistered | `HARDCODED` | Fixture regression gate for G1, G4, G9, G10, and P12 receipt behavior. |
| `build/tools/lib/p12_delivery_supplier.mjs` | `HARDCODED` | Keep | Existing P12 delivery and receipt gate. |
| `build/tools/lib/p_delivery_adapters.mjs` | `AUTO` | Keep | Existing P12 review adapter tier. |
| `build/tools/p07_overlay_resolution.mjs` | `AUTO` | Keep | Existing P07 overlay decision gate. |
| `build/tools/p10_lock_compile.mjs` | `AUTO` | Keep | Existing P10 compile and correction-manifest gate. |
| `build/tools/p11_render_chapters.mjs` | `AUTO` | Keep | Existing P11 render and chapter-audit gate. |

## Verification

- `node build/tools/test_w797_rendered_review.mjs` — PASS (5 fixture tests, including the fake P12 reviewer transport handoff)
- `node build/tools/test_render_oracle.mjs` — PASS
- `node build/tools/test_w777_chapter_motion_intent.mjs` — PASS (exit code zero; fixture cleanup was deferred by Windows temp-file locking)
- `node build/tools/test_p07_overlay.mjs` — PASS
- `node build/tools/test_overlay_density_readability.mjs` — PASS
- `node build/tools/test_chapter_audio_master.mjs` — PASS
- `node build/tools/test_upstream_conformance.mjs` — PASS
- `npm.cmd run test:affected -- --base HEAD` — 266 passed, 2 failed. `build/tools/test_w769_remotion_catalog.mjs` timed out in the pool but passed when run alone. `build/tools/test_w358_p00_p03_real.mjs` failed alone with `CAPABILITY_UNAVAILABLE`: no qualified profile treatment was available for a primary visual (62 `NOT_QUALIFIED` fit codes); neither file is in W797’s allowed change list.
- Focused acceptance rerun after the no-overlap correction (`test_w797_rendered_review`, `test_render_oracle`, `test_p07_overlay`, `test_overlay_density_readability`, `test_chapter_audio_master`, `test_upstream_conformance`) — PASS
- `node build/tools/test_p12_supplier_contract.mjs` and `node build/tools/test_w793_catalog_selection.mjs` — PASS after preserving their existing validation and package-evidence contracts.
- `node build/tools/test_w769_remotion_catalog.mjs` — PASS when run alone.
- `node --check` on all changed production modules — PASS

All W797 audit tests use local fixtures and fake snapshot/audio-measurement runners. No production render or network access was used.

## Narrow behavior choices

- The current P10 graph has no separate reveal-time field, so the land time is the midpoint of the node’s locked word interval; entrance, hold end, and exit remain tied to the graph interval.
- Overlay clearance fails closed if protected boxes or snapshot crop metadata are missing. OCR/source-text boxes are used only when bound to the current candidate.
- The speech band uses the engine’s current one to four kilohertz band; the policy source records that link instead of adding another audio threshold.
- The authorized P12 adapter passes the measured windows in `renderedReviewReceipts`, and the fixture proves a fake reviewer transport receives those windows and the review-sheet packets. The production `createPActualMediaReviewTransport` currently ignores that extra top-level field; its downstream media-packet contract accepts only the video, frame, and audio packet fields. Snapshot sheets reach it as frames, but the structured audit windows do not enter its provider prompt. Fixing that final projection requires changes to `build/tools/lib/p_actual_media_review.mjs` and/or `build/tools/lib/p_media_observation_packets.mjs`, which are outside W797’s allowed file list; those files were not edited.
