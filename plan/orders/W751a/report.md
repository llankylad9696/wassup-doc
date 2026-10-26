# W751a report - Catalog index and automatic qualification

- Order: W751a; started from HEAD: `980c4854c2daf2f2733dba98bd56478ea6aa5a3e`.
- Index: `448` CLI registry items (`210` blocks, `238` components); `42` registry items plus `4` example ports remain integrated, for `46` W69 ports total. Generic catalog tier: `406`.
- Qualification records: `448` of `448`; PASS `46`, FAIL `402`, missing `0`, stale item or implementation hashes `0`. The full run processed 198 records (PASS 22, FAIL 176) and reused 250 matching records.
- Final `--max 6` resume check: `CATALOG_QUALIFY pass=0 fail=0 skipped=6`.
- Contact sheets: `287` JPG files, largest `20909` bytes, total `473637` bytes; all are at most 60 KiB. `161` qualification records have `contactSheet: null` because qualification did not produce a usable frame set.
- Index SHA-256: `82db4bf5c35920e9807296f877a15490aeed38836eab07e02476f064d5cc6e57`; qualification implementation hash: `ee11873eaa8a5d819803ec3200b90fe102c94c9111076b69d79c78c76613316b`.

## Acceptance commands

| Command | Result |
| --- | --- |
| `node build/tools/test_w751a_catalog_index.mjs` | PASS |
| `node build/tools/test_w751a_catalog_qualification.mjs` | PASS; also checks all 448 records and contact-sheet limits |
| `node build/tools/build_catalog_index.mjs --check` | PASS; count 448, index hash `82db4bf5c35920e9807296f877a15490aeed38836eab07e02476f064d5cc6e57` |
| `node build/tools/qualify_catalog_items.mjs --max 6` after full qualification | PASS; skipped all six |
| `node build/tools/test_hyperframes_registry_watch.mjs` | PASS; intake, idempotence, stale removals, typed defer |

## Qualification results by family

Families are normalized tags from the pinned registry. An item carrying multiple tags is counted once in each family.

| Family | PASS | FAIL | Total |
| --- | ---: | ---: | ---: |
| 3d | 2 | 19 | 21 |
| 3d-motion | 4 | 3 | 7 |
| 3d-object | 0 | 4 | 4 |
| abstract | 0 | 2 | 2 |
| accent | 0 | 1 | 1 |
| actor | 0 | 1 | 1 |
| ad-template | 8 | 1 | 9 |
| advanced-motion | 4 | 0 | 4 |
| after-effects | 0 | 4 | 4 |
| agent | 0 | 1 | 1 |
| agitate | 0 | 3 | 3 |
| agitation | 0 | 1 | 1 |
| ai | 4 | 4 | 8 |
| ambient | 0 | 5 | 5 |
| animation | 0 | 4 | 4 |
| anime-inspired | 3 | 0 | 3 |
| annotation | 0 | 9 | 9 |
| app | 0 | 2 | 2 |
| app-chrome | 0 | 1 | 1 |
| apple | 1 | 0 | 1 |
| apple-terminal | 1 | 0 | 1 |
| architecture | 0 | 1 | 1 |
| arcs | 0 | 1 | 1 |
| arrival | 0 | 1 | 1 |
| arrow | 0 | 1 | 1 |
| ascii | 0 | 2 | 2 |
| ask | 0 | 3 | 3 |
| assemble | 0 | 1 | 1 |
| attention | 0 | 2 | 2 |
| audio | 0 | 1 | 1 |
| aurora | 0 | 2 | 2 |
| auto-rotate | 0 | 1 | 1 |
| avatar | 0 | 2 | 2 |
| avatars | 0 | 1 | 1 |
| axis | 0 | 1 | 1 |
| background | 0 | 34 | 34 |
| badge | 0 | 2 | 2 |
| bars | 0 | 2 | 2 |
| beam | 0 | 1 | 1 |
| beat | 0 | 2 | 2 |
| beat-driven | 0 | 1 | 1 |
| before-after | 0 | 2 | 2 |
| bezier | 0 | 1 | 1 |
| blend-mode | 0 | 1 | 1 |
| blender-motion | 1 | 0 | 1 |
| blob | 0 | 1 | 1 |
| blue | 0 | 2 | 2 |
| blur | 0 | 3 | 3 |
| blur-in | 0 | 1 | 1 |
| boil | 0 | 1 | 1 |
| bold | 0 | 5 | 5 |
| book-open | 0 | 1 | 1 |
| border | 0 | 1 | 1 |
| brand | 0 | 2 | 2 |
| branding | 0 | 1 | 1 |
| breather | 0 | 1 | 1 |
| bridge | 0 | 4 | 4 |
| broadcast | 0 | 1 | 1 |
| browser | 0 | 1 | 1 |
| bubble | 0 | 2 | 2 |
| burst | 1 | 2 | 3 |
| callout | 0 | 1 | 1 |
| calm | 0 | 1 | 1 |
| camcorder | 0 | 1 | 1 |
| camera | 0 | 17 | 17 |
| camera-orbit | 0 | 1 | 1 |
| canvas | 0 | 5 | 5 |
| caption | 0 | 1 | 1 |
| caption-style | 0 | 16 | 16 |
| captions | 0 | 17 | 17 |
| card | 0 | 3 | 3 |
| cards | 1 | 2 | 3 |
| carousel | 0 | 27 | 27 |
| celebration | 0 | 1 | 1 |
| cells | 0 | 2 | 2 |
| character | 0 | 1 | 1 |
| character-animation | 0 | 1 | 1 |
| chart | 1 | 5 | 6 |
| chat | 5 | 4 | 9 |
| check | 0 | 1 | 1 |
| checklist | 0 | 1 | 1 |
| chips | 0 | 1 | 1 |
| choropleth | 0 | 3 | 3 |
| chromatic | 0 | 2 | 2 |
| chrome | 0 | 3 | 3 |
| cinemagraph | 0 | 1 | 1 |
| cinematic | 1 | 3 | 4 |
| circle | 0 | 10 | 10 |
| circle-reveal | 0 | 1 | 1 |
| cities | 0 | 1 | 1 |
| click | 0 | 3 | 3 |
| clip-path | 0 | 2 | 2 |
| close | 0 | 2 | 2 |
| clouds | 0 | 1 | 1 |
| code | 7 | 4 | 11 |
| code-animation | 4 | 5 | 9 |
| collaboration | 0 | 1 | 1 |
| collage | 0 | 1 | 1 |
| color | 0 | 3 | 3 |
| color-grading | 0 | 1 | 1 |
| colorama | 0 | 1 | 1 |
| colorful | 0 | 1 | 1 |
| comments | 0 | 1 | 1 |
| community | 0 | 1 | 1 |
| compare | 0 | 4 | 4 |
| comparison | 0 | 1 | 1 |
| completion | 0 | 1 | 1 |
| condense | 0 | 1 | 1 |
| conic-gradient | 0 | 1 | 1 |
| connections | 0 | 1 | 1 |
| connector | 0 | 1 | 1 |
| continuity | 0 | 3 | 3 |
| contrast | 0 | 1 | 1 |
| converge | 0 | 1 | 1 |
| conversation | 1 | 1 | 2 |
| countdown | 0 | 2 | 2 |
| counter | 0 | 2 | 2 |
| craft | 0 | 1 | 1 |
| creator | 0 | 7 | 7 |
| cross-shelved | 0 | 1 | 1 |
| crossfade | 1 | 2 | 3 |
| cta | 0 | 4 | 4 |
| cursor | 0 | 15 | 15 |
| curtain | 0 | 1 | 1 |
| cutout | 0 | 1 | 1 |
| cyber | 0 | 1 | 1 |
| dark | 0 | 2 | 2 |
| data | 3 | 13 | 16 |
| data-viz | 0 | 5 | 5 |
| decline | 0 | 1 | 1 |
| decode | 0 | 1 | 1 |
| demonstrate | 0 | 9 | 9 |
| departure-board | 0 | 1 | 1 |
| depth | 0 | 6 | 6 |
| depth-of-field | 0 | 2 | 2 |
| design-tool | 0 | 1 | 1 |
| desktop | 0 | 2 | 2 |
| deterministic | 0 | 24 | 24 |
| developer | 7 | 4 | 11 |
| device | 0 | 5 | 5 |
| diagram | 0 | 4 | 4 |
| diff | 1 | 0 | 1 |
| directional-cut | 0 | 1 | 1 |
| displacement | 0 | 1 | 1 |
| dissolve | 0 | 1 | 1 |
| distortion | 0 | 1 | 1 |
| dither | 0 | 1 | 1 |
| donut | 0 | 1 | 1 |
| dots | 1 | 1 | 2 |
| drag | 0 | 1 | 1 |
| draw-on | 0 | 1 | 1 |
| drift | 0 | 1 | 1 |
| drop | 0 | 2 | 2 |
| ease | 0 | 1 | 1 |
| echo | 0 | 1 | 1 |
| edge | 0 | 1 | 1 |
| editor | 0 | 1 | 1 |
| editorial | 0 | 2 | 2 |
| effect | 4 | 16 | 20 |
| effects | 0 | 8 | 8 |
| emoji | 0 | 1 | 1 |
| emphasis | 0 | 3 | 3 |
| emphasize | 0 | 4 | 4 |
| end-card | 0 | 4 | 4 |
| entrance | 0 | 1 | 1 |
| europe | 0 | 1 | 1 |
| exhibit | 0 | 3 | 3 |
| exit | 0 | 2 | 2 |
| experiment | 0 | 10 | 10 |
| explainer | 0 | 1 | 1 |
| exploded-view | 0 | 1 | 1 |
| extruded | 0 | 1 | 1 |
| fade | 0 | 1 | 1 |
| feature-reveal | 1 | 0 | 1 |
| feature-tour | 0 | 5 | 5 |
| features | 0 | 1 | 1 |
| feed | 0 | 1 | 1 |
| feedback | 0 | 1 | 1 |
| files | 0 | 1 | 1 |
| fill | 0 | 1 | 1 |
| film | 0 | 2 | 2 |
| filmed | 0 | 1 | 1 |
| finance | 1 | 0 | 1 |
| flare | 0 | 1 | 1 |
| flash | 0 | 1 | 1 |
| flip | 1 | 1 | 2 |
| flow | 0 | 3 | 3 |
| flowchart | 0 | 2 | 2 |
| focus | 0 | 4 | 4 |
| focus-rack | 0 | 1 | 1 |
| fog | 1 | 0 | 1 |
| form | 1 | 0 | 1 |
| fractional | 0 | 1 | 1 |
| frame | 1 | 0 | 1 |
| freeze-frame | 0 | 3 | 3 |
| frost | 0 | 2 | 2 |
| gallery | 0 | 20 | 20 |
| gaming | 0 | 1 | 1 |
| gauge | 0 | 1 | 1 |
| geography | 0 | 6 | 6 |
| gesture | 0 | 5 | 5 |
| ghosts | 0 | 1 | 1 |
| glass | 1 | 2 | 3 |
| glb | 0 | 1 | 1 |
| glitch | 0 | 1 | 1 |
| gloss | 0 | 1 | 1 |
| glow | 0 | 7 | 7 |
| gltf | 1 | 2 | 3 |
| gooey | 0 | 3 | 3 |
| gpu | 0 | 1 | 1 |
| grade | 0 | 1 | 1 |
| gradient | 0 | 9 | 9 |
| grain | 0 | 3 | 3 |
| graph | 0 | 1 | 1 |
| grid | 0 | 9 | 9 |
| gsap-plugin | 1 | 0 | 1 |
| halftone | 0 | 2 | 2 |
| handheld | 0 | 1 | 1 |
| handwritten | 1 | 12 | 13 |
| hard-cut | 0 | 2 | 2 |
| hdr | 1 | 0 | 1 |
| headline | 0 | 3 | 3 |
| heat | 0 | 1 | 1 |
| hero | 0 | 4 | 4 |
| hexgrid | 0 | 1 | 1 |
| highlight | 0 | 6 | 6 |
| hold | 0 | 1 | 1 |
| holdable | 0 | 6 | 6 |
| hologram | 0 | 1 | 1 |
| holographic | 0 | 1 | 1 |
| hover | 0 | 2 | 2 |
| html-in-canvas | 1 | 11 | 12 |
| hub | 0 | 1 | 1 |
| hud | 0 | 3 | 3 |
| hyperframes-native | 5 | 1 | 6 |
| ice | 0 | 2 | 2 |
| icon | 0 | 3 | 3 |
| images | 0 | 25 | 25 |
| impact | 0 | 4 | 4 |
| indicator | 0 | 1 | 1 |
| input | 0 | 1 | 1 |
| instagram | 0 | 1 | 1 |
| instrument | 1 | 0 | 1 |
| interaction | 0 | 6 | 6 |
| interactive | 0 | 2 | 2 |
| interruptible-spring | 0 | 1 | 1 |
| interview | 0 | 10 | 10 |
| intro | 0 | 6 | 6 |
| intros-reveals | 0 | 1 | 1 |
| inversion | 0 | 1 | 1 |
| ios26 | 0 | 1 | 1 |
| iphone | 0 | 2 | 2 |
| iridescent | 0 | 3 | 3 |
| iris | 0 | 1 | 1 |
| isometric | 0 | 1 | 1 |
| kanban | 0 | 1 | 1 |
| karaoke | 0 | 2 | 2 |
| kinetic | 1 | 4 | 5 |
| kinetic-text | 0 | 5 | 5 |
| kinetic-type | 0 | 5 | 5 |
| layers | 0 | 1 | 1 |
| layout | 0 | 4 | 4 |
| leaderboard | 0 | 1 | 1 |
| leaves | 0 | 1 | 1 |
| led | 0 | 1 | 1 |
| letters | 0 | 1 | 1 |
| light | 0 | 9 | 9 |
| light-leak | 0 | 1 | 1 |
| line | 0 | 2 | 2 |
| line-draw | 0 | 2 | 2 |
| lines | 0 | 2 | 2 |
| liquid | 0 | 3 | 3 |
| liquid-glass-html-in-canvas | 0 | 3 | 3 |
| list | 1 | 2 | 3 |
| lockup | 0 | 3 | 3 |
| logo | 0 | 7 | 7 |
| logo-strip | 0 | 1 | 1 |
| logos | 0 | 1 | 1 |
| loop | 0 | 7 | 7 |
| loopable | 0 | 5 | 5 |
| lottie | 0 | 1 | 1 |
| low-poly | 0 | 1 | 1 |
| lower-third | 0 | 13 | 13 |
| macbook | 0 | 1 | 1 |
| macos | 1 | 0 | 1 |
| map | 0 | 8 | 8 |
| marble | 0 | 1 | 1 |
| marker | 0 | 3 | 3 |
| marketing | 1 | 0 | 1 |
| marquee | 0 | 1 | 1 |
| mascot | 0 | 1 | 1 |
| mask | 0 | 4 | 4 |
| match-cut | 0 | 3 | 3 |
| material | 0 | 5 | 5 |
| matrix | 0 | 1 | 1 |
| mechanical | 0 | 1 | 1 |
| media | 1 | 3 | 4 |
| media-treatment-overlay | 0 | 6 | 6 |
| memory | 0 | 1 | 1 |
| menu | 0 | 2 | 2 |
| message | 0 | 1 | 1 |
| messages | 1 | 0 | 1 |
| metaball | 0 | 1 | 1 |
| metal | 0 | 2 | 2 |
| metric | 0 | 1 | 1 |
| microinteraction | 0 | 2 | 2 |
| minimal | 0 | 12 | 12 |
| mobile | 0 | 5 | 5 |
| mock | 0 | 1 | 1 |
| mock-ui | 8 | 6 | 14 |
| modal | 0 | 1 | 1 |
| momentum | 0 | 1 | 1 |
| monitor | 0 | 1 | 1 |
| monochrome | 0 | 6 | 6 |
| morph | 0 | 8 | 8 |
| motion | 0 | 1 | 1 |
| motion-blur | 0 | 7 | 7 |
| motion-primitive | 0 | 125 | 125 |
| motionpath | 1 | 0 | 1 |
| multiplayer | 0 | 1 | 1 |
| music | 0 | 2 | 2 |
| nebula | 0 | 1 | 1 |
| neon | 0 | 3 | 3 |
| network | 0 | 1 | 1 |
| news | 0 | 2 | 2 |
| night-sky | 0 | 1 | 1 |
| nodes | 0 | 1 | 1 |
| noise | 0 | 3 | 3 |
| notes | 1 | 1 | 2 |
| notification | 2 | 4 | 6 |
| notifications | 0 | 2 | 2 |
| number | 0 | 3 | 3 |
| object | 0 | 9 | 9 |
| onboarding | 1 | 0 | 1 |
| onion-skin | 0 | 1 | 1 |
| optical | 0 | 1 | 1 |
| orb | 0 | 4 | 4 |
| orbit | 1 | 6 | 7 |
| orchestration | 0 | 1 | 1 |
| organic | 0 | 3 | 3 |
| orient | 0 | 2 | 2 |
| outline | 0 | 1 | 1 |
| outro | 0 | 1 | 1 |
| overlay | 1 | 42 | 43 |
| overload | 0 | 1 | 1 |
| overshoot | 0 | 2 | 2 |
| overwhelm | 0 | 1 | 1 |
| page | 0 | 1 | 1 |
| pan | 0 | 2 | 2 |
| panel | 0 | 1 | 1 |
| paper | 0 | 2 | 2 |
| paper rip | 0 | 1 | 1 |
| paper tear | 0 | 1 | 1 |
| parallax | 0 | 6 | 6 |
| particles | 0 | 8 | 8 |
| path | 0 | 8 | 8 |
| pattern | 0 | 3 | 3 |
| payoff | 0 | 2 | 2 |
| pbr | 0 | 1 | 1 |
| pen | 0 | 1 | 1 |
| pen-tool | 0 | 1 | 1 |
| phone | 0 | 3 | 3 |
| photo | 0 | 1 | 1 |
| phrase-swap | 1 | 0 | 1 |
| physics | 0 | 3 | 3 |
| pileup | 0 | 1 | 1 |
| pill | 0 | 1 | 1 |
| pixelate | 0 | 1 | 1 |
| placeholder | 0 | 2 | 2 |
| plasma | 0 | 1 | 1 |
| plastic | 0 | 1 | 1 |
| podcast | 0 | 10 | 10 |
| pointer | 0 | 6 | 6 |
| pointers | 0 | 1 | 1 |
| pointing | 0 | 1 | 1 |
| pop | 0 | 2 | 2 |
| portal | 1 | 0 | 1 |
| portrait | 0 | 2 | 2 |
| post-processing | 1 | 0 | 1 |
| presence | 0 | 1 | 1 |
| presentation | 0 | 1 | 1 |
| press | 0 | 1 | 1 |
| pressure | 0 | 1 | 1 |
| prism | 0 | 1 | 1 |
| problem | 0 | 1 | 1 |
| problem-setup | 0 | 1 | 1 |
| product | 0 | 1 | 1 |
| product-demo | 0 | 20 | 20 |
| professional | 0 | 2 | 2 |
| progress | 0 | 2 | 2 |
| promotion | 0 | 1 | 1 |
| prompt | 0 | 1 | 1 |
| proof | 0 | 5 | 5 |
| prop | 0 | 8 | 8 |
| prove | 0 | 6 | 6 |
| pull-back | 0 | 1 | 1 |
| pulse | 0 | 1 | 1 |
| puppet | 0 | 1 | 1 |
| purple | 0 | 1 | 1 |
| push-in | 0 | 1 | 1 |
| qr | 0 | 1 | 1 |
| quantize | 0 | 2 | 2 |
| quote | 0 | 2 | 2 |
| radial | 0 | 2 | 2 |
| rail | 0 | 4 | 4 |
| rain | 0 | 1 | 1 |
| rainbow | 0 | 4 | 4 |
| ranking | 2 | 1 | 3 |
| raster | 0 | 1 | 1 |
| rating | 0 | 1 | 1 |
| rays | 0 | 2 | 2 |
| reactive | 0 | 1 | 1 |
| recognition | 0 | 1 | 1 |
| recontextualize | 0 | 1 | 1 |
| recording | 0 | 1 | 1 |
| reddit | 0 | 1 | 1 |
| refactor | 0 | 1 | 1 |
| reference-prop | 0 | 1 | 1 |
| refraction | 0 | 1 | 1 |
| refresh | 0 | 1 | 1 |
| remocn-port | 0 | 2 | 2 |
| reshape | 0 | 1 | 1 |
| resistance | 0 | 1 | 1 |
| retro | 1 | 0 | 1 |
| reveal | 0 | 30 | 30 |
| rhythmic | 0 | 1 | 1 |
| ribbons | 0 | 1 | 1 |
| right-click | 0 | 1 | 1 |
| ring | 0 | 2 | 2 |
| rings | 0 | 1 | 1 |
| ripple | 0 | 1 | 1 |
| room-environment | 0 | 1 | 1 |
| rubber-band | 0 | 1 | 1 |
| saas | 0 | 1 | 1 |
| scale-in | 0 | 1 | 1 |
| scan | 0 | 2 | 2 |
| scatter | 0 | 1 | 1 |
| scene | 0 | 1 | 1 |
| sci-fi | 0 | 1 | 1 |
| scramble | 0 | 2 | 2 |
| scrapbook | 0 | 2 | 2 |
| screen | 0 | 1 | 1 |
| screen-recording | 0 | 1 | 1 |
| screens | 0 | 1 | 1 |
| scroll | 1 | 2 | 3 |
| sections | 0 | 1 | 1 |
| select | 0 | 1 | 1 |
| selection | 0 | 1 | 1 |
| separator | 0 | 1 | 1 |
| sequencing | 0 | 1 | 1 |
| servo | 0 | 2 | 2 |
| settings | 1 | 0 | 1 |
| settle | 0 | 1 | 1 |
| sfx | 1 | 3 | 4 |
| shader | 0 | 20 | 20 |
| shadows | 1 | 1 | 2 |
| shake | 0 | 1 | 1 |
| shards | 1 | 0 | 1 |
| share-sheet | 0 | 1 | 1 |
| shared-element | 0 | 1 | 1 |
| sheet | 0 | 1 | 1 |
| shimmer | 0 | 2 | 2 |
| showcase | 19 | 43 | 62 |
| shutter | 0 | 2 | 2 |
| signup | 1 | 0 | 1 |
| skeleton | 0 | 1 | 1 |
| sky | 0 | 2 | 2 |
| slam | 0 | 4 | 4 |
| slide | 0 | 2 | 2 |
| slide-in | 0 | 1 | 1 |
| slit-scan | 0 | 1 | 1 |
| slot | 0 | 5 | 5 |
| slot-machine | 0 | 1 | 1 |
| slots | 0 | 6 | 6 |
| smear | 0 | 1 | 1 |
| snap | 0 | 1 | 1 |
| snow | 0 | 1 | 1 |
| snowfall | 0 | 1 | 1 |
| social | 1 | 12 | 13 |
| social-overlay | 1 | 0 | 1 |
| social-proof | 0 | 5 | 5 |
| solari | 0 | 1 | 1 |
| space | 0 | 2 | 2 |
| spain | 0 | 1 | 1 |
| specular | 0 | 1 | 1 |
| speech-bubble | 0 | 1 | 1 |
| speed-ramp | 0 | 1 | 1 |
| sphere | 1 | 2 | 3 |
| spiral | 0 | 1 | 1 |
| splay | 0 | 1 | 1 |
| split-flap | 0 | 1 | 1 |
| split-screen | 0 | 1 | 1 |
| spotify | 0 | 1 | 1 |
| spotlight | 0 | 2 | 2 |
| spring | 0 | 3 | 3 |
| square | 1 | 0 | 1 |
| stack | 0 | 2 | 2 |
| stage | 0 | 1 | 1 |
| stage reveal | 0 | 1 | 1 |
| stagger | 0 | 6 | 6 |
| starfield | 0 | 1 | 1 |
| stars | 0 | 2 | 2 |
| stat | 0 | 1 | 1 |
| state-change | 0 | 1 | 1 |
| state-machine | 0 | 1 | 1 |
| stations | 0 | 1 | 1 |
| statistics | 1 | 1 | 2 |
| stats | 0 | 2 | 2 |
| status | 0 | 2 | 2 |
| stepped | 0 | 1 | 1 |
| stepper | 1 | 0 | 1 |
| steps | 0 | 1 | 1 |
| sticky | 0 | 1 | 1 |
| sting | 0 | 2 | 2 |
| stitch | 0 | 1 | 1 |
| stop-motion | 0 | 1 | 1 |
| store-badges | 0 | 1 | 1 |
| story | 0 | 1 | 1 |
| stripes | 0 | 1 | 1 |
| stroke | 0 | 1 | 1 |
| structure | 0 | 1 | 1 |
| success | 0 | 1 | 1 |
| surround | 0 | 1 | 1 |
| svg | 0 | 4 | 4 |
| svg-filter | 0 | 1 | 1 |
| swap | 0 | 5 | 5 |
| sweep | 0 | 2 | 2 |
| swing | 0 | 1 | 1 |
| swipe | 0 | 1 | 1 |
| tablet | 0 | 2 | 2 |
| tabs | 0 | 1 | 1 |
| tahoe | 1 | 0 | 1 |
| tap | 0 | 1 | 1 |
| tech | 0 | 1 | 1 |
| telemetry | 0 | 1 | 1 |
| terminal | 1 | 1 | 2 |
| testimonial | 0 | 2 | 2 |
| text | 0 | 17 | 17 |
| text-effect | 0 | 5 | 5 |
| text-effects | 0 | 8 | 8 |
| text-treatment | 0 | 3 | 3 |
| texture | 0 | 19 | 19 |
| thermal | 0 | 1 | 1 |
| three-js | 0 | 5 | 5 |
| throw | 0 | 1 | 1 |
| ticker | 0 | 2 | 2 |
| tiktok | 0 | 2 | 2 |
| tilegrid | 0 | 1 | 1 |
| tiles | 1 | 1 | 2 |
| tilt | 0 | 2 | 2 |
| time | 0 | 1 | 1 |
| time-law | 0 | 1 | 1 |
| timeline | 0 | 1 | 1 |
| title | 0 | 1 | 1 |
| title-card | 2 | 13 | 15 |
| toggle | 1 | 1 | 2 |
| toolbar | 0 | 2 | 2 |
| torn paper | 0 | 2 | 2 |
| toss | 0 | 1 | 1 |
| touch | 0 | 2 | 2 |
| trail | 0 | 3 | 3 |
| transition | 8 | 44 | 52 |
| transition-primitive | 0 | 19 | 19 |
| transitions | 0 | 1 | 1 |
| transitions-dev-port | 0 | 16 | 16 |
| travel | 0 | 1 | 1 |
| traveler | 0 | 1 | 1 |
| travelling-wave | 0 | 1 | 1 |
| trust | 0 | 1 | 1 |
| turntable | 0 | 1 | 1 |
| tutorial | 0 | 1 | 1 |
| twinkle | 0 | 1 | 1 |
| twitter | 0 | 1 | 1 |
| two-headlines | 1 | 2 | 3 |
| type | 0 | 2 | 2 |
| typewriter | 0 | 1 | 1 |
| typing | 2 | 3 | 5 |
| typography | 2 | 43 | 45 |
| ui | 0 | 2 | 2 |
| ui-flow | 3 | 0 | 3 |
| ui-props | 0 | 13 | 13 |
| unzoom | 0 | 1 | 1 |
| usa | 0 | 4 | 4 |
| variable-font | 0 | 3 | 3 |
| vector | 0 | 1 | 1 |
| velocity | 0 | 3 | 3 |
| velocity-match | 0 | 2 | 2 |
| vertical | 7 | 6 | 13 |
| vfx | 0 | 1 | 1 |
| video-primitive | 2 | 27 | 29 |
| vignette | 1 | 0 | 1 |
| vision | 0 | 5 | 5 |
| visualizer | 0 | 1 | 1 |
| voronoi | 1 | 1 | 2 |
| vscode | 2 | 0 | 2 |
| walk-cycle | 0 | 1 | 1 |
| water | 0 | 1 | 1 |
| wave | 0 | 1 | 1 |
| waves | 0 | 1 | 1 |
| weather | 0 | 2 | 2 |
| webgl | 1 | 18 | 19 |
| webgl2 | 1 | 0 | 1 |
| webgpu | 0 | 40 | 40 |
| webgpu-shader | 0 | 36 | 36 |
| whip | 0 | 1 | 1 |
| whip-pan | 0 | 1 | 1 |
| white | 0 | 1 | 1 |
| whiteboard | 0 | 1 | 1 |
| winter | 0 | 1 | 1 |
| wipe | 0 | 7 | 7 |
| wireframe | 1 | 0 | 1 |
| word-swap | 0 | 1 | 1 |
| wordmark | 0 | 3 | 3 |
| wordmarks | 0 | 1 | 1 |
| world | 0 | 1 | 1 |
| write-on | 0 | 1 | 1 |
| youtube | 1 | 4 | 5 |
| zoom | 0 | 4 | 4 |

## Failure reasons

Counts below are reason occurrences across the 448 records; one record can have multiple reasons.

| Reason | Count |
| --- | ---: |
| render-failed-or-blank | 150 |
| slot-contract-failed: data: decorative-only catalog items cannot carry factual claims | 147 |
| slot-contract-failed: data: decorative-only catalog items cannot carry factual data or claims | 147 |
| catalog-slot-contract-failed | 119 |
| external-fonts-present | 68 |
| non-deterministic-frames | 42 |
| webgpu-unavailable | 37 |
| network-isolation-failed | 27 |
| residual-placeholder-text | 7 |
| HyperFrames GPU render failed (exit=1) | 4 |
| lint-process-failed | 2 |
| frame-sampling-failed | 1 |

## Shared-file rows for collection

No shared files were edited in this lane.

### `gate_file_tiers.mjs`

Proposed rows: add the three authoritative generators/judges to HARDCODED; add the two test entrypoints to AUTO.

```js
GATE_FILES_HARDCODED additions: ["build/tools/build_catalog_index.mjs","build/tools/qualify_catalog_items.mjs","build/tools/lib/catalog_item_qualification.mjs"]
GATE_FILES_AUTO additions: ["build/tools/test_w751a_catalog_index.mjs","build/tools/test_w751a_catalog_qualification.mjs"]
```

### `affected_tests.json`

Exact mapping entries to add:

```json
[
  {
    "path": "build/tools/build_catalog_index.mjs",
    "tests": [
      "build/tools/test_w751a_catalog_index.mjs"
    ]
  },
  {
    "path": "build/tools/lib/catalog_item_qualification.mjs",
    "tests": [
      "build/tools/test_w751a_catalog_index.mjs",
      "build/tools/test_w751a_catalog_qualification.mjs"
    ]
  },
  {
    "path": "build/tools/qualify_catalog_items.mjs",
    "tests": [
      "build/tools/test_w751a_catalog_qualification.mjs"
    ]
  },
  {
    "path": "build/config/hyperframes_catalog_index.json",
    "tests": [
      "build/tools/test_w751a_catalog_index.mjs"
    ]
  },
  {
    "path": "build/qualification/catalog_items/**",
    "tests": [
      "build/tools/test_w751a_catalog_qualification.mjs"
    ]
  },
  {
    "path": "build/tools/test_w751a_catalog_index.mjs",
    "tests": [
      "build/tools/test_w751a_catalog_index.mjs"
    ]
  },
  {
    "path": "build/tools/test_w751a_catalog_qualification.mjs",
    "tests": [
      "build/tools/test_w751a_catalog_qualification.mjs"
    ]
  },
  {
    "path": "build/tools/test_hyperframes_registry_watch.mjs",
    "tests": [
      "build/tools/test_hyperframes_registry_watch.mjs"
    ]
  }
]
```

### `rule_registry.json`

No new universal hard-rule row is required by W751a; the order-specific behavior is covered by the named tests. The catalog selection rule is completed by W751b/c.

### `package.json`

No script row is required; the lane acceptance commands call the Node entrypoints directly.

## Path note

`build/tools/test_hyperframes_registry_watch.mjs` was also updated as the direct companion test for the order-required replacement of the manual review list with automatic intake. The existing watcher gate tier and affected-test mapping already cover that file.

No production or channel runtime state was changed.

## Commit status

The order requests a commit, but this session's filesystem sandbox denied Git's write to `.git/worktrees/W751a/index.lock`, which is outside the writable roots. No files were staged and no commit was created; the verified outputs remain in this worktree for collection.
