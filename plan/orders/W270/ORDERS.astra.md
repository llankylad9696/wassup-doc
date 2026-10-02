# Approved build-time lane work orders

=== ORDER W272 ===
Kind: architecture  
Worker: gpt-6-astra  
Title: Freeze W260 integration baseline and retained Hoover evidence

**Goal:** Establish the migration base from HEAD and preserve retained S01–S08/S05 evidence.

**Files/modules to touch:**
- `plan/orders/W260/W260.report.md`
- `scripts/EP001/`
- retained S01–S08 manifests and hashes
- `build/config/`
- `build/tools/lib/stage_input_fingerprint.mjs`

**Schemas/fields:** Record `engineCommit`, artifact hashes, script hash, narration hash, transcript hash, and baseline report hash.

**Acceptance tests:** Direct `build/test/stage_input_fingerprint.test.mjs`; direct retained-artifact hash test created in `build/test/hoover_retained_hashes.test.mjs`.

**Integration-time suites:** Full W260 integration suite; child-process orchestration and `node --test` aggregators run by Director.

**Dependencies:** None.  
**Out of scope:** Re-running S01–S08; alignment changes; provider calls.  
**Report:** `W272-READY-TO-SHIP: yes|no`

=== ORDER W273 ===
Kind: implementation  
Worker: gpt-6-astra  
Title: Add RunConfigV1, artifact manifests, work-unit keys, and common errors

**Goal:** Implement content-addressed run identity and typed failure boundaries.

**Files/modules to touch:**
- `build/tools/lib/stage_input_fingerprint.mjs`
- `build/tools/lib/artifact_manifest.mjs`
- `build/tools/lib/work_unit_key.mjs`
- `build/schemas/RunConfigV1.schema.json`
- `build/schemas/ArtifactManifestV1.schema.json`
- `build/schemas/CommonErrorV1.schema.json`

**Schemas/fields:** `runId`, `episodeId`, `channelId`, profile/policy hashes, provider contract hashes, input hashes; errors use the approved vocabulary and `retryClass`.

**Acceptance tests:** Direct `build/test/run_config.test.mjs`; `build/test/work_unit_key.test.mjs`; `build/test/common_error.test.mjs`.

**Integration-time suites:** Schema registry and full artifact-DAG validation.

**Dependencies:** W272.  
**Out of scope:** Supervisor migration; provider contracts; model routing.  
**Report:** `W273-READY-TO-SHIP: yes|no`

=== ORDER W274 ===
Kind: implementation  
Worker: gpt-6-astra  
Title: Convert supervisor persistence to append-only artifact references

**Goal:** Replace large mutable stage payloads with indexed artifact references and journal entries.

**Files/modules to touch:**
- `build/tools/lib/autopilot_supervisor.mjs`
- `build/tools/lib/artifact_journal.mjs`
- `build/tools/lib/work_unit_key.mjs`
- `build/schemas/ArtifactJournalEntryV1.schema.json`

**Schemas/fields:** `journalEntryId`, `workUnitId`, `inputHashes`, `outputManifestHash`, `status`, `attempt`, `recoveryAction`, timestamps.

**Acceptance tests:** Direct `build/test/artifact_journal.test.mjs`; `build/test/supervisor_state_reference.test.mjs`.

**Integration-time suites:** Supervisor crash/restart and multi-worker persistence suites.

**Dependencies:** W273.  
**Out of scope:** Provider pagination; render retry policy; production model routing.  
**Report:** `W274-READY-TO-SHIP: yes|no`

=== ORDER W275 ===
Kind: implementation  
Worker: gpt-6-astra  
Title: Add idempotent page, candidate, allocation, and render checkpoints

**Goal:** Ensure completed work units are never repeated after interruption.

**Files/modules to touch:**
- `build/tools/lib/autopilot_supervisor.mjs`
- `build/tools/lib/checkpoint_store.mjs`
- `build/tools/lib/provider_frontier.mjs`
- `build/tools/lib/render_frontier.mjs`

**Schemas/fields:** Idempotency keys for query page, candidate check, allocation, render node; bounded retry and terminal status fields.

**Acceptance tests:** Direct `build/test/checkpoint_store.test.mjs`; `build/test/idempotency_keys.test.mjs`.

**Integration-time suites:** Provider-pagination crash-resume and render-node crash-resume suites.

**Dependencies:** W273–W274.  
**Out of scope:** Live provider probing; treatment qualification; full pipeline execution.  
**Report:** `W275-READY-TO-SHIP: yes|no`

=== ORDER W276 ===
Kind: implementation  
Worker: gpt-6-astra  
Title: Add capability registry status model

**Goal:** Distinguish enabled, qualified, blocked, and deprecated capabilities.

**Files/modules to touch:**
- `build/config/treatment_registry.json`
- `build/tools/lib/capability_registry.mjs`
- `build/schemas/CapabilitySnapshotV1.schema.json`
- `build/schemas/TreatmentQualificationV1.schema.json`

**Schemas/fields:** `status`, `registryHash`, `qualificationRefs`, `engineCommit`, required data kinds, renderer dependencies, fallback treatment IDs.

**Acceptance tests:** Direct `build/test/capability_registry.test.mjs`; `build/test/treatment_status_validation.test.mjs`.

**Integration-time suites:** P00 capability snapshot and profile validation suites.

**Dependencies:** W272.  
**Out of scope:** Rendering fixtures; profile approval; changing `object-3d` to qualified.  
**Report:** `W276-READY-TO-SHIP: yes|no`

=== ORDER W277 ===
Kind: implementation  
Worker: gpt-6-astra  
Title: Add TreatmentQualificationV1 fixture harness

**Goal:** Extend the existing GPU/contact-sheet harness into a repeatable treatment qualification pipeline.

**Files/modules to touch:**
- `build/tools/render_treatment_fixture.mjs`
- `build/tools/lib/treatment_qualification.mjs`
- `build/schemas/TreatmentQualificationV1.schema.json`
- `plan/orders/W271/`

**Schemas/fields:** `fixtureId`, `inputManifestHash`, `renderHash`, output probe, timing/data fidelity checks, Gemini observation receipt, performance metrics, verdict.

**Acceptance tests:** Direct `build/test/treatment_qualification.test.mjs`; direct fixture manifest validator.

**Integration-time suites:** GPU render plus Gemini contact-sheet review, executed by Director.

**Dependencies:** W276; W271 baseline.  
**Out of scope:** Treating Gemini as acceptance authority; qualifying only enabled treatments.  
**Report:** `W277-READY-TO-SHIP: yes|no`

=== ORDER W278 ===
Kind: implementation  
Worker: gpt-6-astra  
Title: Qualify 3D and depth/camera treatment family

**Goal:** Qualify the 3D/camera family, including executable real-model and fallback paths.

**Files/modules to touch:**
- `build/config/treatment_registry.json`
- `build/tools/render_treatment_fixture.mjs`
- treatment implementations for `object-3d`, `camera-rig-depth-stack`, `parallax-zoom`, `parallax-unzoom`, `push-in`, `pull-back-reveal`, `rack-focus`, `camera-dolly-zoom`
- `plan/orders/W278/`

**Schemas/fields:** Real Poly Haven/NASA model input, procedural fallback, camera parameters, disclosure policy, renderer dependency.

**Acceptance tests:** Direct `build/test/treatment_3d_schema.test.mjs`; direct camera parameter tests.

**Integration-time suites:** GPU renders and Gemini contact-sheet review; Director owns child-process suites.

**Dependencies:** W277.  
**Out of scope:** Provider discovery; allocation decisions; claiming `object-3d` qualified without visual evidence.  
**Report:** `W278-READY-TO-SHIP: yes|no`

=== ORDER W279 ===
Kind: implementation  
Worker: gpt-6-astra  
Title: Qualify data and motion-graphics treatment family

**Goal:** Qualify all data/motion-graphics treatments, including mandatory count-up and animated chart.

**Files/modules to touch:**
- treatment implementations and schemas for `count-up`, `animated-bar-chart`, `mk-line-graph`, `chart`, `decline-chart`, `number-wheel`, `split-flap-board`, `stat-callout`
- `build/config/treatment_registry.json`
- `plan/orders/W279/`

**Schemas/fields:** Typed values, units, source/claim linkage, number formatting, duration, easing, locale, missing-data behavior.

**Acceptance tests:** Direct `build/test/data_treatment_schema.test.mjs`; direct numeric fidelity tests.

**Integration-time suites:** GPU fixture renders and contact-sheet review.

**Dependencies:** W277.  
**Out of scope:** Inventing data; selecting charts for beats; Opus calls.  
**Report:** `W279-READY-TO-SHIP: yes|no`

=== ORDER W280 ===
Kind: implementation  
Worker: gpt-6-astra  
Title: Qualify map, globe, and locator treatment family

**Goal:** Qualify all map treatments and confirm real coordinate/data execution.

**Files/modules to touch:**
- `map-route`, `map-locator`, `globe-corridor`, `map-choropleth`
- `build/config/treatment_registry.json`
- map data adapters and fixture manifests
- `plan/orders/W280/`

**Schemas/fields:** Coordinates, CRS, route geometry, labels, source/data hash, zoom bounds, fallback behavior.

**Acceptance tests:** Direct `build/test/map_treatment_schema.test.mjs`; coordinate/CRS validation tests.

**Integration-time suites:** GPU renders with Hoover route/locator fixtures and Gemini review.

**Dependencies:** W277.  
**Out of scope:** Live USGS discovery; unverified geographic claims; profile approval.  
**Report:** `W280-READY-TO-SHIP: yes|no`

=== ORDER W281 ===
Kind: implementation  
Worker: gpt-6-astra  
Title: Qualify annotation, overlay, tracking, lower-third, and title family

**Goal:** Qualify all annotations/overlays/lower thirds, with tracking as a hard precondition.

**Files/modules to touch:**
- `tracked-annotation`, lower-third, `stat-callout`, labels, arrows, titles
- tracking worker and transform mapping modules
- `build/schemas/TrackingResultV1.schema.json`
- `plan/orders/W281/`

**Schemas/fields:** `sourceMediaHash`, tracker version, confidence/coverage threshold, transform mapping, entity ID, readability duration.

**Acceptance tests:** Direct `build/test/tracking_result.test.mjs`; direct overlay density/readability tests.

**Integration-time suites:** Render-after-crop/speed-change tracking suite and visual review.

**Dependencies:** W277.  
**Out of scope:** Applying tags to untracked footage; semantic acceptance by Gemini.  
**Report:** `W281-READY-TO-SHIP: yes|no`

=== ORDER W282 ===
Kind: implementation  
Worker: gpt-6-astra  
Title: Qualify transition, grade, title, comparison, and wipe family

**Goal:** Qualify all transitions/grades/titles, including before-after and comparison paths.

**Files/modules to touch:**
- `before-after-wipe`, `comparison-split`, `comparison`
- transition, grade, title implementations
- `build/config/treatment_registry.json`
- `plan/orders/W282/`

**Schemas/fields:** Paired comparable inputs, color-space policy, transition duration, title-safe bounds, source hashes.

**Acceptance tests:** Direct `build/test/comparison_treatment.test.mjs`; direct color/title parameter tests.

**Integration-time suites:** GPU transition renders and post-render visual review.

**Dependencies:** W277.  
**Out of scope:** Selecting comparisons without paired inputs; unqualified bespoke effects.  
**Report:** `W282-READY-TO-SHIP: yes|no`

=== ORDER W283 ===
Kind: implementation  
Worker: gpt-6-astra  
Title: Qualify remaining 62-treatment inventory and publish coverage receipt

**Goal:** Qualify every remaining treatment in the registry, not merely the Monday critical-path set.

**Files/modules to touch:**
- `build/config/treatment_registry.json`
- all treatment modules not covered by W278–W282
- `plan/orders/W283/`
- `build/schemas/TreatmentQualificationIndexV1.schema.json`

**Schemas/fields:** One `TreatmentQualificationV1` per treatment; family, verdict, limitations, fixture hash, renderer/tool hashes.

**Acceptance tests:** Direct `build/test/all_treatments_qualified.test.mjs`; registry-to-receipt completeness test.

**Integration-time suites:** Full 62-treatment GPU qualification matrix and Gemini contact-sheet review.

**Dependencies:** W278–W282.  
**Out of scope:** Marking a treatment qualified from registry `enabled: true`; changing user-approved profile rules.  
**Report:** `W283-READY-TO-SHIP: yes|no`

=== ORDER W284 ===
Kind: design  
Worker: gpt-6-astra  
Title: Build ChannelProfileProposalV1 and evidence package

**Goal:** Produce a channel-level profile proposal from competitor/outlier observations without importing competitor media.

**Files/modules to touch:**
- channel builder modules
- `build/schemas/ChannelProfileProposalV1.schema.json`
- `build/schemas/ChannelEvidenceV1.schema.json`
- `build/config/treatment_registry.json`

**Schemas/fields:** Essential/optional/forbidden rules, triggers, treatment families, spacing, cooldowns, required data kinds, fallback IDs, evidence references.

**Acceptance tests:** Direct `build/test/channel_profile_proposal.test.mjs`; unsupported-evidence rejection test.

**Integration-time suites:** Competitor evidence collector and profile proposal review.

**Dependencies:** W276.  
**Out of scope:** Activating a profile; selecting episode assets; production Opus routing.  
**Report:** `W284-READY-TO-SHIP: yes|no`

=== ORDER W285 ===
Kind: architecture  
Worker: gpt-6-astra  
Title: Approve and validate ChannelProfileV2

**Goal:** Convert the approved proposal into a hashed executable profile.

**Files/modules to touch:**
- channel builder approval/validator
- `build/schemas/ChannelProfileV2.schema.json`
- `build/config/channel_profiles.json`
- `build/config/treatment_registry.json`

**Schemas/fields:** `status: APPROVED`, registry snapshot hash, qualification refs, rights policy, fallback policy, density/pacing limits.

**Acceptance tests:** Direct `build/test/channel_profile_validator.test.mjs`; disabled/unqualified/unsatisfiable-rule tests.

**Integration-time suites:** Profile approval and registry snapshot integration suite.

**Dependencies:** W284, W276, W283.  
**Out of scope:** User approval itself; changing mandatory treatment policy without approval.  
**Report:** `W285-READY-TO-SHIP: yes|no`

=== ORDER W286 ===
Kind: mechanical  
Worker: gpt-6-luna  
Title: Expand provider contracts to authoritative CandidateV2 and QueryVariantV1

**Goal:** Make provider contracts executable and remove undocumented query/technical assumptions.

**Files/modules to touch:**
- `build/config/provider_contracts.json`
- `build/tools/lib/provider_clients.mjs`
- `build/tools/lib/providers/archival_sources.mjs`
- provider normalizer modules
- `build/schemas/CandidateV2.schema.json`
- `build/schemas/QueryVariantV1.schema.json`

**Schemas/fields:** Request/response paths, query limits, filters, pagination, rights, MIME, codec, dimensions, duration, direct URL, error classes.

**Acceptance tests:** Direct `build/test/provider_contract_schema.test.mjs`; fixture-local contract tests.

**Integration-time suites:** Full provider adapter contract suite run by Director.

**Dependencies:** W273.  
**Out of scope:** Live probes; provider routing policy; accepting unknown rights.  
**Report:** `W286-READY-TO-SHIP: yes|no`

=== ORDER W287 ===
Kind: facts  
Worker: gpt-6-luna  
Title: Run enabled-provider live and fixture qualification probes

**Goal:** Probe every retained enabled provider with one small free request and record typed results.

**Files/modules to touch:**
- `build/tools/provider_probe.mjs`
- `build/config/provider_contracts.json`
- `plan/orders/W287/`
- provider qualification receipt schemas

**Schemas/fields:** Provider ID, endpoint, request hash, response hash, observed paths, limits, rights/technical evidence, verdict, error code.

**Acceptance tests:** Direct `build/test/provider_probe_receipt.test.mjs`; fixture-local probe tests.

**Integration-time suites:** Live probe matrix, executed by Director due child-process restrictions.

**Dependencies:** W286.  
**Out of scope:** Paid requests; dispatching unqualified providers; removing providers from the registry.  
**Report:** `W287-READY-TO-SHIP: yes|no`

=== ORDER W288 ===
Kind: mechanical  
Worker: gpt-6-luna  
Title: Implement provider-specific query builders and protected-context widening

**Goal:** Enforce provider query limits and preserve protected entity/context during widening.

**Files/modules to touch:**
- `build/tools/lib/query_builder.mjs`
- provider-specific query builder modules
- `build/config/provider_contracts.json`
- `build/schemas/QueryVariantV1.schema.json`

**Schemas/fields:** Provider ID, requirement ID, variant ID, structured params, protected context, effective max chars, contract hash, cursor.

**Acceptance tests:** Direct `build/test/query_builder_limits.test.mjs`; canonical-key and protected-context tests.

**Integration-time suites:** Full retained-provider query matrix and widening suite.

**Dependencies:** W286; P03 requirement schema may be consumed but not required.  
**Out of scope:** Batch orchestration; editorial query choice; Opus calls.  
**Report:** `W288-READY-TO-SHIP: yes|no`

=== ORDER W289 ===
Kind: implementation  
Worker: gpt-6-astra  
Title: Replace S12 batch orchestration with page/candidate frontiers

**Goal:** Implement P04 discovery as checkpointed, requirement-driven frontiers.

**Files/modules to touch:**
- `build/tools/lib/provider_frontier.mjs`
- `build/tools/lib/provider_clients.mjs`
- `build/tools/p04_discovery.mjs`
- `build/schemas/QueryLedgerV2.schema.json`
- `build/schemas/CandidateLedgerV2.schema.json`

**Schemas/fields:** Requirement/provider/query/page/candidate keys, cursors, raw response hashes, normalized candidate IDs, typed failures.

**Acceptance tests:** Direct `build/test/p04_frontier.test.mjs`; direct page-resume test.

**Integration-time suites:** S12 replacement, provider pagination crash-resume, and rate-limit deferral.

**Dependencies:** W275, W286–W288.  
**Out of scope:** Candidate acceptance; allocation; global retries.  
**Report:** `W289-READY-TO-SHIP: yes|no`

=== ORDER W290 ===
Kind: implementation  
Worker: gpt-6-astra  
Title: Convert adapters to CandidateV2 and quarantine unknown fields

**Goal:** Normalize every provider response without guessing absent, unknown, invalid, or inapplicable values.

**Files/modules to touch:**
- `build/tools/lib/provider_clients.mjs`
- `build/tools/lib/providers/archival_sources.mjs`
- all provider normalizers
- `build/tools/lib/candidate_normalizer.mjs`
- `build/schemas/CandidateCheckV1.schema.json`

**Schemas/fields:** Required CandidateV2 fields and four-state field values: `ABSENT`, `UNKNOWN`, `NOT_APPLICABLE`, `INVALID`, `VALUE`.

**Acceptance tests:** Direct `build/test/candidate_normalizer.test.mjs`; malformed MIME/direct-URL/rights tests.

**Integration-time suites:** All fixture-provider normalization suites.

**Dependencies:** W286.  
**Out of scope:** Relevance adjudication; final rights approval; provider probing.  
**Report:** `W290-READY-TO-SHIP: yes|no`

=== ORDER W291 ===
Kind: implementation  
Worker: gpt-6-astra  
Title: Add P05 rights, technical, relevance, and capability workers

**Goal:** Validate candidates independently and fail closed on rights, technical, relevance, or treatment capability.

**Files/modules to touch:**
- `build/tools/lib/candidate_checks.mjs`
- existing S15 review/policy logic
- `build/tools/lib/media_probe.mjs`
- `build/schemas/RejectionLedgerV2.schema.json`
- `build/schemas/UncertaintyLedgerV1.schema.json`

**Schemas/fields:** Check type/status, evidence refs, Gemini observation, Luna score/extraction fields, Opus adjudication receipt, treatment compatibility.

**Acceptance tests:** Direct `build/test/candidate_checks.test.mjs`; unknown-rights and thumbnail-only rejection tests.

**Integration-time suites:** Full P05 worker suite; Gemini observation runs by Director.

**Dependencies:** W290, W276, W287.  
**Out of scope:** Gemini acceptance; invented candidate fields; allocation.  
**Report:** `W291-READY-TO-SHIP: yes|no`

=== ORDER W292 ===
Kind: implementation  
Worker: gpt-6-astra  
Title: Add P06 real inventory summary, signature coverage, and gate

**Goal:** Summarize only validated inventory and expose base/signature/overlay/data/treatment coverage separately.

**Files/modules to touch:**
- `build/tools/lib/inventory_summary.mjs`
- `build/schemas/InventorySummaryV1.schema.json`
- `build/schemas/CoverageMatrixV1.schema.json`
- `build/schemas/InventoryGateV1.schema.json`

**Schemas/fields:** Usable IDs by kind, provenance, rights/technical/relevance state, duration, treatment options, signature coverage, terminal gaps.

**Acceptance tests:** Direct `build/test/inventory_summary.test.mjs`; pending/rejected/proxy-only exclusion tests.

**Integration-time suites:** P04→P06 synthetic pipeline and stale-candidate invalidation.

**Dependencies:** W291.  
**Out of scope:** Beat allocation; widening; accepting unqualified treatments.  
**Report:** `W292-READY-TO-SHIP: yes|no`

=== ORDER W293 ===
Kind: implementation  
Worker: gpt-6-astra  
Title: Convert S06 to ScriptPackageV2 and add contextual fields

**Goal:** Preserve retained prose while adding claims, entities, aliases, era, place, action, sources, and negative context.

**Files/modules to touch:**
- `scripts/EP001/script.md`
- S06 conversion modules
- `build/schemas/ScriptPackageV2.schema.json`
- `build/tools/lib/script_package.mjs`

**Schemas/fields:** Ordered chapters/beats, claims, entities, aliases, dates, places, actions, source refs, pronunciations, negative context, standards status.

**Acceptance tests:** Direct `build/test/script_package.test.mjs`; no-keyword-only requirement fixture.

**Integration-time suites:** Retained S06 conversion and evidence validation.

**Dependencies:** W273, W272.  
**Out of scope:** Rewriting retained script prose; candidate selection; phoneme alignment.  
**Report:** `W293-READY-TO-SHIP: yes|no`

=== ORDER W294 ===
Kind: mechanical  
Worker: gpt-6-luna  
Title: Add NarrationAlignmentV1 retained-artifact adapter

**Goal:** Validate and retain word-level alignment as the sole pacing source of truth.

**Files/modules to touch:**
- `build/tools/lib/narration_alignment.mjs`
- `build/schemas/NarrationAlignmentV1.schema.json`
- retained S05 transcript/audio adapters
- `build/tools/lib/stage_input_fingerprint.mjs`

**Schemas/fields:** Audio hash, duration, sample rate, ordered word records with `wordId`, text, start/end, confidence, chapter boundaries, provenance.

**Acceptance tests:** Direct `build/test/narration_alignment.test.mjs`; retained S05 word-timing validation.

**Integration-time suites:** S05 retained-artifact validation and alignment gate suite.

**Dependencies:** W273, W272.  
**Out of scope:** Phoneme records, phoneme aligner, phoneme gate, retranscription.  
**Report:** `W294-READY-TO-SHIP: yes|no`

=== ORDER W295 ===
Kind: architecture  
Worker: gpt-6-astra  
Title: Add word-alignment gate and execution ordering

**Goal:** Make P01→P02→P03 ordering executable, with word alignment required before timing-dependent work.

**Files/modules to touch:**
- `build/tools/execution_map.mjs`
- `build/tools/lib/stage_gates.mjs`
- `build/schemas/RequirementDerivationReceiptV1.schema.json`
- `worker_orchestration.json` if applicable

**Schemas/fields:** Alignment hash, word frontier, stage prerequisites, `MISSING_FIELD`, `STALE_CHECKPOINT`.

**Acceptance tests:** Direct `build/test/alignment_gate.test.mjs`; timing-stage rejection without valid words.

**Integration-time suites:** Full execution-DAG gate suite.

**Dependencies:** W293–W294.  
**Out of scope:** Any phoneme artifact or phoneme route.  
**Report:** `W295-READY-TO-SHIP: yes|no`

=== ORDER W296 ===
Kind: implementation  
Worker: gpt-6-astra  
Title: Add P03 contextual requirements and TreatmentOpportunityV2 derivation

**Goal:** Derive semantic requirements and treatment opportunities from script fields and word spans, not keywords.

**Files/modules to touch:**
- `build/tools/p03_requirements.mjs`
- `build/schemas/VisualRequirementV1.schema.json`
- `build/schemas/VisualRequirementSetV1.schema.json`
- `build/schemas/TreatmentOpportunityV2.schema.json`

**Schemas/fields:** Claim/source span, word IDs, entity, era, place, actions, negative context, protected query context, candidate/fallback treatment IDs, word timing.

**Acceptance tests:** Direct `build/test/p03_requirements.test.mjs`; Hoover “workers” disambiguation test.

**Integration-time suites:** P01→P03 synthetic contextual derivation suite.

**Dependencies:** W285, W293, W294, W295.  
**Out of scope:** Asset lookup; visual fact inference; treatment acceptance.  
**Report:** `W296-READY-TO-SHIP: yes|no`

=== ORDER W297 ===
Kind: implementation  
Worker: gpt-6-astra  
Title: Add P04 multimodal discovery and MotionOptionLedgerV1

**Goal:** Discover archival, contemporary, map, data, 3D, audio, HyperFrames, and eligible generated options in parallel.

**Files/modules to touch:**
- `build/tools/p04_discovery.mjs`
- `build/schemas/MotionOptionLedgerV1.schema.json`
- `build/schemas/DataSourceLedgerV1.schema.json`
- provider routing configuration

**Schemas/fields:** Requirement/provider/query/page keys, candidate IDs, executable treatment IDs, data-source hashes, audio options, generation eligibility.

**Acceptance tests:** Direct `build/test/p04_discovery_routing.test.mjs`; Hoover 3D/map/audio query tests.

**Integration-time suites:** P04 frontier execution and provider cooldown handling.

**Dependencies:** W287–W289, W296.  
**Out of scope:** Editorial allocation; generation execution; accepting unqualified options.  
**Report:** `W297-READY-TO-SHIP: yes|no`

=== ORDER W298 ===
Kind: implementation  
Worker: gpt-6-astra  
Title: Add P07a base/signature allocation with production Opus routing

**Goal:** Allocate only validated IDs and qualified treatments; use Opus 5.5 in production, Astra only for build-time lane work.

**Files/modules to touch:**
- `build/tools/p07_base_allocation.mjs`
- `build/schemas/StoryboardAllocationV1.schema.json`
- `build/schemas/BeatAllocationV1.schema.json`
- `build/config/llm_routing.json`

**Schemas/fields:** `beatId`, word-based start/end, candidate/treatment IDs, opportunity IDs, rationale, fallback chain, parameter options, Opus budget receipt.

**Acceptance tests:** Direct `build/test/p07_base_allocation.test.mjs`; no-fabricated-ID and mandatory-signature tests.

**Integration-time suites:** Opus compact-option allocation suite; production routing suite.

**Dependencies:** W292, W296, W297.  
**Out of scope:** Phoneme timing; overlay tracking; Luna editorial decisions.  
**Report:** `W298-READY-TO-SHIP: yes|no`

=== ORDER W304 ===
Kind: implementation  
Worker: gpt-6-astra  
Title: Add P07b overlay resolution, tracking, density, and readability validation

**Goal:** Resolve overlays only after base media is fixed and require valid tracking evidence.

**Files/modules to touch:**
- `build/tools/p07_overlay_resolution.mjs`
- `build/tools/tracking_worker.mjs`
- `build/schemas/OverlayResolutionV1.schema.json`
- `build/schemas/TrackingResultV1.schema.json`

**Schemas/fields:** Candidate/media hash, tracker version, confidence/coverage, transform mapping, overlay density, word-timed readability, cooldown groups.

**Acceptance tests:** Direct `build/test/p07_overlay.test.mjs`; failed-tracker and transformed-coordinate tests.

**Integration-time suites:** Opus overlay pass with compact options; render-space tracking suite.

**Dependencies:** W298, W281.  
**Out of scope:** Tags without tracking; Gemini acceptance; arbitrary overlay data.  
**Report:** `W304-READY-TO-SHIP: yes|no`

=== ORDER W300 ===
Kind: implementation  
Worker: gpt-6-astra  
Title: Add P08 bounded widening and gap-resolution receipts

**Goal:** Resolve only affected gaps using code widening and constrained Opus choices.

**Files/modules to touch:**
- `build/tools/p08_gap_resolution.mjs`
- `build/schemas/GapResolutionV1.schema.json`
- `build/schemas/TerminalGapLedgerV1.schema.json`
- `build/config/llm_routing.json`

**Schemas/fields:** Original requirement, completed variants, providers tried, rejection reasons, protected context, allowable widening, Opus decision receipt, terminal code.

**Acceptance tests:** Direct `build/test/p08_gap_resolution.test.mjs`; no-repeat-query and quota-exhaustion tests.

**Integration-time suites:** Targeted gap recovery and Opus outage pause suite.

**Dependencies:** W288, W292, W298, W304.  
**Out of scope:** Silent generation of evidence/action; model substitution when Opus is unavailable.  
**Report:** `W300-READY-TO-SHIP: yes|no`

=== ORDER W301 ===
Kind: implementation  
Worker: gpt-6-astra  
Title: Split audio discovery from final music/SFX cue placement

**Goal:** Keep P04 audio discovery parallel while placing final cues after allocation.

**Files/modules to touch:**
- `build/tools/p09_audio_plan.mjs`
- `build/schemas/MusicPlanV2.schema.json`
- `build/schemas/SfxPlanV2.schema.json`
- `build/schemas/AudioCuePlanV1.schema.json`

**Schemas/fields:** Audio candidate IDs, rights receipts, word-timed cue ranges, fades, levels, silence policy, provenance.

**Acceptance tests:** Direct `build/test/audio_plan.test.mjs`; rights/timing mismatch tests.

**Integration-time suites:** Audio discovery and final cue-placement integration suite.

**Dependencies:** W294, W297, W298.  
**Out of scope:** AI33 or unqualified generated audio; phoneme timing; creative routing to Luna.  
**Report:** `W301-READY-TO-SHIP: yes|no`

=== ORDER W302 ===
Kind: implementation  
Worker: gpt-6-astra  
Title: Add P10 lock/compile and RenderGraphV2

**Goal:** Compile validated allocation, treatment, asset, geometry, data, and audio references into a closed render graph.

**Files/modules to touch:**
- `build/tools/p10_lock_compile.mjs`
- `build/tools/lib/render_graph.mjs`
- `build/schemas/StoryboardLockV2.schema.json`
- `build/schemas/RenderGraphV2.schema.json`
- `build/schemas/AssetClosureV1.schema.json`

**Schemas/fields:** Foreign keys, word-based timing, source hashes, treatment parameters, capability snapshot, rights receipts, renderer dependencies.

**Acceptance tests:** Direct `build/test/render_graph_compile.test.mjs`; missing-ID, stale-capability, and invalid-parameter tests.

**Integration-time suites:** Full P07–P10 compile suite.

**Dependencies:** W298–W301.  
**Out of scope:** Rendering; hand edits to compiled data; production editorial decisions.  
**Report:** `W302-READY-TO-SHIP: yes|no`

=== ORDER W303 ===
Kind: integration  
Worker: gpt-6-astra  
Title: Add chapter render, final delivery, routing enforcement, and acceptance gates

**Goal:** Complete P11–P13 and enforce the approved production model policy.

**Files/modules to touch:**
- `build/tools/p11_render_chapters.mjs`
- `build/tools/p12_delivery.mjs`
- `build/tools/p13_finalize.mjs`
- `build/config/llm_routing.json`
- `build/config/worker_orchestration.json`
- `build/test/production_routing.test.mjs`
- `build/test/acceptance_matrix.test.mjs`

**Schemas/fields:** Chapter manifests, QA verdicts, final QA, delivery verification, retention receipt, typed outage paths, model provenance.

**Routing requirements:**
- Remove all current `gpt-6-astra` entries from production routing/orchestration.
- No production route may name `gpt-6-astra` or Sol.
- Opus 5.5 handles creative/editorial decisions and pauses on outage.
- Luna handles bounded extraction/scoring/query expansion only: Codex A, then B, then Agent.Space overflow.
- Gemini/Gemma remains observer-only with `mayAccept: false`.

**Acceptance tests:** Direct `build/test/production_routing.test.mjs`; `build/test/final_delivery_verification.test.mjs`; direct no-substitution/outage tests.

**Integration-time suites:** Director runs:
- chapter render/QA;
- concat and post-concat watch-through;
- full crash-resume matrix;
- synthetic pipeline;
- provider, rights, tracking, no-fabricated-ID, and 3D reachability suites;
- Hoover chapter canary and full restart metrics.

**Dependencies:** W302, W283, W285, W300.  
**Out of scope:** Restarting Hoover automatically; accepting failed mandatory treatments; substituting Luna for Opus.  
**Report:** `W303-READY-TO-SHIP: yes|no`

# === SCHEDULE ===

Maximum concurrency: **10 lanes**

## Wave 1 — start immediately
Start in parallel:
- **W272** baseline
- **W273** RunConfig/artifacts
- **W276** capability registry
- **W284** channel proposal
- **W286** provider contracts
- **W293** ScriptPackageV2
- **W294** word alignment adapter

## Wave 2 — after immediate prerequisites
Start:
- **W274** after W273
- **W275** after W273–W274
- **W277** after W276
- **W287** after W286
- **W288** after W286
- **W290** after W286
- **W295** after W293–W294
- **W285** after W284/W276, subject to user approval

## Wave 3 — qualification and execution infrastructure
Start:
- **W278–W282** in parallel after W277
- **W289** after W275/W286–W288
- **W291** after W290/W276/W287
- **W296** after W285/W293–W295

Keep the maximum at 10 by scheduling W278–W282 in two batches if needed.

## Wave 4 — all-treatment closure and sourcing
Start:
- **W283** after W278–W282
- **W297** after W287–W289/W296
- **W292** after W291
- **W298** after W292/W296/W297
- **W304** after W298/W281

## Wave 5 — compile and canary
Start:
- **W300** after W288/W292/W298/W304
- **W301** after W294/W297/W298
- **W302** after W298–W301

## Wave 6 — final integration
Start:
- **W303** after W283/W285/W300/W302

Director then runs the integration-only suites, in order:

1. Synthetic P00–P10 pipeline.
2. Provider pagination crash-resume.
3. Malformed rights/MIME/direct-URL tests.
4. No-fabricated-ID and tracking-failure tests.
5. 3D reachability and treatment qualification checks.
6. Hoover chapter canary from the retained post-voice boundary.
7. Full Hoover restart only if all mandatory gates pass.

Final timing source is **validated word-level `NarrationAlignmentV1`**. No phoneme aligner or phoneme gate is part of this build.
