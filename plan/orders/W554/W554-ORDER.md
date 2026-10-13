# W554 Titanic Works visual targets v2 for the full agent, hard-locked and enforced (not warnings)

Kind: complex

START FROM: current HEAD (after W552 lands if it has; else current HEAD - do not edit p04_discovery.mjs/p04_demand.mjs).
HISTORY: (read, do not redo) DECISIONS W552/W552B/W553 and W554 (user verbatim 2026-10-13: "the titanic works targets can be
reworked to fit our new capabilities but once you decide on them hard lock them so they are always loaded when working on the
channel and can't deviate. So optimise settings and targets for the new agent we have and all its full capabilities").
media_role_policy.mjs resolveVisualMixTargets/assessVisualMix (assessVisualMix only pushes WARNINGS today);
build/config/media_review_policy.json visualMixTargets (HARDCODED gate tier, build/tools/lib/gate_integrity.mjs);
visual_fill_priority.mjs; channel profile ../channels/titanic-works/build/intelligence/channel_profile.json (editorial.visual_density:
"archival film, real maps, 3D cutaways, diagrams and data charts. Avoid repeating the same map mode"; look_hints.image_language
"no synthetic documentary evidence"; catalogPolicy preferItems). Qualified treatments: build/qualification/treatments/receipts/
(maps: map-locator, map-route, map-choropleth, globe-corridor, us-map, us-map-flow; 3D: object-3d, camera-rig-depth-stack;
data: animated-bar-chart, chart, count-up, stat-callout, mk-line-graph, decline-chart, number-wheel; annotation on real media:
hw-*, tracked-annotation, vox-annotate, yt-circle-pointer, outline-draw, freeze-frame-dressing).

Director decision (Opus, 2026-10-13) - Titanic Works v2 targets (basis: editorial profile; competitor research
research/channels/engineering-megaprojects/competitors.md - AI-heavy entrants 50-70% synthetic, leaders B1M real footage and
Real Engineering 3D-heavy; our edge = real evidence + precise maps/3D; full qualified treatment catalog):
  minimumRealVisualShare 0.55   (real footage + reviewed real stills, including photo-backed treatments)
  minimumMovingFootageShare 0.30 (real moving footage, including annotated/tracked footage)
  maximumDesignedShare 0.40     (maps, 3D, charts, diagrams, designed treatments)
  maximumGeneratedShare 0.02    (atmosphere only; never evidence)
  maxEvidenceCardShare 0.04
  capability floors (share of allocated slots): maps >= 0.06, 3D cutaway/object >= 0.04, data charts/callouts >= 0.05,
    annotation over real media >= 0.10
  variety: any single treatment <= 0.08 of slots; no two consecutive slots with the same map mode; existing
    maxConsecutiveHeavy 2 / noConsecutiveSameTreatment stay.

Do:
1. Write the values above into media_review_policy.json visualMixTargets.byChannel.titanic-works (+ new capabilityFloors and
   variety keys with a schemaVersion bump), each with provenance "W554 director decision 2026-10-13". Defaults/byFormat unchanged.
   Extend resolveVisualMixTargets to resolve and require the new keys (fail closed when a channel declares them partially);
   classify slots into the floor categories from the treatment registry (no hand list of ids: derive from each treatment's
   declared category; add the category field where missing).
2. Lock: the resolved Titanic Works target object is pinned by a content hash in a new protected record
   (build/config/channel_target_locks.json, HARDCODED gate tier) that P00 loads into the frozen run identity; any drift between
   the policy and the lock fails P00 with CHANNEL_TARGETS_LOCK_MISMATCH (changing targets = explicit lock update + gate repin).
   Registry row + test.
3. Enforce, not warn: assessVisualMix outcomes become typed failures at the stages that decide the mix (P07 allocation must
   meet floors/maxima or widen/repair before passing; P12 review fails a cut that violates them) with VISUAL_MIX_TARGET_MISSED
   <key> actual target. W552B consumes the same resolver for P04 "enough".
4. Tests: Titanic Works resolves exactly the locked object; lock drift fails P00; floors classify from treatment categories;
   allocation below a floor fails typed; a different channel without overrides keeps defaults; no literals in stage code.
Ownership: build/config/media_review_policy.json (titanic-works block + schema), build/tools/lib/media_role_policy.mjs,
build/tools/lib/visual_fill_priority.mjs, new build/config/channel_target_locks.json, P00 identity loader (p00_context.mjs: lock
load only), P07/P12 mix enforcement call sites, treatment registry category fields, gate_integrity.mjs registration, rule
registry row, new tests. No network. Do NOT run a ship.
Acceptance (run all, report each): node --check; new tests; test_media_role_policy.mjs; test_visual_fill_priority.mjs;
test_treatment_ladder_identity.mjs; P00/P07/P12 stage tests (whatever exists: test_p00*, test_p07*, test_p12*); test_rule_registry.mjs;
test_architecture_regressions.mjs. Report: files changed; EP001 shadow - projected mix of the current P07 plan (if any) vs the
new targets.
