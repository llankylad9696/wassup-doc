# Render failure proposal 2: MapLibre readiness hang (2026-10-27)

Status: AWAITING USER APPROVAL (CLAUDE.md render-failure rule). Nothing applied; renders stay paused.

## Classification
Not a missing dependency, pathing error or OOM. Runtime readiness gate hang in our own map treatment code, found by W785
(plan/orders/W785/facts.md, evidence under plan/orders/W785/evidence/):
- HyperFrames holds render-ready until its `maplibre` adapter resolves; the adapter waits for each map in `window.__hfMaplibre` to fire
  `load` (no timeout, `load` only).
- build/treatments/map-common.mjs pushes every map into `window.__hfMaplibre` at construction, before it has loaded (line 278), and itself
  awaits `load` with no timeout (line 279). Its HyperFrames `buildReady` key is `Promise.resolve()` (line 289), so the engine never sees our
  own readiness.
- In some fresh browser sessions one or more of the fixture's three maps (locator, route, choropleth) never finishes its style
  (`styleLoaded=false` for 3+ minutes, tiles loaded). Both waits then hang forever and the producer reports a generic
  "Composition has zero duration / Runtime ready: false" after the 180 s budget. Intermittent: the next fresh session usually passes.
- Not fixed by HyperFrames 0.8.207 (same adapter logic, same first-session hang). Not caused by a previous render; software WebGL also passed
  once, so GPU is unproven either way.

## Proposed permanent fix (our code only; no HyperFrames or node_modules patch)
1. Bounded, observable map readiness in map-common.mjs: a map is ready when `loaded()`, `isStyleLoaded()` and `areTilesLoaded()` are all true,
   rechecked on `load`, `styledata`, `sourcedata` and `idle` events and on a 250 ms real-time poll (our existing real-rAF lease stays held
   during init).
2. One recovery step at 20 s for a stuck map: `resize()` + `triggerRepaint()`, and if the style is still not loaded, re-apply the same local
   style once (`setStyle(style)`); then a map-specific error at 60 s naming the map id and its loaded/style/tiles state.
3. Register a map in `window.__hfMaplibre` only after it is ready, and set its `buildReady` key to that bounded readiness promise, so the
   engine gate reflects the real state and fails fast and attributably instead of hanging.
4. Producer timeout diagnostics carry the per-map state (W785 option 4).
5. Acceptance before the update resumes: the treatment fixture rendered 5 times in a row (each run = render-a + render-b) with zero readiness
   failures, map treatments requalified, focused tests green. If any run still hangs, fall back to baking each map scene to a verified
   transient video before chapter capture (W785 option 2) and come back to you.

## Then
Resume the gated HyperFrames update (0.8.207 now latest), collect, release #1, channel adopt.

## Optional (outward-facing, needs a separate yes)
Report the adapter's unbounded `load`-only wait upstream with `npx hyperframes feedback` (no project data, just the behaviour).
