# W698g wiring census facts

## 1. Library modules absent from the static reached set

`LOADED-DYNAMICALLY` means a production entrypoint loads the module through a dynamic loader that the supplied static census does not follow; `TOOLING-ONLY` means the cited imports are release, qualification, authoring, or test tools; `SUPERSEDED` means the cited S-era helper's responsibility is described under the P-stage contract; `BUILT-NOT-WIRED` means a test exists for a capability whose cited P-stage contract covers that work.

| module | class | evidence path:line | one sentence |
|---|---|---|---|
| acquisition_proof.mjs | SUPERSEDED | build/tools/lib/acquisition_proof.mjs:8; PRODUCTION_EXECUTION_BLUEPRINT.md:15-17 | This module documents an S15 acquisition authorization boundary while P06/P08 own current inventory recovery and selected-gap closure. |
| ai33_pronunciation_dictionary.mjs | TOOLING-ONLY | build/tools/test_spoken_text.mjs:7; build/tools/test_ai33_reuse_ledger.mjs:8 | The only engine imports found are tests of dictionary construction and hashing. |
| artifact_set_schema.mjs | TOOLING-ONLY | build/tools/test_artifact_set_schema_sync.mjs:6,12 | The module builds and synchronizes the embedded schema, and the cited caller is a schema synchronization test. |
| asset_manifest.mjs | SUPERSEDED | build/tools/lib/asset_manifest.mjs:8; PRODUCTION_EXECUTION_BLUEPRINT.md:19 | The canonical asset-manifest helper is not imported by production code, while P10's contract assigns asset-closure validation and render-graph compilation to its lock/compile stage. |
| codex_cli_qualification.mjs | TOOLING-ONLY | plan/tools/qualify_codex_cli.mjs:4; build/tools/test_codex_cli_qualification.mjs:9 | Its callers inspect or validate installed Codex CLI qualification evidence. |
| contact_sheet_observation.mjs | BUILT-NOT-WIRED | build/tools/test_contact_sheet_observation.mjs:6; PRODUCTION_EXECUTION_BLUEPRINT.md:21 | Its tested contact-sheet observation packet has no census-reached production caller, and P12 owns independent media review. |
| film_restore.mjs | SUPERSEDED | build/tools/legacy/test_w29_vis.mjs:11; PRODUCTION_EXECUTION_BLUEPRINT.md:20 | The only import found is a legacy visual test, while P11 now renders and audits graph-native chapters. |
| gate_file_tiers.mjs | LOADED-DYNAMICALLY | build/tools/lib/gate_integrity.mjs:49-51 | The production integrity gate creates a `require` loader and loads `./gate_file_tiers.mjs` on first tier lookup. |
| gemini_qualification.mjs | TOOLING-ONLY | build/tools/qualify_gemini_keys.mjs:8; build/tools/test_gemini_qualification.mjs:2 | Its callers build or run a Gemini qualification matrix in a qualification command or test. |
| gemini_review_scheduler.mjs | BUILT-NOT-WIRED | build/tools/test_gemini_routing.mjs:3; PRODUCTION_EXECUTION_BLUEPRINT.md:14,21 | The scheduler has routing tests but no census-reached caller, while P05/P12 contracts describe candidate and final-media review. |
| image_work_orders.mjs | BUILT-NOT-WIRED | build/tools/test_transparent_image_artifacts.mjs:9; PRODUCTION_EXECUTION_BLUEPRINT.md:17 | Its transparent-image work-order operations have a test but no census-reached caller, and P08 owns selected-asset materialization. |
| local_vision.mjs | BUILT-NOT-WIRED | build/tools/test_local_vision.mjs:6; PRODUCTION_EXECUTION_BLUEPRINT.md:21 | The canonical local-vision boundary has tests but no census-reached caller, and P12 owns independent rendered-media review. |
| long_timer_audit.mjs | LOADED-DYNAMICALLY | build/tools/stage_runner.mjs:223 | The stage runner constructs the module URL from path components for its child preload, which the census's quoted-import scan does not recognize. |
| look_layer.mjs | BUILT-NOT-WIRED | build/tools/test_atmosphere_look_layer.mjs:6; PRODUCTION_EXECUTION_BLUEPRINT.md:10,19 | The tested look-layer resolver has no census-reached caller, while P01 adapts retained script evidence and P10 compiles the render graph. |
| luna_image_watchthrough_qualification.mjs | TOOLING-ONLY | build/tools/qualify_luna_image_watchthrough.mjs:1; build/tools/refresh_route_qualifications.mjs:9 | Its callers qualify or refresh route evidence, and no production caller is reached by the census. |
| openrouter_shadow.mjs | TOOLING-ONLY | build/tools/test_openrouter_shadow.mjs:14; build/tools/test_llm_output_budget.mjs:10 | Its tested OpenRouter shadow-analysis adapter is outside the S15 evidence path, as stated in its module header at build/tools/lib/openrouter_shadow.mjs:1-6. |
| operator_ui_snapshot.mjs | LOADED-DYNAMICALLY | build/tools/operator_ui/server.mjs:177 | The operator UI server dynamically imports the snapshot reader when no injected reader is supplied. |
| performance_metrics.mjs | BUILT-NOT-WIRED | build/tools/test_performance_metrics.mjs:3; PRODUCTION_EXECUTION_BLUEPRINT.md:9-22 | The aggregator has a unit test but no census-reached producer, while the P-stage lifecycle contract assigns stage attempts to P00-P13. |
| pool_catalog_adapter.mjs | BUILT-NOT-WIRED | engine/tests/pool_catalog_adapters.test.mjs:1; PRODUCTION_EXECUTION_BLUEPRINT.md:13 | The adapter has engine tests but its importing catalog adapters are not reached from the census entries, while P04 owns provider discovery. |
| preship_test_requirement.mjs | TOOLING-ONLY | build/tools/test_preship_test_requirement.mjs:8; plan/tools/preship_check.sh:1 | The module is used by preship validation and its test rather than a production stage. |
| producer_provenance.mjs | TOOLING-ONLY | build/tools/register_generated_image.mjs:9 | Its only engine caller found registers generated-image provenance from a standalone tool. |
| provider_qualification_migration_root.mjs | TOOLING-ONLY | build/tools/test_provider_qualification_migration_root.mjs:9; build/tools/test_provider_qualification_genesis.mjs:11 | The only imports found are migration-root tests. |
| p_editorial_adapters.mjs | BUILT-NOT-WIRED | build/tools/lib/p_editorial_adapters.mjs:10; build/tools/test_p07_overlay.mjs:1; PRODUCTION_EXECUTION_BLUEPRINT.md:16 | The module implements P07 independent allocation review but is not imported by a census entrypoint, and P07's stage contract assigns that review. |
| release_train.mjs | TOOLING-ONLY | build/tools/test_release_train.mjs:5; plan/tools/ship_release.sh:1 | The module's test and the release workflow are the only cited release-train context. |
| release_train_fixture.mjs | TOOLING-ONLY | build/tools/test_engine_release_train.mjs:26; build/tools/fixtures/engine_release_train_units_fixture.mjs:27 | Both imports create release-train test fixtures. |
| render_frontier.mjs | BUILT-NOT-WIRED | build/tools/test_idempotency_keys.mjs:8; PRODUCTION_EXECUTION_BLUEPRINT.md:20 | Its tested render frontier has no census-reached caller, while P11 owns chapter rendering. |
| retention_feedback.mjs | TOOLING-ONLY | build/tools/retention_learn.mjs:5; build/tools/comments_learn.mjs:6 | Its callers are manual retention/comment learning tools and tests, not P-stage entrypoints. |
| review_funnel.mjs | SUPERSEDED | build/tools/lib/review_funnel.mjs:1-5; PRODUCTION_EXECUTION_BLUEPRINT.md:21 | The module identifies itself as an S13/S14 review-funnel packet helper, and the current P12 contract defines the independent review boundary. |
| review_gateway_probe.mjs | TOOLING-ONLY | build/tools/qualify_review_gateways.mjs:7; build/tools/test_review_gateway_qualification.mjs:14 | Its callers snapshot gateway qualification metadata in a qualification command or test. |
| s15_current_batch_continuation.mjs | SUPERSEDED | build/tools/lib/s15_current_batch_continuation.mjs:1; PRODUCTION_EXECUTION_BLUEPRINT.md:17 | The module implements S15 continuation state, while P08's current recovery units cover residual and materialization work. |
| s15_evidence_repair.mjs | SUPERSEDED | build/tools/lib/s15_evidence_repair.mjs:1-4; PRODUCTION_EXECUTION_BLUEPRINT.md:17 | The module repairs S15 selected-winner evidence, while P08 is the current selected-gap-closure stage. |
| script_shape.mjs | TOOLING-ONLY | build/tools/measure_script_shape.mjs:15; build/tools/plan_structure.mjs:21 | Its callers measure or plan script shape outside the P-stage entrypoint set. |
| ship_phase_reuse.mjs | TOOLING-ONLY | plan/tools/ship_release.sh:225,230; plan/tools/preship_check.sh:40 | The release and preship scripts invoke it for release snapshot/bootstrap reuse. |
| ship_quiet.mjs | TOOLING-ONLY | build/tools/lib/ship_quiet.mjs:1-4 | Its module header limits it to enforcing a quiet window during `ship_release.sh`. |
| siglip_scorer.mjs | TOOLING-ONLY | plan/tools/siglip_benchmark.mjs:5; build/tools/test_siglip_scorer.mjs:9 | Its callers are a benchmark command and test, and its test checks that production files do not import it at build/tools/test_siglip_scorer.mjs:52-53. |
| sot_captions.mjs | SUPERSEDED | build/tools/test_sot_phase_a.mjs:6; PRODUCTION_EXECUTION_BLUEPRINT.md:10,18 | The SOT caption helper is only imported by its phase-A test, while current narration alignment and audio planning are assigned to P02/P09. |
| sot_safety.mjs | SUPERSEDED | build/tools/test_sot_phase_a.mjs:9; PRODUCTION_EXECUTION_BLUEPRINT.md:13-14 | The SOT safety helper is only imported by its phase-A test, while current source discovery and candidate checks are assigned to P04/P05. |
| spatial_visuals.mjs | BUILT-NOT-WIRED | build/tools/test_spatial_visuals.mjs:11; PRODUCTION_EXECUTION_BLUEPRINT.md:12-13 | Spatial visual resolution has a test but no census-reached caller, while P03/P04 own requirement derivation and discovery. |
| stage_gates.mjs | SUPERSEDED | build/tools/test_alignment_gate.mjs:8; build/tools/stage_runner.mjs:19 | The legacy stage-gate library is tested separately, while the production runner imports the P-stage gate module. |
| structure_envelope.mjs | TOOLING-ONLY | build/tools/plan_structure.mjs:20 | The only engine caller found reconciles the script structure in the planning tool. |
| undefined_identifiers.mjs | TOOLING-ONLY | build/tools/check_undefined_identifiers.mjs:2; build/tools/test_undefined_identifiers.mjs:8 | Its callers scan source code for preship and test diagnostics. |
| voice_isolation.mjs | SUPERSEDED | build/tools/legacy/test_sot_voice_isolation.mjs:7; PRODUCTION_EXECUTION_BLUEPRINT.md:10,18 | The only import found is a legacy SOT voice test, while P02/P09 now own narration alignment and audio planning. |
| w194_real_command_preload.mjs | TOOLING-ONLY | build/tools/lib/w194_real_command_preload.mjs:1 | Its source is a command-network preload helper and has no production-stage caller in the census. |
| w260_baseline.mjs | TOOLING-ONLY | build/tools/freeze_w260_baseline.mjs:5; build/tools/legacy/test_w260_integration.mjs:7 | Its callers freeze or test the historical W260 retained-evidence baseline. |

## 2. Enforced rules whose enforcement files are all outside the static reached set

This list is the direct result of applying `reach.js`'s entry/import/spawn traversal to every `status: enforced` row and requiring every listed `enforcement[].file` to be absent from its reached set; files after the rule id are its enforcement files.

| rule id | enforcement file(s) |
|---|---|
| learning-remains-advisory | build/tools/retention_learn.mjs; build/tools/test_retention_feedback.mjs |
| pool-catalog-adapters-normalize-metadata-and-fail-closed | build/tools/lib/pool_catalog_adapter.mjs; build/tools/media_adapters/maps/catalog.mjs; build/tools/media_adapters/diagrams/catalog.mjs; build/tools/media_adapters/three_d/catalog.mjs; engine/tests/pool_catalog_adapters.test.mjs |
| qualification-expiry-auto-refresh | build/tools/refresh_provider_qualifications.mjs; build/tools/test_qualification_refresh.mjs |
| ship-probe-readiness-is-engine-owned | build/tools/supervisor_probe.mjs; plan/tools/ship_release.sh; plan/tools/test_ship_validate_once.mjs |
| w546-architecture-permission | plan/tools/lane.sh; plan/tools/test_director_guard.mjs |
| w546-ask-before-integrating | plan/tools/lane.sh; plan/tools/test_director_guard.mjs |
| w546-astra-for-decisions | plan/tools/lane.sh; plan/tools/test_director_guard.mjs |
| w546-audit-before-proceeding | plan/tools/lane.sh; plan/tools/test_director_guard.mjs |
| w546-claude-local-routing | plan/tools/director_guard.mjs; plan/tools/test_director_guard.mjs |
| w546-fast-lane-orders | plan/tools/lane.sh; plan/tools/test_director_guard.mjs |
| w546-fix-the-class | plan/tools/director_guard.mjs; plan/tools/test_director_guard.mjs |
| w546-fresh-worktrees | plan/tools/lane.sh; plan/tools/test_director_guard.mjs |
| w546-haiku-cheap-band | plan/tools/lane.sh; plan/tools/test_director_guard.mjs |
| w546-improve-as-we-go | plan/tools/director_guard.mjs; plan/tools/test_director_guard.mjs |
| w546-luna-exact-scope | plan/tools/lane.sh; plan/tools/test_director_guard.mjs |
| w546-never-idle-director | plan/tools/director_guard.mjs; plan/tools/test_director_guard.mjs |
| w546-opus-fast-track-build1 | plan/tools/lane.sh; plan/tools/test_director_guard.mjs |
| w546-premium-mandate | plan/tools/director_guard.mjs; plan/tools/test_director_guard.mjs |
| w546-python-crlf | plan/tools/director_guard.mjs; plan/tools/test_director_guard.mjs |
| w546-quota-clean-handoff | plan/tools/director_guard.mjs; plan/tools/test_director_guard.mjs |
| w546-read-history-before-dispatch | plan/tools/lane.sh; plan/tools/test_director_guard.mjs |
| w546-replace-not-edit | plan/tools/director_guard.mjs; plan/tools/test_director_guard.mjs |
| w546-verify-watchers | plan/tools/lane.sh; plan/tools/test_director_guard.mjs |
| w546-effort-medium-high | plan/tools/lane.sh; plan/tools/test_director_guard.mjs |
| lane-sweep-keeps-unmerged-commits | plan/tools/lane_close.sh; plan/tools/test_lane_close.mjs |
| storage-budget-guard-and-blob-guard | plan/tools/storage_guard.mjs; plan/tools/blob_guard.sh; plan/tools/test_storage_guard.mjs |
| w546-luna-no-decisions | plan/tools/lane.sh; plan/tools/test_director_guard.mjs |
| w546-luna-workers-opus-director | plan/tools/lane.sh; plan/tools/test_director_guard.mjs |
| w546-never-recycle-links | plan/tools/lane.sh; plan/tools/test_director_guard.mjs |
| w546-no-rehearsal-when-clear | plan/tools/director_guard.mjs; plan/tools/test_director_guard.mjs |
| w546-opus-unlimited-architect | plan/tools/director_guard.mjs; plan/tools/test_director_guard.mjs |
| w546-parallel-and-clean | plan/tools/director_guard.mjs; plan/tools/test_director_guard.mjs |
| w545-low-yield-provider-retention | build/config/provider_registry.json; build/tools/test_provider_profiles.mjs |
| w611-batched-release-train | plan/tools/ship_release.sh; build/tools/test_release_train.mjs |
| director-watch-five-minute-return | plan/tools/director_watch.mjs; plan/tools/test_director_watch.mjs |
| subagents-never-opus | plan/tools/subagent_model_guard.mjs; .claude/settings.json; build/tools/test_subagent_model_guard.mjs |
| subagents-haiku-only | plan/tools/subagent_model_guard.mjs; .claude/settings.json; build/tools/test_subagent_model_guard.mjs |
| free-lane-models-qualified | plan/tools/lane.sh; build/tools/test_lane_free_route.mjs |
| lane-order-claimed | plan/tools/lane.sh; build/tools/test_lane_free_route.mjs |
| lane-codex-listed-accounts-first | plan/tools/lane.sh; plan/tools/test_collect_lane.mjs |
| lane-collect-merges-through-affected-gate | plan/tools/collect_lane.sh; plan/tools/test_collect_lane.mjs |
| lane-worktree-dependency-junction | plan/tools/lane.sh; plan/tools/retire_worktrees.sh; plan/tools/test_lane_worktree_links.mjs |
| ship-preflight-profile-binding-current | plan/tools/ship_release.sh; plan/tools/test_ship_profile_binding_check.mjs |
| local-vision-model-shadow-only | build/tools/lib/siglip_scorer.mjs; build/tools/test_siglip_scorer.mjs |
| route-qualification-auto-refresh | build/tools/refresh_route_qualifications.mjs; plan/tools/ship_release.sh; build/tools/test_route_requalification.mjs |

## 3. Policy JSON keys with no literal source-name reader found

Scope: `build/config/*.json` paths named literally by source under `build/tools` or `engine`; for each such file, top-level and second-level keys were compared by literal identifier search across those source trees. Each row below had no matching key-name occurrence.

| file | key | result |
|---|---|---|
| build/config/agy_lane_permissions.json | effort.claude-opus-4-6-thinking | no reader found |
| build/config/agy_lane_permissions.json | printTimeout | no reader found |
| build/config/audio_event_policy.json | categories.paper-foley | no reader found |
| build/config/audio_event_policy.json | categories.keyboard-foley | no reader found |
| build/config/audio_event_policy.json | categories.environment-foley | no reader found |
| build/config/audio_event_policy.json | ceilings.minimumIntentionalSilenceSecPerMinute | no reader found |
| build/config/audio_event_policy.json | ducking.voiceAlwaysPriority | no reader found |
| build/config/audio_event_policy.json | ducking.sfxPeakDbfsMax | no reader found |
| build/config/audio_event_policy.json | ducking.foleyPeakDbfsMax | no reader found |
| build/config/audio_event_policy.json | ducking.sensitiveBeatGainDbMax | no reader found |
| build/config/codex_image_routing.json | forbiddenAutomaticControllers | no reader found |
| build/config/codex_image_routing.json | requiresPersistentThread | no reader found |
| build/config/codex_image_routing.json | deferOnUnmaterializedEvent | no reader found |
| build/config/creative_contract_defaults.json | foley.defaultDensityPerMinute | no reader found |
| build/config/creative_contract_defaults.json | cta.maxInterruptiveCtas | no reader found |
| build/config/creative_contract_defaults.json | cta.sensitiveContentRule | no reader found |
| build/config/creative_contract_defaults.json | annotations.evidenceSourceLabelsRequired | no reader found |
| build/config/creative_contract_defaults.json | annotations.maxPrimaryWords | no reader found |
| build/config/creative_contract_defaults.json | geography.availablePrimitives | no reader found |
| build/config/creative_contract_defaults.json | attribution.creditedExcerptPolicy | no reader found |
| build/config/credited_excerpt_policy.json | discovery.youtubeDataApiMetadataOnly | no reader found |
| build/config/credited_excerpt_policy.json | discovery.officialPolicy | no reader found |
| build/config/credited_excerpt_policy.json | discovery.downloadTool | no reader found |
| build/config/credited_excerpt_policy.json | rightsBasisAllowedToRetainAudio | no reader found |
| build/config/credited_excerpt_policy.json | creditOverlay.maximumFontPxAt1080p | no reader found |
| build/config/credited_excerpt_policy.json | creditOverlay.requiredForEveryThirdPartyVideo | no reader found |
| build/config/credited_excerpt_policy.json | editorialRules | no reader found |
| build/config/designed_scene_kinds.json | renderers.manim | no reader found |
| build/config/designed_scene_kinds.json | bindingSources | no reader found |
| build/config/designed_scene_kinds.json | routing.fallbackRecordsDeficit | no reader found |
| build/config/designed_scene_kinds.json | routing._capDoc | no reader found |
| build/config/disk_budget.json | classPolicies | no reader found |
| build/config/documentary_sourcing_policy.json | minimumQueriesPerRole | no reader found |
| build/config/documentary_sourcing_policy.json | historicalProviderPriority | no reader found |
| build/config/documentary_sourcing_policy.json | evidencePreference | no reader found |
| build/config/documentary_sourcing_policy.json | connectiveFallbackOrder | no reader found |
| build/config/documentary_sourcing_policy.json | requiredSelectionEvidence | no reader found |
| build/config/documentary_sourcing_policy.json | generatedReconstructionDisclosure | no reader found |
| build/config/domain_strategies.json | profileField | no reader found |
| build/config/domain_strategies.json | aliases.generic-documentary | no reader found |
| build/config/engine_tree_policy.json | _notes | no reader found |
| build/config/free_first_routing.json | routing.requireExactCapability | no reader found |
| build/config/free_first_routing.json | routing.embeddingMayAcceptEvidence | no reader found |
| build/config/free_first_routing.json | routing.paidProvidersOptional | no reader found |
| build/config/free_first_routing.json | routing.laneLocalCooldown | no reader found |
| build/config/free_first_routing.json | routing.routeBy | no reader found |
| build/config/free_first_routing.json | temporalContract | no reader found |
| build/config/free_first_routing.json | temporalContract.repositoryOwns | no reader found |
| build/config/free_first_routing.json | temporalContract.modelMayReturn | no reader found |
| build/config/free_first_routing.json | temporalContract.modelMayNotReturn | no reader found |
| build/config/free_first_routing.json | temporalContract.naturalLanguageOutput | no reader found |
| build/config/free_lane_models.json | directKeyRule | no reader found |
| build/config/free_lane_models.json | referenceCalibration | no reader found |
| build/config/generated_image_profile.json | requiredFactualAccuracy | no reader found |
| build/config/image_treatment_policy.json | decisionInputs | no reader found |
| build/config/image_treatment_policy.json | modifiers.texture-overlay | no reader found |
| build/config/image_treatment_policy.json | globalRules | no reader found |
| build/config/llm_routing.json | contractId | no reader found |
| build/config/llm_routing.json | catalogEvidence | no reader found |
| build/config/llm_routing.json | geminiKeyPool.independentProjectQuota | no reader found |
| build/config/llm_routing.json | geminiKeyPool.dailyReset | no reader found |
| build/config/llm_routing.json | geminiKeyPool.accountWideRotationDoesNotMultiplyQuota | no reader found |
| build/config/llm_routing.json | _geminiModelLimitsNote | no reader found |
| build/config/llm_routing.json | geminiModelLimits.gemini-embedding-001 | no reader found |
| build/config/llm_routing.json | geminiModelLimits.gemini-3.5-transcribe | no reader found |
| build/config/llm_routing.json | geminiModelLimits.gemini-2.5-flash-preview-tts | no reader found |
| build/config/llm_routing.json | geminiModelLimits.gemini-2.5-pro-preview-tts | no reader found |
| build/config/llm_routing.json | geminiModelLimits.gemini-3.1-flash-tts-preview | no reader found |
| build/config/llm_routing.json | geminiModelLimits.gemini-3.8-flash-tts | no reader found |
| build/config/llm_routing.json | geminiModelLimits.gemini-3.8-flash-lite-tts | no reader found |
| build/config/llm_routing.json | geminiModelLimits.gemini-embedding-1 | no reader found |
| build/config/llm_routing.json | mediaPayloadCaps | no reader found |
| build/config/llm_routing.json | mediaPayloadCaps.maxFramesPerRequest | no reader found |
| build/config/llm_routing.json | mediaPayloadCaps.gemmaTokenMath | no reader found |
| build/config/llm_routing.json | geminiObserverRoutes.audioReview | no reader found |
| build/config/llm_routing.json | geminiObserverRoutes.transcriptionAlignment | no reader found |
| build/config/llm_routing.json | geminiObserverRoutes.objectLocalization | no reader found |
| build/config/llm_routing.json | geminiObserverRoutes.mapsGrounding | no reader found |
| build/config/llm_routing.json | geminiObserverRoutes.searchGrounding | no reader found |
| build/config/media_enhance_policy.json | filmRestore.minterpolateMotion | no reader found |
| build/config/media_enhance_policy.json | archivalConform.fpsMode | no reader found |
| build/config/media_enhance_policy.json | grade.skipKinds | no reader found |
| build/config/media_framing_policy.json | resolutionRules | no reader found |
| build/config/media_framing_policy.json | globalRules | no reader found |
| build/config/music_scoring_policy.json | policy.sunoIsFallbackOnly | no reader found |
| build/config/music_scoring_policy.json | policy.instrumentalOnly | no reader found |
| build/config/music_scoring_policy.json | policy.vocalsRequireUserPolicyChange | no reader found |
| build/config/music_scoring_policy.json | policy.intentionalSilenceMustBePlanned | no reader found |
| build/config/music_scoring_policy.json | policy.unplannedTimelineGapsAllowed | no reader found |
| build/config/music_scoring_policy.json | mixDefaults.truePeakDbtpMax | no reader found |
| build/config/music_scoring_policy.json | promptRules | no reader found |
| build/config/narrative_intelligence.json | openLoops.maxConcurrentDefault | no reader found |
| build/config/narrative_intelligence.json | openLoops.maxConcurrentSensitive | no reader found |
| build/config/narrative_intelligence.json | openLoops.mustHave | no reader found |
| build/config/narrative_intelligence.json | payoff.minimumEvidenceRelation | no reader found |
| build/config/narrative_intelligence.json | payoff.allowMultiStep | no reader found |
| build/config/narrative_intelligence.json | chaptering.restartPurpose | no reader found |
| build/config/narrative_intelligence.json | sensitiveContent.disableEngagementBait | no reader found |
| build/config/narrative_intelligence.json | sensitiveContent.avoidArtificialSuspense | no reader found |
| build/config/niche_media_semantics.json | _owner | no reader found |
| build/config/niche_media_semantics.json | _why | no reader found |
| build/config/niche_media_semantics.json | _resolution | no reader found |
| build/config/omniroute_free_lane_sources.json | sources.firecrawl | no reader found |
| build/config/omniroute_free_lane_sources.json | sources.jina-reader | no reader found |
| build/config/omniroute_free_lane_sources.json | sources.sambanova | no reader found |
| build/config/presenter_modes.json | modes.hybrid_avatar | no reader found |
| build/config/presenter_modes.json | safeLayout.minimumFaceInsetPx1080p | no reader found |
| build/config/presenter_modes.json | safeLayout.captionCollisionForbidden | no reader found |
| build/config/presenter_modes.json | safeLayout.sourceLabelCollisionForbidden | no reader found |
| build/config/presenter_modes.json | safeLayout.trackedAnnotationCollisionForbidden | no reader found |
| build/config/presenter_modes.json | safeLayout.evidenceOcclusionForbidden | no reader found |
| build/config/provider_capabilities.json | catalogEvidence | no reader found |
| build/config/provider_capabilities.json | catalogEvidence.geminiModelsEndpoint | no reader found |
| build/config/provider_capabilities.json | catalogEvidence.agentSpaceModelsEndpoint | no reader found |
| build/config/provider_capabilities.json | mediaProviders.docsReadAt | no reader found |
| build/config/provider_capabilities.json | mediaProviders.contentClasses | no reader found |
| build/config/provider_contracts.json | policy.enabledSearchProviderRequiresAdapter | no reader found |
| build/config/provider_contracts.json | policy.emptyAdapterIsNotSuccess | no reader found |
| build/config/provider_contracts.json | policy.directMediaMustBeResolvedBeforeReview | no reader found |
| build/config/provider_contracts.json | policy.paginationMetadataMustBeRecorded | no reader found |
| build/config/provider_contracts.json | policy.rightsUnknownFailsClosed | no reader found |
| build/config/provider_contracts.json | providerContractVersion | no reader found |
| build/config/provider_docs_audit.json | sharedFixes | no reader found |
| build/config/provider_qualification_policy.json | negativeReasons | no reader found |
| build/config/provider_rate_limits.json | catalogKind | no reader found |
| build/config/provider_rate_limits.json | automaticDailyRefresh | no reader found |
| build/config/provider_rate_limits.json | mediaAcquisition.observedBatchEvidence | no reader found |
| build/config/provider_rate_limits.json | geminiPerKeyModels | no reader found |
| build/config/provider_rate_limits.json | geminiPerKeyModels.gemini-embedding-1 | no reader found |
| build/config/provider_rate_limits.json | geminiPerKeyModels.gemini-embedding-001 | no reader found |
| build/config/provider_rate_limits.json | geminiPerKeyModels.gemini-3.5-transcribe | no reader found |
| build/config/provider_rate_limits.json | geminiPerKeyModels.gemini-3.8-live-extended-thinking | no reader found |
| build/config/provider_rate_limits.json | geminiPerKeyModels.gemini-2.5-flash-native-audio-dialog | no reader found |
| build/config/provider_rate_limits.json | geminiPerKeyModels.gemini-3.5-transcribe-live | no reader found |
| build/config/provider_rate_limits.json | geminiPerKeyModels.gemini-2.5-flash-preview-tts | no reader found |
| build/config/provider_rate_limits.json | geminiPerKeyModels.gemini-2.5-pro-preview-tts | no reader found |
| build/config/provider_rate_limits.json | geminiPerKeyModels.gemini-3.1-flash-tts-preview | no reader found |
| build/config/provider_rate_limits.json | geminiPerKeyModels.gemini-3.8-flash-tts | no reader found |
| build/config/provider_rate_limits.json | geminiPerKeyModels.gemini-3.8-flash-lite-tts | no reader found |
| build/config/provider_rate_limits.json | publishedLimits.gemini-embedding-1 | no reader found |
| build/config/provider_rate_limits.json | publishedLimits.gemini-embedding-001 | no reader found |
| build/config/provider_rate_limits.json | publishedLimits.gemini-3.5-transcribe | no reader found |
| build/config/provider_rate_limits.json | publishedLimits.gemini-3.8-live-extended-thinking | no reader found |
| build/config/provider_rate_limits.json | publishedLimits.gemini-2.5-flash-native-audio-dialog | no reader found |
| build/config/provider_rate_limits.json | publishedLimits.gemini-3.5-transcribe-live | no reader found |
| build/config/provider_rate_limits.json | publishedLimits.gemini-2.5-flash-preview-tts | no reader found |
| build/config/provider_rate_limits.json | publishedLimits.gemini-2.5-pro-preview-tts | no reader found |
| build/config/provider_rate_limits.json | publishedLimits.gemini-3.1-flash-tts-preview | no reader found |
| build/config/provider_rate_limits.json | publishedLimits.gemini-3.8-flash-tts | no reader found |
| build/config/provider_rate_limits.json | publishedLimits.gemini-3.8-flash-lite-tts | no reader found |
| build/config/provider_rate_limits.json | effectiveLimits.gemini-embedding-1 | no reader found |
| build/config/provider_rate_limits.json | effectiveLimits.gemini-embedding-001 | no reader found |
| build/config/provider_rate_limits.json | effectiveLimits.gemini-3.5-transcribe | no reader found |
| build/config/provider_rate_limits.json | effectiveLimits.gemini-3.8-live-extended-thinking | no reader found |
| build/config/provider_rate_limits.json | effectiveLimits.gemini-2.5-flash-native-audio-dialog | no reader found |
| build/config/provider_rate_limits.json | effectiveLimits.gemini-3.5-transcribe-live | no reader found |
| build/config/provider_rate_limits.json | effectiveLimits.gemini-2.5-flash-preview-tts | no reader found |
| build/config/provider_rate_limits.json | effectiveLimits.gemini-2.5-pro-preview-tts | no reader found |
| build/config/provider_rate_limits.json | effectiveLimits.gemini-3.1-flash-tts-preview | no reader found |
| build/config/provider_rate_limits.json | effectiveLimits.gemini-3.8-flash-tts | no reader found |
| build/config/provider_rate_limits.json | effectiveLimits.gemini-3.8-flash-lite-tts | no reader found |
| build/config/provider_rate_limits.json | requiredQualificationStatus | no reader found |
| build/config/provider_rate_limits.json | finalReviewReservation.modelPattern | no reader found |
| build/config/provider_rate_limits.json | finalReviewReservation.requestsPerKey | no reader found |
| build/config/provider_rate_limits.json | geminiAdmission.rpmFactor | no reader found |
| build/config/provider_rate_limits.json | geminiAdmission.finalFlashRpdPerKey | no reader found |
| build/config/provider_rate_limits.json | toolQuotas | no reader found |
| build/config/provider_rate_limits.json | toolQuotas.mapsGrounding | no reader found |
| build/config/provider_rate_limits.json | toolQuotas.searchGrounding | no reader found |
| build/config/provider_registry.json | policy.zeroCandidatesIsSearchFailure | no reader found |
| build/config/provider_registry.json | policy.unknownRightsFailClosed | no reader found |
| build/config/provider_registry.json | policy.allowedLicenses | no reader found |
| build/config/provider_registry.json | policy.searchMode | no reader found |
| build/config/provider_registry.json | policy.selectionMode | no reader found |
| build/config/provider_registry.json | policy.searchIntentRequiredFields | no reader found |
| build/config/provider_registry.json | policy.firstResultSelectionForbidden | no reader found |
| build/config/provider_registry.json | policy.minimumDistinctQueryFamilies | no reader found |
| build/config/provider_registry.json | policy.requiredSearchPassRoles | no reader found |
| build/config/provider_registry.json | policy.minimumQueriesPerSearchPass | no reader found |
| build/config/provider_registry.json | policy.placeholderQueriesForbidden | no reader found |
| build/config/provider_registry.json | policy.generationRequiresAttestedExhaustion | no reader found |
| build/config/provider_registry.json | policy.documentarySourcingProfile | no reader found |
| build/config/provider_registry.json | policy.documentaryRequiredSearchRoles | no reader found |
| build/config/provider_registry.json | policy.documentaryEvidenceFirst | no reader found |
| build/config/provider_registry.json | policy.minimumComparativeRejections | no reader found |
| build/config/render_backends.json | resources.minContainers | no reader found |
| build/config/render_backends.json | billingRates | no reader found |
| build/config/render_backends.json | billingRates.coreSecondUsd | no reader found |
| build/config/render_backends.json | billingRates.gibSecondUsd | no reader found |
| build/config/review_gateway_policy.json | catalogRefreshTtlSeconds | no reader found |
| build/config/review_gateway_policy.json | geminiFreeTier | no reader found |
| build/config/review_gateway_policy.json | geminiFreeTier.perKeyProjectQuota | no reader found |
| build/config/review_gateway_policy.json | geminiFreeTier.safetyFactor | no reader found |
| build/config/review_gateway_policy.json | geminiFreeTier.mediaPayloadCaps | no reader found |
| build/config/review_gateway_policy.json | routing.duplicateJudgmentOnlyFor | no reader found |
