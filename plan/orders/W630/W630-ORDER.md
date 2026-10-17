# W630 - Real 3D models end to end: P04 searches 3D providers, P05 reviews models, P06/P07 offer them as hero shots

Authority: user 2026-10-17 (verbatim): "the point of the 3d minimum was to ensure that if there was 3D assets that would go well with
the video like with an eiffel tower 3D asset from NASA we bring it in can flash a highlight label it with annotations ... So if
available they MUST be assigned to a beat for a hero moment/hero moments but if not available then its not necessary." Plus
DECISIONS "Full agent complete before EP001" (no deferral). Director: Opus (design below is decided; implement it, do not redesign).
Kind: implementation
Design: plan/orders/W630/W630.opus.md
Model: gpt-6-luna (user 2026-10-17: strictly instructed Luna lanes). Implement exactly the design spec; make no design decisions; if a step
is impossible as written, stop and report the exact blocker (file:line) instead of choosing an alternative.
Files: build/tools/lib/p_media_adapters.mjs, build/tools/lib/p_provider_requests.mjs, build/tools/p04_discovery.mjs,
  build/tools/lib/p_provider_transfer.mjs, build/tools/p05_checks.mjs, build/tools/lib/p05_claude_judge.mjs,
  build/tools/p06_inventory_gate.mjs, build/config/rule_registry.json, build/tools/lib/gate_file_tiers.mjs (register new test),
  NEW build/tools/test_p04_model3d_routing.mjs, NEW build/tools/test_p05_model3d_review.mjs
START FROM: HEAD after bf39d59 (3D hero when available) and the P07 mix-repair round commit. Read build/tools/CLAUDE.md,
plan/ONE_SHOT_BUILD/DECISIONS.md row "3D hero when available", rule visual-mix-3d-hero-when-available, handoff UPDATE 410.
HISTORY: (read, do not redo) the P07/P12 gate already demands a threeDimensional hero shot for every model3d candidate in the P06
inventory (media_role_policy.mjs availabilityHeroes) and the P07 base editor is told so (p07_base_allocation.mjs heroMediaTypes).
What is missing is everything upstream: on the EP001 rehearsal, 8 requirements carry dataRefs kind "model3d" (rule 3d-cutaway, object-3d
in candidateTreatmentIds) but the P04 query ledger holds 0 model3d queries - selectPProviderRoutes / adaptS12ProviderFrontier route by
the requirement's media kind, so nasa-3d, polyhaven and smithsonian-3D are never asked. P05 has no model3d evidence sheet.
Director live probe 2026-10-17 (nasa-3d, smithsonian model3d, polyhaven): EP001 subjects return nothing relevant, so EP001 output is not
expected to change; the path must still work for the next topic (e.g. NASA 3D Resources has Saturn V, ISS, Mars rovers).

## Design
See plan/orders/W630/W630.opus.md (implement exactly).

Acceptance: every numbered line below, all run, results in report.md.
1. New test test_p04_model3d_routing.mjs: a requirement with a model3d dataRef + object-3d gets model3d variants for nasa-3d and polyhaven
   (fixture contracts) and keeps its footage variants; a requirement without model3d refs gets none.
2. Fixture: a NASA 3D record "Saturn V" for entity "Saturn V rocket" is admitted; Poly Haven "Rock 09" for "Hoover Dam" is refused.
3. P05: fixture GLB -> contact sheet -> judge request carries the sheet; browser missing -> UNSURE.
4. End to end (test_p03_p06_pipeline-style fixture): one admitted model3d reaches P06 usable with object-3d; P07 with a synthetic editor
   that ignores it fails the gate with availabilityHeroes.model3d naming it; with the hero shot it passes.
5. node build/tools/test_rule_registry.mjs, test_channel_visual_targets, test_p04_discovery_routing, test_p04_protected_kinds,
   test_p03_p06_pipeline, test_p07_base_allocation pass.
6. EP001 rehearsal (W624_RESEED=1 W624_COPY_ROOT=.tmp/w624-rehearsal/20261017T102642Z-02588b60/root node
   plan/tools/rehearse_ep001_downstream.mjs) reaches at least the stage it reached before; report the model3d query count and results.
