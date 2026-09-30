# Work order W169-FILL-PRIORITY-HARDWIRE — hard-wire the visual fill priority and variety for every video, legacy and pool-first routes

Director: Claude Opus 5.5. Worker: gpt-6-luna (Codex). Work ONLY in `.worktrees/W168` (it already holds the uncommitted W168 changes; build on them, do not revert them). Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Read-only on the live channel `C:\Users\munya\Desktop\TQP hyper\channels\titanic-works`. No provider calls.

## Authorization
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". User 2026-09-30 (verbatim): "okay that makes sense make sure this is hard wired to always be the case for this video and all future videos". Protected edits authorized; never re-pin gates.

## The rule (user-approved, engine-wide)
For any beat without accepted footage, the fill order is:
1. real footage (pool, widening, public-domain archival);
2. a reviewed real still/archival photo with a camera move (parallax, push-in, pull-back, rack focus, dolly zoom) or annotation (hw-arrow, box label, callout circle, outline draw, tracked annotation, freeze-frame dressing);
3. a content-matched treatment from `build/config/treatment_registry.json` (HyperFrames catalog charts/graphs/count-ups/split-flap/before-after/comparison, maps/globe, licensed 3D object via build/tools/lib/model3d_adapters.mjs, diagram), chosen by what the narration contains (number/series -> chart, place/route -> map, physical object/structure -> 3D or diagram, comparison -> split/before-after);
4. generated illustrative still (gpt-image-2.5-flare or gpt-image-2 only), mood/narrative beats only, at most ~5%.
Every one of the 62 registered treatments (and every future catalog item picked up by the registry watcher) is an eligible fill candidate at its rung; none may be silently excluded, and the planner picks the best content match plus variety, not a fixed shortlist. Atmosphere/look layers (grain, vignette, warm-grain) are overlays applied on top of fills, not fills themselves. Every integrated provider key that supplies footage, stills, archival, maps, or 3D (search build/tools/lib/provider_clients.mjs and model3d_adapters.mjs) must be queried by the widening rung before a beat drops to rung 3 or 4; report any integrated source that is not queried.
A plain text evidence card is a last resort, allowed only when nothing above fits, and never in consecutive beats.

## Tasks
1. Make the W166 ladder's designed/evidence-card rungs select through build/tools/lib/treatment_planner.mjs (maxConsecutiveHeavy, novelty rotation) and build/tools/lib/scene_router.mjs variety scoring — no ladder path may bypass them. Add a per-episode cap on plain evidence cards (config, default small, e.g. <=5% of allocations) and a no-two-consecutive-same-treatment rule for fills.
2. Verify and, if needed, wire the role floors, ladder, fill priority and target mix into the pool-first route (W104-W108: S12 topic pool, S13 pool index, S15 exact-use review, S16 apply, S17 generation). Video 2+ uses pool-first; the rule must hold there too. Test both routes.
3. Enforce in code, not docs: register the rule in build/config/rule_registry.json with a gate check (S18 census or S21/S22 storyboard gate) that fails the episode when fill order is violated (e.g. a card used where a reviewed still or matching catalog treatment was available) and warns when the target mix is missed. Tests for each.
4. Confirm catalog freshness: build/tools/lib/hyperframes_registry_watch.mjs / hyperframes_catalog.mjs feed new catalog items into the registry candidate set; report gaps.

5. W168 left gaps (see plan/orders/W168/W168.report.md): (a) 97 allocations are "held for missing passing review/source evidence". Held must not be a dead end: they flow through the widening rung (all integrated sources) and then rungs 2-4 automatically in the same bounded loop, with no human step. (b) The projection has only 1 moving-footage allocation vs 124 still-based. Find out why: are the reviewed candidates mostly stills, is video review failing or being deprioritised, or does the mix count clips as stills? Documentary retention needs moving footage wherever real clips exist; add a moving-footage share to the target bands (config, sane default) and prefer a passing clip over a still at the same rung.

## Acceptance
Focused tests (fill order per content type, variety caps, card cap, pool-first parity, gate failure/warn), node --check, `npm.cmd run test:affected -- --base HEAD`, architecture + rule registry checks, defect ledger row. Report appended to the report path: files changed, tests with results, Video 1 read-only rung mix and treatment-type distribution after W168+W169, residual risks.
