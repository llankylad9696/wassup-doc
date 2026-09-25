# Work order W69-CATALOGADOPT — integrate the director-approved HyperFrames catalog items as engine treatments (Opus picks them in the storyboard)

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Fast). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W69-CATALOGADOPT" in .codex/control-packet.json; standing user amendment; Google Fonts amendment .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260925_GOOGLEFONTS_f5692e0.json — fonts.googleapis.com / fonts.gstatic.com allowed and encouraged; cache chosen font files in the project). Network: HyperFrames registry installs (`npx hyperframes add …` / registry fetch) and Google Fonts only. No paid calls, no uploads, no git commits (the director commits), do not edit the control packet. Every `hyperframes render` MUST pass `--gpu` (through the engine's render wrapper). Concurrent: W65 (supervisor retry), W66 (release/evidence/channel_sync), W67 (channel doctor), W70 (provider capabilities) — don't edit their files.

## User direction (2026-09-25, verbatim)
"what did you end up deciding with hyperframes catalog? It may already have certain treatments for things we want to do in our videos so isn't that a key integration to make sure is being used correctly?" … "google fonts should be fully approved for use across all our videos and projects infact encouraged if it improves the end result"

## Inputs
plan/orders/W63/{catalog_inventory.json, fit_analysis.md, proto/} (W63 audit; its 2 ADOPT / 399 SKIP split is superseded by the director list below), build/gen.mjs, build/config/designed_scene_kinds.json, the treatment registry + build/tools/render_treatment_fixture.mjs (13 premium treatments), build/tools/lib/adaptive_contract.mjs, channel standards (research/channels/engineering-megaprojects/channel_standards.json), research/channels/engineering-megaprojects/identity/visual_identity.md (brand tokens), the W62 creative-author storyboard route (build/tools/creative_author_bridge.mjs and friends), docs/CHANNEL_LAUNCH_PLAYBOOK.md.

## Director-approved list (install, port and brand each; engine-generic, channel-styled through brand tokens)
- Annotation on real images (beat-them "in-space annotation"): hw-arrow, hw-box-label, hw-callout-circle, outline-draw, vox-annotate, hw-path-text, yt-circle-pointer, freeze-frame-dressing.
- Depth/camera on stills (beat-them "depth-treated stills"): camera-rig-depth-stack, parallax-zoom, parallax-unzoom, push-in, pull-back-reveal, rack-focus, camera-dolly-zoom (hero moments only).
- Data: decline-chart, count-up, number-wheel, split-flap-board, mk-line-graph, animated-bar-chart, nyt-graph, bar-chart-race, comparison-split, before-after-wipe.
- Maps: us-map-flow, us-map (complement our map-route/choropleth; source-bound data only).
- Documents: marker-highlight, strikethrough-replace (highlight lines in archival documents/contracts inside evidence cards).
- Archival texture: grain-overlay, warm-grain, vignette, grade-split-reveal.
- Structure: pan-stations, scroll-camera-story, titlecard-calm, vignelli, swiss-grid (chapter cards), lt-side-rule, lt-accent-underline (place/date labels — not a second credit system).
- Transitions within doctrine: cut-the-curve, match-cut, text-match-cut, directional-wipe, fade-through, light-sweep-pass (sparing).
Excluded by doctrine: glitch/RGB/chromatic/whip-pan families, product/UI/social mockups, flashy VFX.

## Task
1. For each approved item: install into the engine's component library path via the registry at pinned HyperFrames 0.8.67 (if an item needs 0.8.74, report it — do not upgrade the pin in this order), port it into a named engine treatment/designed-scene kind with a typed input contract (source-bound data, dates, units, provenance where factual), brand-token styling (fonts via Google Fonts cached locally under fonts/, palette/type scale from the channel identity), safe areas, reading-time minimums, and fail-closed validation (no unlabelled numbers, reconstructions labelled).
2. Register each in the treatment registry/designed_scene_kinds with variation caps and family membership so adaptive_contract + channel standards govern frequency (anti-template); transitions obey the engine transition doctrine.
3. Make them selectable by the W62 Opus storyboard author: the creative-author prompt/catalog of available treatments lists them with when-to-use guidance; the Luna binder maps intents to them.
4. Fixture renders (GPU) for every item with synthetic data + a contact sheet per item under plan/orders/W69/proto/ (small JPG); run the treatment fixture render test; add tests for input contracts and registry entries. Register files in gate_integrity; list protected files changed.
5. Add a daily maintenance check that diffs the HyperFrames registry against the last inventory and writes new items to a review list (no auto-adoption).

## Final message (<300 words)
Items integrated (and any not, why), how the storyboard author sees them, fonts chosen, renders made, tests, protected files changed.
