# W777 report

## Implementation

- `emitPChapter` writes `index.motion.json` beside `index.html`, links the sidecar using the official HyperFrames discovery link, records its path and SHA-256 in the chapter manifest, and includes its digest in portable render inputs. The chapter fingerprint follows the linked sidecar, so changing it changes the chapter hash.
- Motion assertions are built from the chapter's intersecting visual nodes. Source credit and synthetic labels get `appearsBy` and `staysInFrame`; rendered text gets the same assertions on its node wrapper; animated non-video treatments get `keepsMoving` with a two-second limit; video and registered static holds do not. `before` is emitted only for same-beat nodes with distinct starts and a directed path in the render graph timeline.
- The current treatment registry declares no canvas-edge travel parameter, so the `staysInFrame` exception list is empty. No treatment IDs are excluded.
- P11 invokes `hyperframes check --json --at-transitions`. The audit maps every `motion_*` issue to `MOTION_INTENT`, maps `motion_selector_missing` to `P10_EMITTER_MOTION_SELECTOR_MISSING`, and requires a current manifest-bound sidecar with the chapter duration.

## Fixture assertions and timing

The W777 fixture reported these assertions:

| Assertion | Count |
| --- | ---: |
| `appearsBy` | 3 |
| `before` | 1 |
| `staysInFrame` | 3 |
| `keepsMoving` | 1 |
| Total | 8 |

The three-run median on the tiny pinned HyperFrames fixture was **10,060.2 ms** without `--at-transitions` and **11,834.8 ms** with it (about **1,774.6 ms** additional time in this run). The exclusion list was `[]`.

## Verification

- Requested route: `gpt-6-luna`, effort `xhigh`; execution host: Codex. Returned model/effort telemetry, request/response IDs, and usage were unavailable in this environment.
- `node build/tools/test_w777_chapter_motion_intent.mjs` passed. The test exercises the eight fixture assertions, sidecar-bound chapter hash mutation, actual pinned `hyperframes check --json` late-overlay finding, selector-missing emitter finding, and audit failure. Its temporary directory cleanup was deferred after Windows returned `EPERM`; the test exited zero.
- `node --check` passed for all changed JavaScript files after the final code change. `git diff --check` passed.
- `npm.cmd run test:affected -- --base HEAD` completed with **248 passed, 7 failed**. `test_w777_chapter_motion_intent.mjs` and `test_w516_crossref_gate.mjs` passed. Failure details follow; no fixes outside W777's authorized paths were made.

  - P10/P11 affected tests: `test_title_safe_containment.mjs` PASS; `test_p07_p11_pipeline.mjs` PASS; `test_w753a_wiring.mjs` PASS; `test_w753e_collection.mjs` PASS; `test_p11_render_route.mjs` FAIL; `test_w769_remotion_catalog.mjs` FAIL; `test_w777_chapter_motion_intent.mjs` PASS.

| Test | Observed failure |
| --- | --- |
| `test_audio_source_classes.mjs` | Independently reproduced: `titanic-works` policy hash assertion expected `2af5ad41833b2a9a52b3643d6027f62373c758d2397d02d65ac8207d744a3adf`, actual `671ff969f8a5a4ac7200bd7ea8d1ad513c68ada2ffa28179181505542900f98c`. |
| `test_p11_render_route.mjs` | Temp-project `ENOENT` for `build/tools/remotion_library_intake.mjs` during Remotion catalog loading. |
| `test_w358_p00_p03_real.mjs` | Existing production-profile fixture is not qualified (`NOT_QUALIFIED:62`). |
| `test_w688c_p10_compliance.mjs` | Existing assertion `P10 fails when the generated node's label is removed` fails. |
| `test_w698b_benchmark_binding.mjs` | Temp-project `ENOENT` for `build/tools/remotion_library_intake.mjs` during Remotion catalog loading. |
| `test_w751a_catalog_qualification.mjs` | Agent-cursor item hash mismatch: actual `b1765a5fa45727c2e5a7bf9d1b5eee33b775ebea96c5ebe9984a610c2f2a73c0`, expected `32d4a23a361b530f8989c8cc0fe1b6a26271f9489b6f9f853abac0c8ceae0ff0`. |
| `test_w769_remotion_catalog.mjs` | `spawnSync` timed out (`ETIMEDOUT`). |

The two `NOT_QUALIFIED`/catalog identity failures remain pending requalification. The Remotion fixture failures report a missing temporary `remotion_library_intake.mjs`; the catalog test timed out without a semantic assertion.

## Evidence and handoff

- Base HEAD: `d6c8aa7419fc486da3892cba27538bf56dc0e344`; no commit created.
- Changed paths are limited to the three named implementation files, the W777 test, `build/tools/fixtures/w777/`, and this report. Shared tier/rule/affected-test configuration remains unchanged; proposed rows are below.
- SHA-256 evidence:
  - `build/tools/lib/p_render_adapters.mjs`: `49f57adabea01cef8540dd218fa78b5e4821ec1ba92d030aba91352518508f8e`
  - `build/tools/lib/p11_render_chapters.mjs`: `e9b49f98cae44602406412835ec30388f82e90bfd7d407bebd808f7a216f91f8`
  - `build/tools/lib/p_chapter_audit.mjs`: `07e22a449918d9c032d189388466e5372c0b8c552ad782ffc3225130754ef4e3`
  - `build/tools/test_w777_chapter_motion_intent.mjs`: `4cda8c571dcff7ce268e4986b0d34c76d4092d17cc79ecef8381bb355edc0d24`
- Next permitted action: director reviews this report and handles the documented shared-config rows through the authorized integration order.

## Shared config rows (not applied in W777)

W777 does not edit `build/tools/lib/gate_file_tiers.mjs`, `build/config/rule_registry.json`, or `build/config/affected_tests.json`. Proposed `GATE_FILES_AUTO` row, beside the P10/P11 entries:

```js
"build/tools/test_w777_chapter_motion_intent.mjs",
```

Proposed rule row:

```json
{
  "id": "chapter-motion-intent",
  "statement": "Every current P10 chapter binds a HyperFrames motion sidecar derived from emitted graph nodes, P11 checks tween boundaries, and motion intent errors gate the chapter audit.",
  "source": "plan/orders/W777/W777.opus.md: Design and acceptance",
  "enforcement": [
    { "kind": "validator", "file": "build/tools/lib/p_render_adapters.mjs", "symbol": "buildPChapterMotionIntent" },
    { "kind": "validator", "file": "build/tools/p11_render_chapters.mjs", "symbol": "--at-transitions" },
    { "kind": "validator", "file": "build/tools/lib/p_chapter_audit.mjs", "symbol": "motionIntentFindings" },
    { "kind": "test", "file": "build/tools/test_w777_chapter_motion_intent.mjs", "symbol": "W777 motion intent fixture", "assertion": "fixture assertions, changed-sidecar fingerprint, pinned late-overlay and selector-missing findings, and audit failure" }
  ],
  "status": "enforced"
}
```

Proposed `affected_tests.json` mapping rows, merging the first three with their current entries:

```json
[
  {
    "path": "build/tools/lib/p_render_adapters.mjs",
    "tests": [
      "build/tools/test_title_safe_containment.mjs",
      "build/tools/test_p11_render_route.mjs",
      "build/tools/test_p07_p11_pipeline.mjs",
      "build/tools/test_w753a_wiring.mjs",
      "build/tools/test_w753e_collection.mjs",
      "build/tools/test_w769_remotion_catalog.mjs",
      "build/tools/test_w777_chapter_motion_intent.mjs"
    ]
  },
  {
    "path": "build/tools/lib/p_chapter_audit.mjs",
    "tests": [
      "build/tools/test_title_safe_containment.mjs",
      "build/tools/test_p11_render_route.mjs",
      "build/tools/test_p07_p11_pipeline.mjs",
      "build/tools/test_w777_chapter_motion_intent.mjs"
    ]
  },
  {
    "path": "build/tools/p11_render_chapters.mjs",
    "tests": [
      "build/tools/test_title_safe_containment.mjs",
      "build/tools/test_p11_render_route.mjs",
      "build/tools/test_p07_p11_pipeline.mjs",
      "build/tools/test_w777_chapter_motion_intent.mjs"
    ]
  },
  {
    "path": "build/tools/test_w777_chapter_motion_intent.mjs",
    "tests": ["build/tools/test_w777_chapter_motion_intent.mjs"]
  }
]
```

## Director collection (Opus, 2026-10-27)
- Collected 1632cc7f1. Its suite failures were all pre-existing at HEAD and fixed in main: test_audio_source_classes (V3 pin), test_w751a (contract), test_p11_render_route + test_w698b (Remotion identity read without records, e3b0fa5c0), test_w688c (same cause masked its label check). test_title_safe_containment EPERM traced to the HyperFrames warm-check daemon: every engine check is now one-shot (b293541ea).
- Shared rows applied: tier for test_w777, rule chapter-motion-intent. Affected-test selection reaches test_w777 by import traversal.
