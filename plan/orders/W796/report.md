# W796 implementation report

Date: 2026-10-28  
Worktree: `.worktrees/W796`  
Status: implementation and focused acceptance tests complete; full affected suite and protected requalification remain pending.

## Implemented

- Generated chapter audio elements now have stable unique IDs. The chapter mix element also binds its mix hash and receipt hash. P11 checks the rendered audio stream against that bound receipt, decodes it with the pinned FFmpeg, and records stream count, duration, mean dB and peak dB. Missing, short, undecodable or unexpectedly silent audio fails closed.
- `media_treatment_grading.mjs` queries the pinned CLI's capabilities, rejects undocumented control keys, invokes `media-treatment --grading … --dry-run --json`, requires a clean lint result, and caches the normalized `data-color-grading` attribute by look and CLI version. `media_treatment_looks.json` records each source CSS mapping and its closest documented controls. All five treatments now put grades and effects on real media through that attribute; CSS filters remain only on non-media layers.
- Rack focus uses the CLI's documented animatable `effects.blur` control and `--hf-color-grading-blur` timeline property. Its original camera-amplitude relation is retained: the default eleven-pixel source blur maps to the CLI-recommended 0.45, then scales linearly within the documented zero-to-one range. This is a calibrated approximation; the CLI does not document a direct CSS-pixel conversion.
- P11 runs `doctor --json` through `withHyperframesBinaryEnv`, requires Chrome/browser, FFmpeg, FFprobe and disk checks, records optional failures, and reuses a passing result by CLI version, binary paths and hardware posture.
- The render wrapper classifies JSON and stderr into readiness-timeout, browser-start, GPU, encoder, disk, lint, check, runtime or unknown, with redacted diagnostic tails. Its retry helper permits one non-identical readiness or browser-start retry and refuses identical-failure retries. P11 records typed causes.
- HyperFrames-integrating source files and fixtures carry `UPSTREAM-DOCS` citations. The W796 fixture test checks stable audio IDs, decoded-audio failure cases, documented grading controls and lint, treatment media-filter removal, typed failures, retry bounds and required/optional doctor checks.

Look mappings that cannot exactly preserve CSS semantics are recorded in the look config: hue rotation uses the nearest cool temperature/tint adjustment; partial grayscale and sepia use the nearest warm, desaturated adjustment. These are explicit approximations, not pixel-identical translations.

## Two-second GPU render evidence

Command path: `renderHyperFramesGpu` from `build/tools/lib/hyperframes_render_wrapper.mjs`, with `root: process.cwd()`, graded and ungraded projects under `build/runtime/w796-render-proof`, `fps: 30`, `quality: "draft"`, and `timeoutMs: 240000`. The wrapper invoked HyperFrames with `--browser-gpu --gpu`. The graded project used the normalized `catalog:match-shot-brightness` look (exposure `-0.69`) on a real PNG `<img>`; both projects included a two-second synthetic WAV track. The projects and outputs were removed after probing.

| Output | Wrapper result | Frame SHA-256 at one second | ffprobe |
| --- | --- | --- | --- |
| Graded | `gpu: true`, `browserGpu: true`, 12.416 s, 61,721 bytes | `e6463f2311a3b5c75105b7824fb2089c52299ad22c25da85eb2fba5065cda14a` | H.264 video, 2.000 s; AAC audio, 48,000 Hz, two channels, 2.000 s; format 2.000 s |
| Ungraded | `gpu: true`, `browserGpu: true`, 10.825 s, 63,334 bytes | `9e9fc1e3e5d62b491eba4a98b3bb0f205751cb3671ecd15a3665e09148f27216` | H.264 video, 2.000 s; AAC audio, 48,000 Hz, two channels, 2.000 s; format 2.000 s |

The frame hashes differ and both outputs contain audio. The synthetic image and tone, two projects and MP4s were transient test data; none remain in the worktree.

## Tests

All eight W796 acceptance commands pass on the final code:

- `node build/tools/test_w796_render_contract.mjs`
- `node build/tools/test_chapter_audio_master.mjs`
- `node build/tools/test_p07_p11_pipeline.mjs`
- `node build/tools/test_p11_render_route.mjs`
- `node build/tools/test_catalog_adopted_treatments.mjs`
- `node build/tools/test_treatment_callout.mjs`
- `node build/tools/test_image_treatment.mjs`
- `node build/tools/test_upstream_conformance.mjs` — 97 integration files checked; 73/73 uncited-baseline items remain.

Also passed after restoring the unchanged failure policy: `node build/tools/test_failure_policy.mjs`, `node build/tools/test_p_supervisor.mjs`, and `node build/tools/test_stage_input_fingerprint.mjs`. JavaScript syntax, the two changed JSON documents, and `git diff --check` passed before the final rack-focus mapping adjustment; the focused W796, catalog-treatment and upstream-conformance tests passed after that adjustment.

`npm.cmd run test:affected -- --base HEAD` completed with exit 1: **285 passed, 11 failed**. The named failures were:

| Test | Finding |
| --- | --- |
| `test_camera_parameters.mjs` | Its rack-focus assertion still parses pixel-valued `blur(...)` keyframes. W796 now emits the documented media grading variable; this test needs an upstream-conformant assertion. |
| `test_qualification_identity.mjs` | Treatment renderer changes invalidate the protected qualification identity. This order does not authorize re-pinning it. |
| `test_render_reuse_ledger.mjs` | Two injected P11 cases lack the current chapter `manifest.json` mix receipt and correctly fail closed. |
| `test_still_motion.mjs` | Environment blocker: `PYTHON_OPENCV_MISSING`. |
| `test_treatment_ranking.mjs` | Its fixture profile lookups return no configured rules and the candidate set has no qualified treatments. |
| `test_w358_p00_p03_real.mjs` | P03 reports `CAPABILITY_UNAVAILABLE`; all 62 current treatment candidates are not qualified. |
| `test_w365_audio_render.mjs` | Its injected chapter fixture lacks the bound mix receipt. |
| `test_w466_p11_p12_contracts.mjs` | Its fractional-frame chapter fixture lacks the bound mix receipt. |
| `test_w473_unit_reuse.mjs` | Its P11 unit fixture lacks the bound mix receipt. |
| `test_w753e_collection.mjs` | Its source assertion requires the removed CSS media-grade helper. |
| `test_w769_remotion_catalog.mjs` | The worker timed out (`ETIMEDOUT`). |

`test_rule_registry.mjs` was separately observed failing because the new, still-untracked look config has no `configCoverage`, gate tier or governance rule. It was not selected by the final affected run because the unchanged `affected_tests.json` does not see untracked paths. The shared map and registry were not edited under this order.

## Strict-schema boundary for failure policy

The W796 request names `build/config/failure_policy.json` for per-cause retry eligibility, but its current schema at `build/schemas/failure_policy.schema.json` has root `additionalProperties: false`. Adding a W796 policy object and citation field made `test_failure_policy.mjs` reject the config and made the supervisor classify an infrastructure failure as unknown. I reverted those invalid fields; the policy file is unchanged from HEAD and its existing tests pass. The bounded cause-specific retry is currently enforced in the render wrapper and P11, but is **not** represented in `failure_policy.json`.

To finish that part safely, a follow-up order must authorize the schema and `build/tools/lib/failure_policy.mjs` changes as well as the config and governance updates. No validator was weakened here.

## Proposed shared-file rows (not applied)

### `build/config/affected_tests.json`

| Path row | Tests |
| --- | --- |
| `build/tools/lib/hyperframes_preflight.mjs` | `test_w796_render_contract.mjs`, `test_p11_render_route.mjs` |
| `build/tools/lib/media_treatment_grading.mjs` | `test_w796_render_contract.mjs`, `test_catalog_adopted_treatments.mjs`, `test_treatment_callout.mjs`, `test_image_treatment.mjs` |
| `build/config/media_treatment_looks.json` | `test_w796_render_contract.mjs`, `test_catalog_adopted_treatments.mjs`, `test_treatment_callout.mjs`, `test_image_treatment.mjs` |
| `build/tools/lib/p_render_adapters.mjs` | `test_w796_render_contract.mjs`, `test_chapter_audio_master.mjs`, `test_p07_p11_pipeline.mjs`, `test_p11_render_route.mjs` |
| `build/tools/p11_render_chapters.mjs` | `test_w796_render_contract.mjs`, `test_chapter_audio_master.mjs`, `test_p07_p11_pipeline.mjs`, `test_p11_render_route.mjs` |
| `build/tools/lib/hyperframes_render_wrapper.mjs` | `test_w796_render_contract.mjs`, `test_p11_render_route.mjs` |
| `build/treatments/atmosphere.mjs` | `test_w796_render_contract.mjs` |
| `build/treatments/callout.mjs` | `test_w796_render_contract.mjs`, `test_treatment_callout.mjs` |
| `build/treatments/catalog_adopted.mjs` | `test_w796_render_contract.mjs`, `test_catalog_adopted_treatments.mjs`, `test_camera_parameters.mjs`, `test_w753e_collection.mjs` |
| `build/treatments/stat-callout.mjs` | `test_w796_render_contract.mjs` |
| `build/treatments/still-motion.mjs` | `test_w796_render_contract.mjs`, `test_still_motion.mjs` |
| `build/tools/fixtures/w796/**` | `test_w796_render_contract.mjs` |
| `build/tools/test_w796_render_contract.mjs` | `test_w796_render_contract.mjs` |

The existing rows for `p_render_adapters.mjs`, `p11_render_chapters.mjs`, `hyperframes_render_wrapper.mjs`, and the already-registered catalog/P11 tests should be extended, not duplicated.

### `build/tools/lib/gate_file_tiers.mjs`

Proposed `GATE_FILES_HARDCODED` additions: `build/config/media_treatment_looks.json`, `build/tools/lib/hyperframes_preflight.mjs`, `build/tools/lib/media_treatment_grading.mjs`, `build/tools/test_w796_render_contract.mjs`, `build/tools/test_chapter_audio_master.mjs`, `build/tools/test_treatment_callout.mjs`, `build/treatments/atmosphere.mjs`, `build/treatments/callout.mjs`, `build/treatments/stat-callout.mjs`, and `build/treatments/still-motion.mjs`.

Proposed `GATE_FILES_AUTO` additions for captured test data: `build/tools/fixtures/w796/doctor.json`, `build/tools/fixtures/w796/media_treatment_dry_run.json`, and `build/tools/fixtures/w796/cli_failure_fixtures.json`. Existing classifications for `hyperframes_render_wrapper.mjs`, `catalog_adopted.mjs`, `test_catalog_adopted_treatments.mjs`, `test_image_treatment.mjs`, `test_upstream_conformance.mjs`, `p_render_adapters.mjs`, P11 and their already-listed tests remain unchanged.

### `build/config/rule_registry.json`

These are proposed entries. The typed-failure entry stays partial until the schema-authorized retry policy is added.

| ID | Statement | Enforcement | Status |
| --- | --- | --- | --- |
| `chapter-audio-id-and-identity` | Every generated audio element has a unique stable ID; P11 records decoded output identity bound to the current mix receipt and fails closed on missing, short or unexpectedly silent audio. | Validator `p_render_adapters.mjs:assertAudioIds`; validator `p11_render_chapters.mjs:validateDecodedAudioIdentity`; test `test_w796_render_contract.mjs:validateDecodedAudioIdentity`. | `enforced` |
| `media-grading-via-media-treatment` | Every grade, blur, vignette or grain applied to an image or video uses a pinned-CLI-normalized documented grading attribute; treatment output has no CSS media filter. | Validator `media_treatment_grading.mjs:normalizeMediaTreatmentLooks`; treatment `catalog_adopted.mjs:--hf-color-grading-blur`; test `test_w796_render_contract.mjs:validateLookAgainstCapabilities`. | `enforced` |
| `hyperframes-typed-failure` | Render failures preserve a typed, redacted CLI cause; only one non-identical readiness/browser-start failure may retry. | Validator `hyperframes_render_wrapper.mjs:classifyHyperFramesFailure`; test `test_w796_render_contract.mjs:the identical failure is not retried`. The config retry table is blocked by the strict schema boundary above. | `partial` |
| `hyperframes-preflight` | P11 requires current browser, FFmpeg, FFprobe and disk doctor checks, records optional findings, and reuses passing evidence only for the same CLI/binary/hardware identity. | Validator `hyperframes_preflight.mjs:requireHyperFramesPreflight`; test `test_w796_render_contract.mjs:optional doctor failures do not fail required render prerequisites`. | `enforced` |
| `config-governance-media-treatment-looks` | The static media-look mapping config is registered in exactly one gate tier and follows its authorized update route. | Gate `gate_file_tiers.mjs:GATE_FILES_HARDCODED`; test `test_rule_registry.mjs:assertConfigTierCoverage`; config coverage row `media_treatment_looks.json/HARDCODED`. | `enforced` |

## Licence and data boundary

W795 facts record the pinned public CLI as Apache-2.0 and distinguish that grant from the copied desktop app, whose source/media are not licensed for copying (`plan/orders/W795/facts.md:9,177-179`). This change uses the pinned CLI and its published docs; it copies no desktop-app code or lesson assets. Stored fixtures are JSON CLI outputs only. The render proof used generated test-pattern pixels and a generated tone, then removed the transient image, audio, projects and MP4s. No episode media, credentials, account values, network uploads, platform publication or git push were involved.
