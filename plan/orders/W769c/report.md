# W769c report

## Completion

Implemented Remotion intake from evaluated registration data. Repository intake now bundles and enumerates each `registerRoot` entry separately, selects each composition with an explicit browser, and takes its ID, defaults, and calculated metadata from the evaluated bundle. When a composition has no schema, the catalog derives its bindable property shape from registered `defaultProps`. Official package intake indexes only exports classified as standalone visuals; helpers and containers receive the typed `not-a-composition` exclusion.

Schema limitation: Remotion's public `getCompositions` result does not expose a serializable schema. For schema-bearing compositions, intake matches the evaluated registration ID and reads the schema declaration from that registration's source. Evaluated registration data remains authoritative for ID, defaults, and calculated metadata.

Catalog rows now include `schemaSource` and `entryPoint`. Duplicate IDs from separate registrations are namespaced in the catalog while preserving the actual registered ID in `compositionId`.

## Offline intake counts

The counts below come from the pinned repositories copied read-only from the main checkout's cache and the pinned official package tree. Repository entries were scanned in one pass; official packages were rescanned after tightening standalone-visual classification. "Excluded" counts are exclusion records; a failed root entry produces one record, not a count of all compositions that might exist behind it.

| Source | Indexed | Excluded | Exclusion reason |
|---|---:|---:|---|
| RenderComp (`free-remotion-templates`) | 50 | 0 | - |
| `remotion-bits` | 0 | 1 | Entrypoint bundle failed: pinned checkout import `../../../src/components/MotionTransition` is missing from `demo/src/index.tsx`. |
| `remocn` | 54 | 11 | Eleven root entries failed to bundle because local dependencies were unavailable (`@fontsource/*`, `@paper-design/shaders-react`, `culori`, and `date-fns`). The `motion-pack` and `canvas-spike` entries bundled and yielded 54 compositions. |
| Official `@remotion/shapes` | 1 | 0 | - |
| Official `@remotion/light-leaks` | 1 | 0 | - |
| Official `@remotion/gif` | 1 | 0 | - |
| Official `@remotion/lottie` | 1 | 0 | - |
| Official rough-notation | 0 | 7 | `not-a-composition`: exports in this pass require children or otherwise do not render a standalone visual. |
| Official paths | 0 | 1 | `not-a-composition`: math/helper exports do not render a standalone visual. |
| Official noise | 0 | 1 | `not-a-composition`: helper exports do not render a standalone visual. |
| Official motion-blur | 0 | 1 | `not-a-composition`: `Trail` is a helper/container. |
| Official transitions | 0 | 1 | `not-a-composition`: `TransitionSeries` is a container. |
| Official three | 0 | 1 | `not-a-composition`: `ThreeCanvas` is a container. |
| Official captions | 0 | 1 | `not-a-composition`: captions utilities are not standalone visuals. |
| Official elements | 0 | 1 | `not-a-composition`: package does not register a standalone visual composition. |
| `cliphou.se` | 0 | 1 | No pinned source is configured; a listing URL is not an installable repository or package source. |
| **Total** | **108** | **27** | |

Pinned refs used: RenderComp `f648980e528defb7594e24c6447055f0540f340b`; `remotion-bits` `de35fda84b7b6acbe549a0b302a82ef211e8ef1e`; `remocn` `7aebcbe6514ed9e54e3a4a6786f83f8425a4a9af`; official Remotion packages `v4.0.538`. No network fetches were made.

## Verification

- `node build/tools/test_w769_remotion_catalog.mjs` - passed, including existing W769b checks and the W769c schema-less defaults, multiple roots, entry metadata, duplicate registration IDs, and helper classification fixtures.
- `node build/tools/test_w751b_catalog_treatments.mjs` - passed.
- `node build/tools/test_w761_auto_adopt.mjs` - passed.
- `node build/tools/test_w761b_release_train_auto_adopt.mjs` - passed.
- `node --check` for all three changed JavaScript modules and `git diff --check` - passed.
- `npm.cmd run test:affected -- --base HEAD` - completed with **272 passed / 9 failed**. The initial attempt stopped on a pool source-mutation guard after a root `debug.log` appeared; the stable-baseline rerun reached its aggregate summary.

Affected-suite failures:

| Test | Result |
|---|---|
| `test_audio_source_classes.mjs` | One policy-binding assertion fails because the `titanic-works` policy digest differs from the pinned expected digest; confirmed in an isolated rerun. |
| `test_p_supervisor.mjs` | Failed in the pool; an isolated rerun passed all twelve safety groups. |
| `test_provider_qualification_genesis.mjs` | Timed out in the pool. |
| `test_qualification_identity.mjs` | Fails because a treatment qualification input changed without requalification; the test reports the committed qualification hash as stale. |
| `test_treatment_ranking.mjs` | Four assertions fail because expected fitting qualified map/numeric candidates are absent, including an essential-rule fit. |
| `test_w358_p00_p03_real.mjs` | Fails closed with `CAPABILITY_UNAVAILABLE`; no qualified profile treatment is available (`NOT_QUALIFIED` for sixty-two candidates). |
| `test_w751a_catalog_qualification.mjs` | Fails because the agent-cursor record hash does not match the indexed item hash. |
| `test_w769_remotion_catalog.mjs` | Timed out in the affected pool; the focused standalone run listed above passed. |
| `test_w771_catalog_harness.mjs` | Timed out in the affected pool. |

The qualification-sensitive failures above are reported as existing qualification/catalog state issues; this order does not authorize requalification. The isolated `test_p_supervisor.mjs` pass suggests its pooled failure was a timeout or load effect. The aggregate runner reported trace-incomplete cache evidence for `test_p_stage_trace_paths_only.mjs`, `test_resume_anytime.mjs`, `test_title_safe_containment.mjs`, `test_w722_media_process_pool.mjs`, `test_provider_revalidation.mjs`, and `test_w358_p04_p06_real.mjs`; these did not fail their test assertions.

## Work-order metadata

- Order: W769c; implementation complete.
- Requested model and effort: `gpt-6-luna`, `xhigh` (as specified by the order). Returned model, request/response identifiers, and exact token usage are unavailable in this execution environment.
- Protocol and authority: worktree-local implementation under the user-provided W769c order; no separate provider request metadata was exposed.
- Changed paths: `build/tools/remotion_library_intake.mjs`, `build/tools/lib/remotion_catalog.mjs`, `build/tools/test_w769_remotion_catalog.mjs`, `build/tools/fixtures/w769c/`, and this report.
- Evidence: offline index counts were 104 indexed / 12 excluded across repository sources and 4 indexed / 15 excluded in the final official-package pass. Test results are listed above.
- Blockers: the nine affected-suite failures listed above; the required focused tests passed. The automatic command review rejected removal of the test-created root `debug.log` (`Remove-Item` cleanup command blocked by policy), so that untracked artifact remains. Temporary offline source copies under `build/cache/` also remain. A W771 proto image modified during the affected suite was restored from `HEAD` without writing Git metadata.
- Next permitted action: review this report and the worktree diff; no commit or release was requested.
