# W771b report

## Implementation

- The mount harness now uses a scene's composition ID for the host and timeline identity, clones only a declared `<template>`, recognizes seekable CSS keyframes and `hf-seek` adapters, and honors the item's own canvas/ground token.
- The qualifier no longer invents generic data slots from shipped arrays or scripts. It serves only declared local assets through a bounded in-memory shim, including same-origin loopback fetches, while remote requests remain blocked.
- Generic catalog emission localizes static and dynamic imports in inline module scripts and import maps with the same pinned-version and license evidence used for `.js` files. The Google Fonts `@import` parser preserves semicolons inside quoted URLs.
- Visual-review evidence now records attachment dimensions, byte sizes, retries, majority, and tie-break details. The regression verifies that an unavailable Claude bridge remains `UNREVIEWED` with its typed cause.
- W771 proto contact sheets are written under the test's temporary directory. The 20 sample sheets used below are preserved under ignored `build/runtime/w771-evidence/`.

## Sample qualification

The copied sample contained all 20 requested IDs. The latest machine qualification recorded 11 raw `FAIL` results and 9 `UNREVIEWED` results; raw HyperFrames preflight/check failures are not treated as catalog F/X verdicts. The pinned Gemini visual reviewer could not authenticate (`GEMINI_API_KEY` missing), so items without a direct criterion defect remain unreviewed. Four rows have direct source/frame evidence for a named criterion.

| Item | Status / criterion | Evidence | Contact sheet |
| --- | --- | --- | --- |
| `agent-cursor` | **FAIL — F3** | Correct scene host/composition identity and template mount; all four rendered frames are blank. The cloned item template's subject never appears. | `build/runtime/w771-evidence/agent-cursor.jpg` |
| `caption-clip-wipe` | **FAIL — F3** | Correct subcomposition host ID. The shipped file contains its own `WORDS` timing array, so no external transcript input is required; all four mounted frames are blank. | `build/runtime/w771-evidence/caption-clip-wipe.jpg` |
| `caption-blend-difference` | **FAIL — X6** | The installed file is CSS plus explanatory comments/examples and has no live markup after comments/styles/scripts are removed. The registry row does not declare an attachment contract or supply a host caption. | `build/runtime/w771-evidence/caption-blend-difference.jpg` |
| `caption-emoji-pop` | **FAIL — F3** | Offline render is blank because the item fetches `caption-overrides.json`, but that file is absent from the copied cache and its asset manifest. The local shim regression serves a declared JSON file; it correctly does not invent or fetch this undeclared dependency. | `build/runtime/w771-evidence/caption-emoji-pop.jpg` |
| `canopy-part-title` | **UNREVIEWED — F1/F3/F4 pending** | The copied cache still contains an inline Three.js import from jsDelivr and fails CSP before rendering. Inline-module localization is covered by the new emitter regression, but this cache was emitted with the prior localizer and was not re-emitted in this lane; therefore this is not an item verdict. | `build/runtime/w771-evidence/canopy-part-title.jpg` |
| `app-showcase` | **UNREVIEWED — F1/F3/F4 pending** | Pre-render CSS parsing fails in the copied emitted stylesheet at the Google Fonts weight separator (`Unknown word 500`). The quote-aware URL parser is regression-tested; the copied cache still contains the older malformed output. | `build/runtime/w771-evidence/app-showcase.jpg` |
| `avatar-group-hover` | **UNREVIEWED — F1/F3/F4 pending** | The former `catalog-slot-contract-failed` false positive is gone: shipped script/array data is no longer treated as a generic slot. The rendered sheet is nonblank; HyperFrames could not record its check report because writing the user cache returned `EPERM`, and visual review credentials are unavailable. | `build/runtime/w771-evidence/avatar-group-hover.jpg` |
| `aurora` | **UNREVIEWED — F1/F3/F4 pending; X1 passes** | Motion is supplied by CSS keyframes, which HyperFrames seeks; the harness now recognizes this instead of reporting a missing timeline. Rendered frames are nonblank. No pinned visual-review vote was available. | `build/runtime/w771-evidence/aurora.jpg` |
| `animated-bar-chart` | **UNREVIEWED — F1/F4 pending** | The contact sheet shows the chart and its shipped static `+42%` header. The recipe animates bars/path through 1.2 seconds; the sampled later frames show the settled chart, with no promised per-bar callout found in the item source. HyperFrames' audit-report write returned `EPERM`; no visual vote was available. | `build/runtime/w771-evidence/animated-bar-chart.jpg` |
| `ai-answer-rank` | **UNREVIEWED — X3 candidate** | The harness now selects the item's own `#fcfcfb` ground (`--aar-ground`). HyperFrames reports a 1:1 text contrast finding on that ground; the four-frame sheet is retained, but the pinned visual reviewer did not answer, so the candidate is not promoted to a final verdict. | `build/runtime/w771-evidence/ai-answer-rank.jpg` |
| `blur-in` | **UNREVIEWED — F1/F3/F4 pending** | Render and attachment generation succeeded. Review stopped because all 3 pinned Gemini votes failed `credential-required` after 15 retries. Review attachments are recorded as 1680×720, 8,276 bytes each. The tie-break adapter regression preserves `claude-desktop-unavailable` and the exact image dimensions; this sample did not reach tie-break because primary review was unavailable. | `build/runtime/w771-evidence/blur-in.jpg` |
| `arc-motion-path` | **UNREVIEWED — F1/F3/F4 pending** | Nonblank render/contact sheet; the pinned visual reviewer did not answer because its credential is unavailable. | `build/runtime/w771-evidence/arc-motion-path.jpg` |
| `bar-chart-race` | **UNREVIEWED — F1/F3/F4 pending** | Nonblank render/contact sheet; the pinned visual reviewer did not answer because its credential is unavailable. | `build/runtime/w771-evidence/bar-chart-race.jpg` |
| `beat-freeze-cut` | **UNREVIEWED — X7 candidate; X3 candidate** | The source check flags non-deterministic input for seekability review and contrast findings of 2.35:1 and 1.06:1. The retained sheet shows the item scene, but no visual reviewer answered, so neither mechanical finding is asserted as a final catalog verdict. | `build/runtime/w771-evidence/beat-freeze-cut.jpg` |
| `camcorder-hud` | **UNREVIEWED — F1/F3/F4 pending** | Nonblank render/contact sheet; the pinned visual reviewer did not answer because its credential is unavailable. | `build/runtime/w771-evidence/camcorder-hud.jpg` |
| `code-diff` | **UNREVIEWED — F1/F3/F4 pending** | Nonblank render/contact sheet; the pinned visual reviewer did not answer because its credential is unavailable. | `build/runtime/w771-evidence/code-diff.jpg` |
| `data-chart` | **UNREVIEWED — F1/F3/F4 pending** | Nonblank render/contact sheet; the pinned visual reviewer did not answer because its credential is unavailable. | `build/runtime/w771-evidence/data-chart.jpg` |
| `lt-clean-bar` | **UNREVIEWED — F1/F3/F4 pending** | Correct subcomposition mount; automatic X1/X6/X7/X8 checks pass and N4 does not apply to this item. The four frames are identical and nonblank; visual review is still required by the quality bar and its credential is unavailable. | `build/runtime/w771-evidence/lt-clean-bar.jpg` |
| `grain-overlay` | **UNREVIEWED — F1/F3/F4 pending** | Nonblank alpha overlay/contact sheet; the pinned visual reviewer did not answer because its credential is unavailable. | `build/runtime/w771-evidence/grain-overlay.jpg` |
| `cinematic-zoom` | **UNREVIEWED — F1/F3/F4 pending** | The copied emitted CSS has an unclosed string and fails HyperFrames pre-render checks. This is stale cache output from before the current localization fix, so no F/X verdict is assigned. | `build/runtime/w771-evidence/cinematic-zoom.jpg` |

### Visual-review cause

The W771 adapter now retains frame attachment sizes and structured review fields instead of dropping the reason when the tie-break is unavailable. The regression exercises a tie-break route returning `claude-desktop-unavailable` and verifies the resulting `UNREVIEWED` record, including the 1680×720 request image. In the copied `blur-in` run the primary Gemini route was missing its configured credential, so no real tie-break request was made. The earlier live tie-break failure was therefore not reproducible from this lane's current credential state; the concrete adapter behavior and its regression are recorded above.

## Verification

- `node build/tools/test_w771_catalog_harness.mjs` — **PASS** (`recipeFramesChanged`, CSS seekability, own-ground selection, scene host identity, declared local JSON shim, inline-module localization/license evidence, review attachment metadata, typed tie-break unavailability, and temp-only evidence).
- `node build/tools/test_w751d_catalog_classes.mjs` — **PASS**.
- `node build/tools/test_hyperframes_catalog.mjs` — **PASS**.
- `node build/tools/test_w751b_catalog_treatments.mjs` — **PASS**.
- `npm.cmd run test:affected -- --base HEAD` — **RUNNING** at report draft time; final result will be added after it completes. The PowerShell `npm` alias itself is blocked by execution policy, so the equivalent `.cmd` launcher was used.

The shared files `build/tools/lib/gate_file_tiers.mjs`, `build/config/affected_tests.json`, and `build/config/rule_registry.json` were not changed. Copied catalog caches and qualification records are runtime evidence only and are not intended for the diff.

## Director collection (Opus, 2026-10-27)
- Lane stopped by the director at 301 min (pulse overrun:W771b): implementation and focused tests were complete; it was iterating on sample runs against a stale copied cache, which the full requalification on hyperframes 0.8.206 supersedes. Its Codex process survived a tree kill of the dispatcher (parented elsewhere) and was stopped by worktree match.
- Code reviewed against the official contract and collected (89c285c5b). test_w751a updated to the same contract: shipped inline data is never rewritten into invented slots; UNREVIEWED is a terminal, never-selectable status.
- Remaining sample FAILs (agent-cursor, caption-clip-wipe blank; caption-blend-difference X6; caption-emoji-pop missing local JSON) are re-judged in the full requalification on 0.8.206 (fixes #6435 wrapper start, #6436 setup wait).
