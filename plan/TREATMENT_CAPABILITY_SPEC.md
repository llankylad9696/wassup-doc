# Treatment capability spec — Phase 3 (architect: Opus, 2026-09-23)

Sources: user direction (premium visuals where a beat warrants them; any niche/channel), competitor
analysis in `research/competitors/` (Mr. Science — science/nature docs; Old Alignment — infrastructure
history; Protect Our Plates — UK supermarket brand exposés), capability inventory
`plan/orders/W13/W13-A.findings.md`, root cause `plan/orders/W12/W12-A.findings.md`.

## What the strongest faceless channels share (all three niches)
- Short shots (ASL ~1.5–3.5 s), constant motion on every still (micro Ken Burns).
- One channel "look" unifying mixed sources: grade/LUT, grain, vignette, texture overlays, transition set.
- Evidence graphics: highlight boxes over document/label text, arrows + labels pointing at details on
  scans, big date/number callouts on archival material, typewriter/sequential text reveals.
- Comparison layouts: product grids, split cards ("A vs B"), stacked insets, before/after pairs.
- Sound design locked to picture: bass hit on every reveal, whoosh on every move/transition, ambience bed.
- Niche extras: 3D/CGI subjects + cross-section/scale diagrams (science); satellite flyovers, route
  maps, globe corridors (history/geography); packshot grids, anatomical 3D callouts (consumer health).

## Architecture (single renderer, single QA authority)
`build/config/treatment_registry.json` + `build/tools/lib/treatment_registry.mjs`. Each treatment:
`{id, serves:[beat intents], assetClasses, params schema, rightsPolicy, renderer (HyperFrames
sub-composition), qaProfile, costClass, hardwareClass}`. S09 assigns `treatmentId` + immutable
`treatmentParams` per allocation from the channel's enabled set; S21/S22 carry them through lock and
render input (`build/schemas/render_plan.schema.json`); S23 dispatches to sub-compositions with
prefetched, hashed resources; S24/S27 run registry-specific QA; S18 stays the coverage gate. Every
fetched asset goes registration → hash → rights → review → census.

## Channel look profile (per channel config, applied by S22/S23)
grade (LUT or CSS/GL color matrix), grain, vignette, texture overlay, transition palette, typography
set, caption style, ASL target band, SFX palette (hit/whoosh/riser/ambience), music mood set.
Deterministic; synthetic channels get distinct looks so portability is visible.

## Treatment backlog (priority order)
| # | Treatment | Serves | Assets / source | Renderer | Laptop |
|---|---|---|---|---|---|
| 1 | evidence-card (W14-A) | sourced claim w/o truthful media | S06 sources, logos, reviewed stills | HTML/GSAP | trivial |
| 2 | document/label highlight | quote, ingredient line, clause on a scan | reviewed document/label still + bbox | SVG/GSAP draw-on | trivial |
| 3 | pointer annotation | detail on photo/scan/map | reviewed still + target point | SVG leader line + label | trivial |
| 4 | stat/date callout | numbers, dates, money | S06 evidence values | kinetic type | trivial |
| 5 | comparison layout | A vs B, rankings, before/after, product grid | reviewed stills | CSS grid + motion | trivial |
| 6 | still-motion (upgrade) | every still | any reviewed still | Ken Burns w/ subject-aware framing; optional 2.5D parallax | light |
| 7 | map: locate/route/region | places, routes, spread | Protomaps tiles (key present), satellite imagery (NASA/USGS public domain) | MapLibre in HyperFrames, deterministic camera path | WebGL light |
| 8 | globe corridor | global/regional scale | Natural Earth (PD) | three.js globe | WebGL light |
| 9 | info diagram | cross-section, scale ladder, size-vs-human, timeline | designed from S06 data | SVG/GSAP | trivial |
| 10 | data chart | sourced numeric series | S06 data | d3 (installed) + GSAP | trivial |
| 11 | 3D object showcase | spacecraft, specimens, landmarks, anatomy | NASA 3D (PD glTF), Smithsonian 3D (CC0), Poly Haven (CC0) | three.js turntable/orbit, emissive highlight callouts | WebGL modest (<~200k tris) |
| 12 | tracked annotation | label follows subject in video | reviewed clip | OpenCV CSRT tracker (Python present) precomputes keyframes → SVG overlay | CPU |
| 13 | atmosphere overlay | depth/era mood | procedural (particles, grain, dust, film flicker) | canvas/GL | light |
| 14 | UI/screen mock | "search this", like/subscribe, web evidence | project-rendered HTML, real screenshots only as captured evidence | HTML + cursor path | trivial |

Generated imagery stays residual-only and never depicts factual evidence (CLAUDE.md). 3D models are
real licensed assets, not generated. Tracked annotations require the target to be visible in reviewed
footage (QA checks the label stays on subject).

## Audio
SFX auto-placement from the render timeline: hit on text/graphic reveals, whoosh on map/camera moves and
transitions, riser into section titles, per-channel ambience bed; ducking under narration. Uses owned
SFX library + Freesound (key present, CC0/CC-BY with attribution) through the existing S20 path.

## Hardware budget (i5-1334U, 16 GB, MX570A 2 GB, ~25 GB free)
WebGL scenes capped (model polycount, texture ≤2K, no real-time shadows beyond one light); map tiles and
models prefetched and cached with eviction; tracking and OCR on CPU offline before render; renders
chunked per chapter (existing path) with `--gpu` encode.

## Sequencing
P3-1 registry + metadata carry-through (S09→S23) with evidence-card migrated as treatment #1 and the
channel look profile. P3-2 treatments 2–6, 9, 10 (pure HTML/SVG, zero cost). P3-3 maps/globe (7–8).
P3-4 3D showcase (11) + NASA 3D/Poly Haven adapters. P3-5 tracked annotation (12) + atmosphere (13) +
audio auto-placement. Each step ships with fixtures on the grocery + synthetic channels and S27 QA
profiles.
