# W760b implementation report

## Execution

- Order: W760b, dispatched in the W760 worktree through plan/tools/lane.sh.
- Authority: active W760b work order under the standing user statement dated 2026-09-28. No control-packet files were edited.
- Requested route: gpt-6-luna, xhigh effort. Returned model/effort metadata and request identifiers were not exposed in this execution environment.
- Scope: this checkout only. No commit, publish, release, or production run.
- Status: implementation and the order-specific tests completed; the affected suite is not fully green for the reported reasons below.

## Changes

HyperFrames is pinned at 0.8.200, the npm latest used at execution time. The version is centralized in build/tools/lib/hyperframes_version.mjs. The render wrapper adapts the new CLI bundle layout, fails closed unless both supported browser-launch anchors are present, applies the network isolation arguments, keeps hyperframes check before render, and preserves the GPU requirement. build/tools/hyperframes_render_cli.mjs exposes the guarded renderer.

The package manifest and lockfile now pin the complete requested Remotion set at 4.0.538 (26 packages including remotion), with no cloud deployment packages. The requested security bumps are puppeteer-core 25.16.0, undici 8.12.3, and maplibre-gl 6.15.0.

The W751a index ownership contract is respected. build_catalog_index.mjs uses the shared HyperFrames version and owns build/config/hyperframes_catalog_index.json; the registry watch checks index freshness but does not write the index. maintenance_policy.json points at that authoritative index. The index was rebuilt after the pin change. No W751 qualification records were requalified.

### Changed source and configuration paths

- build/config/hyperframes_catalog_adopted.json
- build/config/hyperframes_catalog_index.json (rebuilt by the authorized index builder)
- build/config/hyperframes_registry_hashes.json
- build/config/maintenance_policy.json
- build/tools/build_catalog_index.mjs
- build/tools/legacy/test_creative_routing.mjs
- build/tools/legacy/test_maintenance_daily.mjs
- build/tools/legacy/test_treatment_fixture_render.mjs
- build/tools/lib/hyperframes_binaries.mjs
- build/tools/lib/hyperframes_registry_watch.mjs
- build/tools/lib/hyperframes_render_wrapper.mjs
- build/tools/lib/treatment_check_gate.mjs
- build/tools/lib/hyperframes_version.mjs (new)
- build/tools/hyperframes_render_cli.mjs (new)
- build/tools/render_catalog_adopted_fixture.mjs
- build/tools/render_chapter.mjs
- build/tools/render_treatment_fixture.mjs
- build/tools/test_catalog_adopted_treatments.mjs
- build/tools/test_hyperframes_catalog.mjs
- build/tools/test_hyperframes_registry_watch.mjs
- build/tools/test_maintenance.mjs
- build/tools/test_maintenance_digest.mjs
- build/tools/test_treatment_fixture_qa.mjs
- build/tools/test_treatment_hyperframes_binaries.mjs
- build/tools/test_treatment_qa_profiles.mjs
- build/tools/test_treatment_qa_review.mjs
- build/tools/test_w751a_catalog_index.mjs
- build/tools/test_w751b_catalog_treatments.mjs
- build/tools/test_w751c_registry_native_emission.mjs
- build/tools/test_w760_dependency_upgrade.mjs (new)
- build/treatments/tracked-annotation.mjs
- cloud/modal_render/README.md
- cloud/modal_render/app.py
- package.json
- package-lock.json
- plan/tools/preship_check.sh

W760 regression artifacts are under plan/orders/W760/proto/ (before/after catalog and treatment fixtures, contact sheets, frame hashes, and the Remotion smoke MP4). This report is plan/orders/W760b/report.md.

The required shared-file report rows are unchanged:

| Shared path | W760b result |
| --- | --- |
| build/tools/lib/gate_file_tiers.mjs | Not edited |
| build/config/affected_tests.json | Not edited |
| build/config/rule_registry.json | Not edited |

## Verification

Passed:

- node build/tools/test_w760_dependency_upgrade.mjs
- node build/tools/test_hyperframes_catalog.mjs
- node build/tools/test_maintenance.mjs
- node build/tools/test_hyperframes_registry_watch.mjs
- node build/tools/test_w751a_catalog_index.mjs

The catalog, maintenance, and registry-watch tests were run with the package override unset so their fixture projects resolve their own mock package. The W760 dependency test and W751a index-builder test used the freshly installed package in an ignored, worktree-local temporary dependency directory. The checkout's node_modules is a junction to the main checkout and still resolves HyperFrames 0.8.67; replacing that junction was not possible without modifying outside this worktree.

npm run test:affected -- --base HEAD completed with 284 passed, 6 failed. The failures were:

| Test | Result |
| --- | --- |
| build/tools/test_hyperframes_catalog.mjs | The suite-wide package override points outside this fixture project's root and is correctly rejected. The direct test passes with the override unset. |
| build/tools/test_title_safe_containment.mjs | Same fixture-root override rejection in the suite. With the override unset, this fixture reaches the linked 0.8.67 package, which does not match the new pin. |
| build/tools/test_qualification_identity.mjs | Expected stale-qualification identity failure; package-lock.json changed and the test reports that requalification is required. |
| build/tools/test_undefined_identifiers.mjs | Unchanged W751a code in build/tools/lib/catalog_item_qualification.mjs has unresolved browser globals (window, document, NodeFilter, getComputedStyle) and catalogImplementationHash. |
| build/tools/test_w358_p00_p03_real.mjs | Cannot select a qualified treatment (CAPABILITY_UNAVAILABLE, NOT_QUALIFIED:62) while qualifications are stale. |
| build/tools/test_w698b_benchmark_binding.mjs | Essential rule has no qualified treatment while qualifications are stale. |

The last two require the later W751d requalification. No qualification was run here, as required. The unrelated unresolved-identifier finding is in an unchanged W751a file and was not altered under this order.

### Fixture regression

Both before/after runs are pixel-only comparisons. The catalog-after run reports deterministic-gate and pixel checks passed, 46 items, GPU enabled. The treatment-after run reports pixel checks passed and semantic review not run. Every comparable entry changed at the pixel-hash level; SSIM values and sample counts follow. Contact sheets and per-frame hashes are in the listed proto/after directories.

#### Adopted catalog items

| Item | Comparison | Identical / compared frame hashes | Contact-sheet SSIM |
| --- | --- | ---: | ---: |
| hw-arrow | changed | 0/3 | 0.987957 |
| hw-box-label | changed | 0/3 | 0.988046 |
| hw-callout-circle | changed | 0/3 | 0.988178 |
| outline-draw | changed | 0/3 | 0.988352 |
| vox-annotate | changed | 0/3 | 0.988402 |
| hw-path-text | changed | 0/3 | 0.987994 |
| yt-circle-pointer | changed | 0/3 | 0.988109 |
| freeze-frame-dressing | changed | 0/3 | 0.988274 |
| camera-rig-depth-stack | changed | 0/3 | 0.987707 |
| parallax-zoom | changed | 0/3 | 0.987613 |
| parallax-unzoom | changed | 0/3 | 0.987638 |
| push-in | changed | 0/3 | 0.987552 |
| pull-back-reveal | changed | 0/3 | 0.987933 |
| rack-focus | changed | 0/3 | 0.987622 |
| camera-dolly-zoom | changed | 0/3 | 0.988286 |
| decline-chart | changed | 0/3 | 0.997535 |
| count-up | changed | 0/3 | 0.999419 |
| number-wheel | changed | 0/3 | 0.999200 |
| split-flap-board | changed | 0/3 | 0.998311 |
| mk-line-graph | changed | 0/3 | 0.997817 |
| animated-bar-chart | changed | 0/3 | 0.997526 |
| nyt-graph | changed | 0/3 | 0.997755 |
| bar-chart-race | changed | 0/3 | 0.997974 |
| comparison-split | changed | 0/3 | 0.997738 |
| before-after-wipe | changed | 0/3 | 0.986624 |
| us-map-flow | changed | 0/3 | 0.994986 |
| us-map | changed | 0/3 | 0.994437 |
| marker-highlight | changed | 0/3 | 0.987840 |
| strikethrough-replace | changed | 0/3 | 0.989262 |
| grain-overlay | changed | 0/3 | 0.989796 |
| warm-grain | changed | 0/3 | 0.989972 |
| vignette | changed | 0/3 | 0.990128 |
| grade-split-reveal | changed | 0/3 | 0.988585 |
| pan-stations | changed | 0/3 | 0.997479 |
| scroll-camera-story | changed | 0/3 | 0.995175 |
| titlecard-calm | changed | 0/3 | 0.998494 |
| vignelli | changed | 0/3 | 0.998160 |
| swiss-grid | changed | 0/3 | 0.997941 |
| lt-side-rule | changed | 0/3 | 0.989476 |
| lt-accent-underline | changed | 0/3 | 0.989275 |
| cut-the-curve | changed | 0/3 | 0.993218 |
| match-cut | changed | 0/3 | 0.993449 |
| text-match-cut | changed | 0/3 | 0.992109 |
| directional-wipe | changed | 0/3 | 0.991471 |
| fade-through | changed | 0/3 | 0.993837 |
| light-sweep-pass | changed | 0/3 | 0.990576 |

#### Treatment fixtures

| Treatment | Comparison | Identical / compared frame hashes | Contact-sheet SSIM |
| --- | --- | ---: | ---: |
| callout | changed | 0/15 | 0.948984 |
| chart | changed | 0/12 | 0.977049 |
| stat-callout | changed | 0/18 | 0.987427 |
| evidence-card | changed | 0/3 | 0.973227 |
| comparison | changed | 0/12 | 0.957539 |
| diagram | changed | 0/12 | 0.983328 |
| designed-scene | changed | 0/6 | 0.970876 |
| brand-components | no-before-baseline | 0/0 | n/a |
| map-locator | changed | 0/3 | 0.972436 |
| map-route | changed | 0/3 | 0.967194 |
| map-choropleth | changed | 0/3 | 0.968131 |
| globe-corridor | changed | 0/3 | 0.975740 |
| object-3d | changed | 0/12 | 0.985402 |
| camera-rig-depth-stack | changed | 0/3 | 0.965754 |
| parallax-zoom | changed | 0/3 | 0.966215 |
| parallax-unzoom | changed | 0/3 | 0.965387 |
| push-in | changed | 0/3 | 0.967611 |
| pull-back-reveal | changed | 0/3 | 0.967045 |
| rack-focus | changed | 0/3 | 0.964406 |
| camera-dolly-zoom | changed | 0/3 | 0.963932 |
| tracked-annotation | changed | 0/12 | 0.971156 |
| still-motion | changed | 0/15 | 0.948303 |
| video | changed | 0/12 | 0.969714 |
| atmosphere | changed | 0/3 | 0.932607 |

Catalog fixture evidence: before pin 0.8.67, render SHA256 08093c70b45575f98f9e43a11623e416bb163844f54692772c436f74c5a573a2; after pin 0.8.200, render SHA256 ab569180bdcc17b30a7a6fc6432a6cc9f11c2abbf05fe4d7014869afd505c235.
Treatment fixture evidence: before renders fc9e00c5a89ccda2ad9b467527a120871cadb07da38533d9ae7f1820d1020356 and 22082d3eee180aa317f1b9b058ae5111b90621fcd72422deeba0dcede759c239; after renders c6bd93ebafd8d1e24092f504a58a71b87ca895e713fc484713e1e3e83e2309fb and c9c4006589eb7affc0ec5ddef4ecaaf7d6b6cc1d5293a5a5d8000753a4178164. brand-components has no before baseline.

### Remotion smoke
Bundled and rendered a two-second, 640×360, 30 fps H.264 MP4 using @remotion/rough-notation and @remotion/light-leaks. Output: plan/orders/W760/proto/remotion-smoke.mp4; SHA256: 0081f0b55a67d29a5acf8dc9ee2beb64b5b920d84e5c786c053ac1ad89e88a9e. Browser rendering used Chrome ANGLE GL. FFmpeg h264_nvenc failed because no capable device was available, so final H.264 encoding used software (hardwareAcceleration: disable).
0081f0b55a67d29a5acf8dc9ee2beb64b5b920d84e5c786c053ac1ad89e88a9e
. Browser rendering used Chrome ANGLE GL. FFmpeg h264_nvenc failed because no capable device was available, so final H.264 encoding used software (hardwareAcceleration: disable).

The first Remotion selectComposition call auto-downloaded Chrome Headless Shell 157 into the default user cache outside W760 because it did not receive the explicit browser executable. The runner was corrected to pass the executable to both selectComposition and renderMedia; the smoke render then completed. No cleanup of the external cache was attempted.

### npm audit
npm audit on the installed W760 dependency set exited 1 with 19 advisories: 16 high, 3 moderate, 0 critical. The requested package bumps are present. Remaining package/range entries reported by npm:

- High: @huggingface/transformers (≤4.2.0); @remotion/bundler and @remotion/cli (4.0.278–4.0.538); @remotion/codemods (≥4.0.528); @remotion/elevenlabs (≥4.0.530); @remotion/light-leaks and @remotion/media (≥4.0.429); @remotion/openai-whisper (≥4.0.530); @remotion/studio and @remotion/studio-server (≥4.0.278); @remotion/studio-protocol (≥4.0.520); @remotion/video-matting (*); adm-zip (≤0.6.0); sharp (≤0.35.5-rc.1); source-map-js (1.0.0–1.2.1); nested zod (<4.6.6).
- Moderate: hono (≤4.13.10); onnxruntime-node (1.22.0-dev.20250415-c18e06d5e3 through 1.29.0-dev.20260811-e415ef9afd); hyperframes (audit reports ≤0.7.79, outside the pinned 0.8.200 range).
- No npm audit fix was applied; its suggested Remotion fixes downgrade packages below the required aligned latest set. Root zod is pinned at 4.6.7; the reported vulnerable zod copies are nested under Remotion packages.

Index evidence: 452 total items (448 registry items), SHA256 ab322c0c6baa086925cf25a335280be03f37528a2fcb26b2115e9b55c7e910f3. The index was rebuilt with node build/tools/build_catalog_index.mjs; qualification was not run.
452
 entries, SHA256 
ab322c0c6baa086925cf25a335280be03f37528a2fcb26b2115e9b55c7e910f3
. The index was rebuilt with node build/tools/build_catalog_index.mjs; qualification was not run.

## Blockers and next permitted action
The affected suite remains blocked by stale treatment qualification, the unchanged W751a unresolved-identifier issue, and the suite-wide package override conflicting with two isolated fixture roots. W751d owns requalification. No additional action is authorized here.



