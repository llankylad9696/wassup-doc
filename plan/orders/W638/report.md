# W638 Part 1 report

Implementation followed steps 1–5 in `plan/orders/W638/W638.opus.md`. Part 2 was not implemented. The new pair resolver extracts candidate dates from cited source pages, selects the earliest/latest qualifying images, checks rights and visual compatibility, downloads to transient storage, and produces deterministic pair/viewpoint identifiers. P04 data-value routing/sealing, P06 inventory handling, and P10 designed-asset materialization are wired for `paired-media` values. Both treatments were checked with their renderer validators.

## Acceptance commands

- `node build/tools/test_source_page_pairs.mjs` — PASS (offline fixtures, routing/sealing, both treatment parameter and renderer validations).
- `node build/tools/test_designed_assets.mjs` — PASS.
- `node build/tools/test_w358_p04_p06_real.mjs` — PASS.
- `node build/tools/test_p04_discovery_routing.mjs` — PASS.
- `node build/tools/test_rule_registry.mjs` — PASS.
- `node build/tools/test_architecture_regressions.mjs` — PASS.
- `node build/tools/test_qualification_identity.mjs` — PASS.
- `npm run test:affected` — FAIL in this PowerShell environment because `npm.ps1` is blocked by execution policy. Equivalent `npm.cmd run test:affected` was run.
- `npm.cmd run test:affected` — FAIL, 342 passed and 4 failed. Failed tests: `build/tools/test_audio_timeline.mjs` (assertion expected zero, received null); `build/tools/test_storyboard_variety.mjs`; `build/tools/test_title_safe_containment.mjs` (HyperFrames package is not pinned to 0.8.67); and `build/tools/test_treatment_registry.mjs` (missing `node_modules/maplibre-gl/dist/maplibre-gl.mjs`). The aggregate run also reported incomplete trace metadata for `test_flash_detection.mjs`, `test_p_stage_trace_paths_only.mjs`, and `test_resume_anytime.mjs`; those tests passed in the run. A prior run hit `EPERM` writing default canonical test traces under `.git`; the final aggregate run used the supported local `.tmp` cache/trace roots.
- `git diff --check` — PASS.

## Diff stat

`git diff --stat` (tracked files):

```text
build/config/data_source_registry.json      |  1 +
build/config/image_treatment_policy.json    |  6 +++
build/config/rule_registry.json             | 13 ++++++
build/schemas/DataValueSetV1.schema.json    | 72 ++++++++++++++++++++---------
build/tools/lib/data_source_router.mjs      |  5 +-
build/tools/lib/gate_file_tiers.mjs         |  2 +
build/tools/lib/inventory_summary.mjs       |  5 ++
build/tools/lib/p_data_values.mjs           | 25 +++++++++-
build/tools/lib/p_designed_assets.mjs       | 23 +++++++++
build/tools/lib/providers/web_discovery.mjs |  2 +-
10 files changed, 126 insertions(+), 28 deletions(-)
```

The diff stat omits the two new untracked files: `build/tools/lib/source_page_pairs.mjs` and `build/tools/test_source_page_pairs.mjs`.
