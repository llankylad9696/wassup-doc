# W771 report

## Execution

- Order: W771; worktree HEAD `6588b0ea4b19303ef3dcc69958e1b4f923ae4458`.
- Authority: user approval statement in the order; Opus design, Luna implementation lane; Codex execution host.
- Requested model/effort: `gpt-6-luna` / `xhigh`. Returned model, request/response IDs, and token usage were unavailable from this execution host.
- Protocol: local worktree execution; no live catalog requalification, provider call, or network request was made. Poster fetch behavior was checked with mocked responses.
- Completion: implementation and local fixture evidence are ready for director review. No commit was made.

## Implemented

- Added shape-aware catalog mounting: comment-stripped `data-composition-id` items mount as sub-compositions with their own ID, source, dimensions, duration, and variable values; snippets inline their markup, style, script, local GSAP, paused root timeline, and `Timeline integration:` recipe.
- Added ordered ground selection from declared canvas tokens, cached official poster edge colour, then the shipped light/dark ground inferred from ink. Intake poster caching is bounded by the existing small-asset class and size budgets; poster failures remain nonfatal.
- Bound role-content variables through `data-variable-values`, retaining style/timing defaults. Qualification preserves baked copy as shipped and no longer wraps it or replaces it with synthetic `FIXTURE` text.
- Added X1/X6/X7/X8 mechanical evidence, four-point sampling across the item duration, HyperFrames lint/check evidence, independent GPU render hashes for F5, N3/N4/N5/N6 stillness evidence, contact sheets, and routed F1/F3/F4 review. An unavailable visual route returns `UNREVIEWED` from `qualifyCatalogItem`; only current PASS remains selectable.
- Added the mount/review modules to the catalog qualifier identity and added three local fixtures with real GPU frame sheets.

## Changed paths

- `build/tools/build_catalog_index.mjs`
- `build/tools/lib/catalog_item_qualification.mjs`
- `build/tools/lib/catalog_qualification_identity.mjs`
- `build/tools/lib/hyperframes_catalog.mjs`
- New: `build/tools/lib/catalog_mount_harness.mjs`
- New: `build/tools/lib/catalog_visual_review.mjs`
- New: `build/tools/test_w771_catalog_harness.mjs`
- New fixtures: `build/tools/fixtures/w771/`
- Render evidence: `plan/orders/W771/proto/`
- This report: `plan/orders/W771/report.md`

## Validation

- Syntax checks for all changed JavaScript modules: PASS.
- `node build/tools/test_w771_catalog_harness.mjs`: PASS (exit 0). It rendered the block and both snippets with GPU; the recipe snippet changes across frames; the calm static frame PSNR and synthetic N4 PSNR were both `99.99 dB`; mocked poster success/failure, UNREVIEWED review, and expected F5 failure were verified. The shell took several minutes to drain after the PASS output.
- `node build/tools/test_hyperframes_catalog.mjs`: PASS.
- `node build/tools/test_w751b_catalog_treatments.mjs`: PASS.
- `node build/tools/test_w751a_catalog_index.mjs`: PASS in the affected suite.
- `git diff --check`: PASS.
- `npm.cmd run test:affected -- --base HEAD`: 273 passed, 5 failed. The five failures were:
  - `build/tools/test_qualification_identity.mjs`: committed treatment qualifications are stale. W771 explicitly defers live requalification to the director in main.
  - `build/tools/test_w358_p00_p03_real.mjs` and `build/tools/test_w698b_benchmark_binding.mjs`: no current qualified catalog treatments. These also require the deferred director requalification.
  - `build/tools/test_w751a_catalog_qualification.mjs`: expects baked text to be wrapped as `data-hf-slot="text:text-001"`, which W771 removes by design. It fails before the test's full-catalog assertion.
  - `build/tools/test_w751d_catalog_classes.mjs`: expects a full document without `data-composition-id` to mount as a sub-composition, contrary to the official shape rule.
- The affected suite reported `test_p_supervisor.mjs` as load-sensitive: it failed in the pool and passed on its solo rerun.
- The affected-suite run preceded the last test-only additions for N4 PSNR and mocked poster intake; implementation files were unchanged afterward, and the focused W771 harness was rerun on the final test file.

## Render evidence

Frame sheets are in `plan/orders/W771/proto/`:

| Fixture | SHA-256 |
| --- | --- |
| `w771-block.jpg` | `4430615313f58c069f78ed9cd0cd5fa2083b9ca8ffe1519c434a6c4b86874dcd` |
| `w771-recipe-snippet.jpg` | `6811fcc1b5fda6e74f255073e36c072777ea748c39bc70ea1749282140e9019d` |
| `w771-static-snippet.jpg` | `2a6d44433179607b34cd3dc62efe1b6951c80d802788a7df5093b2c073281926` |

## Scope notes and blockers

- `build/tools/qualify_catalog_items.mjs` is outside the ordered file list and still coerces any persisted status other than PASS to FAIL. The qualification function records `UNREVIEWED` in its result and review evidence; the wrapper keeps it nonselectable but does not preserve that top-level status.
- Harness runs produced untracked `build/qualification/catalog_items/contact_sheets/w771-random.jpg` and Chromium's `debug.log`. Cleanup was attempted with worktree-local `Remove-Item`; automatic approval review rejected both deletions as blocked by policy. They remain outside the ordered file list and should be removed by an authorized cleanup route.
- Protected shared files `build/tools/lib/gate_file_tiers.mjs`, `build/config/affected_tests.json`, and `build/config/rule_registry.json` were not edited.

## Next permitted action

Collect this worktree in main, have the director requalify the live catalog there, then update the legacy assertions that encode the superseded mount and baked-text behavior. Preserve the UNREVIEWED status through the catalog qualification writer in a separately authorized file scope.
