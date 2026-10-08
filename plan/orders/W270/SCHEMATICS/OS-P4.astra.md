# OS-P4 — allocation, gap closure, audio and graph
max_output_tokens: 12000; reserve at least 4200 for the final plain-Markdown lane report (the dispatch header controls report format).

Files:
build/tools/p07_allocate.mjs
build/tools/p07_base_allocation.mjs
build/tools/p07_overlay_resolution.mjs
build/tools/p08_gap_resolution.mjs
build/tools/p09_audio_plan.mjs
build/tools/p10_lock_compile.mjs
build/tools/lib/p_chapter_audio.mjs
build/tools/lib/audio_timeline.mjs
build/tools/lib/sfx_autoplace.mjs
build/schemas/ChannelProfileV2.schema.json
build/schemas/PAudioPolicyV1.schema.json
build/schemas/PAudioOptionSetV1.schema.json
build/schemas/PAudioSelectionV1.schema.json
build/tools/test_p07_p11_pipeline.mjs
build/tools/test_p08_gap_resolution.mjs
build/tools/test_p09_production_audio_binding.mjs
build/tools/test_p07_p10_contract.mjs

Objective: source-independent overlays, accepted essential closure, approved chronological audio and locked chapter inputs.
Forbidden: P1 gates/runtime/chapter-input validator, P3 option producer, P5 render/delivery, routing policy, user profile, provider calls and paid generation.
Preserve: StoryboardAllocationV1, OverlayResolutionV1, PIndependentReviewV1, PGapResolutionSetV1, MusicPlanV2, SfxPlanV2, StoryboardLockV2, RenderGraphV2, AssetClosureV1, PChapterInputIndexV1 and child PChapterInputV1. Retain independent producer/reviewer IDs.
Exact behavior: P07 reads P06 POverlayOptionSetV1; each overlay binds its own checked source/rights/materialization, including data source, and filters irrelevant option rather than aborting all. Chunk allocation/review per chapter with complete beat ID merge, content-keyed checkpoint and exact review hash equality. Auth failure of Astra/Sol tries configured Opus fallback inside per-route catch; no unauthorized model fallback. P08 records OPTIONAL_OMISSION disposition outside essential terminal ledger; any RESOLVED widened pick produces reviewed allocation revision, otherwise blocks.
Define PAudioPolicyV1 closed fields: schemaVersion, policyId, locale, sourceClasses, approvedSilenceReasons[], bedDensityByChapter, sfxDensityLimitPerMinute, narrationGainDb, bedGainDb, sfxGainDb, duckingDb, maxIncrementalCostUsd=0, userAuthorityHash. No default approval. P09 derives requirements for chapter beds and event SFX; discovers only owned/licensed/qualified zero-cost options. Order by P02 word start then kind then ID. Persist requirements and policy hash in PAudioOptionSetV1 and selection; producer and gate use identical validator inputs. Only selected auditions emitted; actual WAV hash, qualifying observer and distinct review required. Checkpoint key includes source, criteria, route and qualification hashes, never random stageRunId. Reuse audio_timeline and sfx_autoplace for timed cues/ducking; silence requires an approved reason. P10 writes only run-scoped graph/index/children via P artifacts, binds P08 review and closure hashes plus cue IDs; no fabricated audio beat.
Every P07/P09 Luna review call supplies responseJsonSchema with additionalProperties:false, bounded findings and exact expected beat/cue IDs; validate full coverage and distinct identity before exposing PASS. Split requests by chapter so admitted input fits P6's estimator.
Tests: "P07 overlay has independent source and complete review"; "P08 optional omission is not terminal"; "P09 chronological cues pass matching validation"; "P09 unknown silence and nonselected audition reject"; "P09 checkpoint survives same inputs and supersedes changed inputs"; "P10 index matches children and P02 retained audio"; "editorial fallback records auth failure".
Stop if profile lacks user-approved audio policy: emit typed policy block; do not install default or rewrite profile.
Acceptance:
node --test build/tools/test_p07_p11_pipeline.mjs
node --test build/tools/test_p08_gap_resolution.mjs
node --test build/tools/test_p09_production_audio_binding.mjs
node --test build/tools/test_p07_p10_contract.mjs
node --test build/tools/test_audio_timeline.mjs
node --test build/tools/test_sfx_autoplace.mjs
