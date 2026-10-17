# W630 - Real 3D models end to end: P04 searches 3D providers, P05 reviews models, P06/P07 offer them as hero shots

Authority: user 2026-10-17 (verbatim): "the point of the 3d minimum was to ensure that if there was 3D assets that would go well with
the video like with an eiffel tower 3D asset from NASA we bring it in can flash a highlight label it with annotations ... So if
available they MUST be assigned to a beat for a hero moment/hero moments but if not available then its not necessary." Plus
DECISIONS "Full agent complete before EP001" (no deferral). Director: Opus (design below is decided; implement it, do not redesign).
Kind: complex
START FROM: HEAD after bf39d59 (3D hero when available) and the P07 mix-repair round commit. Read build/tools/CLAUDE.md,
plan/ONE_SHOT_BUILD/DECISIONS.md row "3D hero when available", rule visual-mix-3d-hero-when-available, handoff UPDATE 410.
HISTORY (read, do not redo): the P07/P12 gate already demands a threeDimensional hero shot for every model3d candidate in the P06
inventory (media_role_policy.mjs availabilityHeroes) and the P07 base editor is told so (p07_base_allocation.mjs heroMediaTypes).
What is missing is everything upstream: on the EP001 rehearsal, 8 requirements carry dataRefs kind "model3d" (rule 3d-cutaway, object-3d
in candidateTreatmentIds) but the P04 query ledger holds 0 model3d queries - selectPProviderRoutes / adaptS12ProviderFrontier route by
the requirement's media kind, so nasa-3d, polyhaven and smithsonian-3D are never asked. P05 has no model3d evidence sheet.
Director live probe 2026-10-17 (nasa-3d, smithsonian model3d, polyhaven): EP001 subjects return nothing relevant, so EP001 output is not
expected to change; the path must still work for the next topic (e.g. NASA 3D Resources has Saturn V, ISS, Mars rovers).

## Design (implement exactly)
1. P04 (build/tools/lib/p_media_adapters.mjs adaptS12ProviderFrontier + build/tools/lib/p_provider_requests.mjs): a requirement whose
   dataRefs include kind "model3d" AND whose candidateTreatmentIds include a threeDimensional-category treatment
   (treatment_categories.json) also gets a model3d search view: the same requirement with mediaType "model3d", routed only to providers
   whose registry capabilities include model3d (today nasa-3d, polyhaven, smithsonian), query = the model3d dataRef entity names
   (p03PlannerFields entities) - one variant per provider per entity, at most 2 entities. The normal (footage/still) routes of that
   requirement are unchanged. Query ledger rows carry mediaType model3d; variant ids differ from the image variants.
2. P04 relevance: a model3d candidate is admitted only if its title/description matches the entity name (existing relevance scoring,
   coverage > 0 on entity terms). Generic props (Poly Haven "Rock 09" for "Hoover Dam") must not pass.
3. Materialization (p_provider_transfer.mjs, already has sourceKind model3d): confirm GLB/GLTF download + hash + rights (CC0 / NASA
   media guidelines) for admitted model3d candidates; size cap from provider_contracts.
4. P05 (p05_checks.mjs + lib/p05_claude_judge.mjs): the evidence sheet for a model3d candidate is
   model3d_turntable.renderTurntableContactSheet of the materialized model (pinned browser), labelled "3D model turntable"; same judge,
   same verdict schema, same reuse identity rules. If the browser is unavailable the candidate is UNSURE (fail closed, not PASS).
5. P06 inventory: an accepted model3d candidate is usable with treatmentOptions [object-3d] (and other threeDimensional treatments that
   declare assetClasses 3d/model/glb/gltf); options flow to P07 base options with candidateSummary.mediaType "model3d".
6. Render: object-3d params from the materialized local model (no remote URLs - object-3d.mjs already refuses them) with the
   highlight/label annotation variant the treatment offers.
7. Rule row "p04-model3d-requirements-search-3d-providers" + tests below. Re-pin HARDCODED files at the batched release.

## Acceptance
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
