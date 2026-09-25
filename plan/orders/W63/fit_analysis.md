# HyperFrames fit analysis - W63-CATALOG

Inventory: [catalog_inventory.json](./catalog_inventory.json), 406 source records (387 pinned-CLI registry items, 1 docs-index-only item, 8 CLI examples, 10 HeyGen templates). There are 404 unique slugs because ui-3d-reveal and product-promo each occur in two collections.
Classification: 2 ADOPT, 5 ADAPT, 399 SKIP. Per-item descriptions, install commands, license notes, version status and rationale are in the JSON.
Sources: [HyperFrames public catalog](https://www.hyperframes.dev/?view=catalog) / [HeyGen HyperFrames catalog](https://hyperframes.heygen.com/catalog).

## ADOPT: two useful mechanisms for Video 1

**before-after-wipe - Video 1 Section 6, "Lake Ruler."** Use the wipe only between inspected NASA Landsat scenes with visible acquisition dates and matched framing. Label the 2022 annual low and the 2026-09-16 daily reading as different records, mark the 2026 value provisional, and include the 950 ft estimated power-pool reference. Keep 895 ft dead storage visually separate. The prototype is a layout mock with labeled empty image slots, not a source image. See [before-after-wipe.jpg](./proto/before-after-wipe.jpg).

**pan-stations - Video 1 Section 4, "Follow the water."** One slow, continuous left-to-right path: Lake Mead to four intake towers to the turbine hall / 17 turbines to the regional grid. Call it an illustrative system diagram and "not to scale"; ground it in USBR S24/S25. The camera move makes the physical power path readable. See [pan-stations.jpg](./proto/pan-stations.jpg).

ADOPT means a candidate mechanic to port or adapt in a future authorized implementation, not permission to add it to production now.

## ADAPT: useful patterns that need brand and evidence changes

- **text-match-cut:** Possible Section 4 handoff from "17 turbines" to the separately sourced "about 30% generation decrease" claim, with a full reading hold and consistent camera vector. Remove catalog styling and retain source/date labels.
- **chart-story:** Reference for one claim-led graph sequence; rebuild through the current cited chart treatment, with explicit units, dates, source, and at least six seconds of reading time. Possible Section 8 annual water/generation comparison only if it adds information.
- **caption-editorial-emphasis:** Borrow a single-word emphasis idea only inside the current embedded caption overlay. Keep the existing caption track, contrast, safe area, and reading speed. Possible short phrase in Section 7.
- **lt-clean-bar:** Restyle as a restrained agency/item label for Section 3 archive footage. Do not add a parallel credit system; the engine already owns source and credit overlays.
- **nyt-graph (CLI example):** Use only as a chart labeling/pacing reference for Section 8; replace its data and styling with source-bound engine output.

## Existing engine coverage and catalog overlap

| Current route | Existing coverage | Catalog implication |
|---|---|---|
| `build/gen.mjs` and designed scenes | rank-card, stat-reveal, comparison-bars, share-donut, ownership-graph, supply-chain-flow, timeline, process-steps, map-locator/route/choropleth, globe-orbit, logo-grid, label-callout, quote-card, text-card | Generic counter, infographic, network, map, and card components are mostly SKIP or ADAPT as visual references. |
| Treatment registry and `render_treatment_fixture.mjs` | 13 premium treatments: evidence-card, callout, chart, stat-callout, comparison, diagram, map-locator, map-route, map-choropleth, globe-corridor, atmosphere, tracked-annotation, object-3d | Catalog charts/maps/globes/3D/callouts mostly duplicate tested source-aware rendering. |
| `build/gen.mjs` overlays | tracked annotations, source/evidence cards, credit overlay | Generic lower thirds and annotation overlays need explicit source semantics and should not be stacked as a second system. |
| Captions | One embedded caption overlay with house type scale, safe areas, and contrast | Caption presets may inform one restrained style cue; do not replace the overlay model with animated caption templates. |

## Transition and variation rules

Keep scene-to-scene seams to two or three purposeful, repeated transitions per film; default to a cut-the-curve in the outgoing camera direction. Continue on the same axis/direction/velocity and cut mid-motion. `text-match-cut` is the only catalog seam-adjacent motion pattern recommended here. `pan-stations` is a sustained in-scene camera move; `before-after-wipe` is a source comparison within a scene, so neither adds an inter-scene transition. Reject random whip-pan, glitch/RGB, chromatic splits, and transition stacks unless an authored beat makes the move causal. Preserve the anti-template rules: at least two different section/visual openers across four episodes and structural similarity below 0.88. Catalog assets are starting points, not a sequence template.

## Compatibility and prototype limits

The pinned CLI is HyperFrames 0.8.67. Current registry records do not declare `minCliVersion`; there is no item-level evidence requiring 0.8.74. `before-after-wipe`, `pan-stations`, and `text-match-cut` installed into a TEMP fixture with 0.8.67, but the installed catalog component sources were not individually render-validated. A 2-second HyperFrames GPU render completed, and a later render attempt was interrupted, but both compilations triggered automatic Google Fonts requests outside this order's network allowance. I stopped further HyperFrames renders. The final JPGs are static screenshots of the temporary HTML fixture with HTTP requests blocked; local font aliases preserve the palette/layout, not the identity's exact typefaces. This was unintended network egress; no media was uploaded and no production code changed.
