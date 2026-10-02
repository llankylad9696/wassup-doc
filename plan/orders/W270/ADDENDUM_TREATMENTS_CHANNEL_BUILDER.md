# W270 addendum (user approved P00-P13 on 2026-10-02; this adds two user requirements). Review and harden.

## User requirement 1: treatment decisions (HyperFrames segments, maps, motion graphics, 3D, charts, lower thirds,
## floating/tracked tags, annotations) must be dynamic and intelligent, and must be decided with real inventory.

Opus draft design:
- P03 derives TREATMENT OPPORTUNITIES deterministically from the structured script package, alongside visual requirements:
  stat/number -> chart/count-up/stat-callout; place, route, distance, terrain -> map-locator/map-route/terrain;
  mechanism/structure/scale explanation -> 3D cutaway/diagram; first mention of person/org -> lower third;
  comparison/before-after -> comparison/split/wipe; time jump -> title card; named object visible in footage -> tracked tag.
  Each opportunity = {opportunityId, beatId, wordSpan, kind, data (numbers, coordinates, entity), candidate treatmentIds}.
- P04 sources the data/assets for opportunities in parallel (3D models, terrain/DEM, chart data, logos).
- P07 allocation in two passes:
  P07a base layer: each beat gets its base visual (footage/still/3D/designed segment) from validated inventory, and
  signature treatments are placed (see requirement 2).
  P07b overlay layer, after base media is fixed: lower thirds, callouts, annotations, tracked tags on the chosen clip
  (tracking runs on the real clip; a tag is allowed only if tracking succeeded).
  Astra chooses only among registered, ENABLED treatment IDs and opportunity IDs. Code validates rhythm rules
  (min/max spacing, no repeats in a row, overlay density per minute, readable duration from word timing).

## User requirement 2: a channel builder + channel signature.
"Motion graphics, 3D elements, maps, charts are essential for a channel like Video 1 ... another channel might not need
them ... even if sufficient media for each beat is found it should still include the 3D elements and maps."

Opus draft design:
- New tool (not an episode stage): channel builder. Inputs: niche, competitor channels/outlier videos, the engine
  capability registry (every treatment, provider, asset kind it supports, enabled or not), user preferences.
  It proposes ChannelProfileV2 for user approval, including a VISUAL SIGNATURE:
  essential treatments with frequency rules (e.g. 3D cutaway at least once per chapter; map at every location change;
  chart for every key statistic), optional treatments, forbidden treatments, overlay style, pacing, provider priorities,
  rights policy, music/SFX style. Evidence for each choice comes from competitor analysis (what top videos in the niche use).
  The builder validates against the capability registry; an essential treatment that is disabled becomes a required
  qualification item before the channel can run.
- Episode use: P00 snapshots the signature. P03 turns essential rules into MANDATORY signature opportunities even when
  footage is sufficient. P04 sources for them. P07 must satisfy them (validator rejects an allocation with a deficit and
  re-asks with the deficit list). P08 fills signature deficits (e.g. no 3D model found -> built 3D scene/diagram route).

## Questions for Astra
1. Harden/correct both designs. Where should each decision live, which fields, which validators.
2. Fold them into the W270 implementation plan (section H) as lane-sized units with dependencies.
3. Treatment qualification: which currently-disabled treatments (object-3d, camera-rig-depth-stack, parallax, push-in,
   count-up, animated charts, before-after-wipe, tracked-annotation, map-choropleth, globe-corridor ...) are essential for
   an engineering-megaprojects channel and must be qualified (render + visual review) before Episode 1.
4. Produce the full ordered lane list for the whole build, marking which can run in parallel now, so the Hoover restart
   happens by Monday night 2026-10-05. Our lanes already done/running: W255 S12 reassemble, W257 provider audit,
   W261 capability reachability, W268 provider query strategies, W260 integration baseline, W262 state, W263 resilience,
   W264 compliance, W265 contracts, W266 render/audio. Say how each maps into the plan (keep/merge/redo).
