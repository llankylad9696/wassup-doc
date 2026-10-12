# W499 - Read-only audit: unreachable S-era modules

## Method and scope

Audited HEAD `afee2c3b06b05998fc77c2f2cd41ee707cf77935`. No engine files were changed. Inventory: **593** non-test modules across top-level `build/tools/*.mjs` and direct `build/tools/lib/*.mjs`. Static roots: all `pNN*.mjs` stage executables, direct `lib/p_*.mjs`, and all 13 `lib/p_stage_gates/P*.mjs` (**71 roots**). Closure follows relative static imports/exports and literal dynamic imports: **285 modules total, 253 within inventory**. Unreachable inventory: **340 modules**.

Literal package-script path matches for unreachable modules: **37**: test:affected -> build/tools/affected_tests.mjs; test:gates -> build/tools/audit_gate_security.mjs; autopilot -> build/tools/autopilot.mjs; autopilot:status -> build/tools/autopilot_status.mjs; channel:propose -> build/tools/channel_profile.mjs; channel:approve -> build/tools/channel_profile.mjs; credentials:status -> build/tools/credentials_status.mjs; engine:release -> build/tools/engine_release.mjs; maintenance:daily -> build/tools/maintenance_daily.mjs; gate:evidence:migrate -> build/tools/migrate_gate_evidence.mjs; pipeline:migrate -> build/tools/migrate_p_pipeline.mjs; mode -> build/tools/production_mode.mjs; cursor:refresh -> build/tools/refresh_episode_cursor.mjs; resume -> build/tools/refresh_episode_cursor.mjs; resume:audit -> build/tools/resume_audit.mjs; p00 -> build/tools/stage_runner.mjs; p01 -> build/tools/stage_runner.mjs; p02 -> build/tools/stage_runner.mjs; p03 -> build/tools/stage_runner.mjs; p04 -> build/tools/stage_runner.mjs; p05 -> build/tools/stage_runner.mjs; p06 -> build/tools/stage_runner.mjs; p07 -> build/tools/stage_runner.mjs; p08 -> build/tools/stage_runner.mjs; p09 -> build/tools/stage_runner.mjs; p10 -> build/tools/stage_runner.mjs; p11 -> build/tools/stage_runner.mjs; pipeline:migrate -> build/tools/stage_runner.mjs; autopilot -> build/tools/stage_runner.mjs; mode -> build/tools/stage_runner.mjs; p12 -> build/tools/stage_runner.mjs; p13 -> build/tools/stage_runner.mjs; stage:timing -> build/tools/stage_timing.mjs; state -> build/tools/state.mjs; verify:pipeline -> build/tools/state.mjs; voices -> build/tools/tts_ai33.mjs; lint:architecture -> build/tools/validate_architecture.mjs. This counts script targets such as standalone commands and the stage runner. Computed commands/imports are not counted. Reachability does not prove production invocation. Classification below uses only repository evidence found; no conclusion about complete real-episode use is inferred. Stage contracts come from `production/EXECUTION_MAP.json`.

## Findings and disposition

| Module | Purpose | Validation/use evidence | P equivalent | Candidate P stage and classification |
|---|---|---|---|---|
| `build/tools/analyze_reference_videos.mjs` | Analyzes locally supplied reference videos into a research analysis folder. | Source lines 6-14 show input/output setup. No test/use evidence or P equivalent established. | No equivalent located. | No stage established. **UNKNOWN** |
| `build/tools/audit_content_dupe.mjs` | Detects duplicate simultaneous on-screen text that rectangle collision checks miss. | Ep007 post-mortem rationale at build/tools/audit_content_dupe.mjs:2-8; legacy audit_all calls it unconditionally at build/tools/audit_all.mjs:713. No dedicated functional test found. | No equivalent located. | P07 allocation/overlay review or P10 lock validation. **CARRY** |
| `build/tools/audit_final_watchthrough.mjs` | Builds/verifies sampled final-watchthrough artifacts. | P12 binds pass/review at build/tools/p12_delivery.mjs:45-48; standalone imports shared helper at build/tools/audit_final_watchthrough.mjs:9-10. | Superseded as cited. | No carry-forward; P replacement cited. **OBSOLETE** |
| `build/tools/audit_sequence.mjs` | Checks timeline-wide reuse, long still-image runs, repeated media tiers, location adjacency, and creator adjacency. | Source lines 2-7 state it runs in the legacy storyboard lock; build/tools/storyboard.mjs:815 spawns it and refuses lock on failure. No dedicated test found. | No equivalent located. | P07 after allocation and before review. **CARRY** |
| `build/tools/author_media_shortlist.mjs` | Produces deterministic per-beat candidate shortlists for review. | Legacy test_s14_batch_integrity.mjs references producer and contract at lines 72,116,377. | Superseded as cited. | No carry-forward; P replacement cited. **OBSOLETE** |
| `build/tools/lib/look_grade.mjs` | Generates deterministic 33-cube LUTs and applies FFmpeg color looks with color-space protections. | Legacy test_w29_vis.mjs imports it at line 13 and exercises LUT/application at lines 66-74. | No equivalent located. | P10 materialization or P11 render. **CARRY** |
| `build/tools/lib/media_enhance.mjs` | Provides policy-driven still enhancement, watermark/overlay detection, and derivative eviction. | Legacy test_w29_vis.mjs imports at line 10 and exercises paths at lines 29-42. | Partial/weaker equivalent as cited. | P08 post-materialization and before final asset review. **IMPROVE** |
| `build/tools/lib/media_geometry.mjs` | Measures source geometry, resolves framing, fingerprints images, finds visual near-duplicates, and checks evidence timing. | Legacy test_w29_vis.mjs imports it at line 14. The crop-risk rationale is in source lines 1-14. | Partial/weaker equivalent as cited. | P11 apply resolved framing; bind in P10. **IMPROVE** |
| `build/tools/llm_review_final_watchthrough.mjs` | Authors LLM review artifact for sampled final-media frames. | Standalone CLI delegates to old verifier at source line 29 and directs verify at line 79. | Superseded as cited. | No carry-forward; P replacement cited. **OBSOLETE** |
| `build/tools/media_enhance.mjs` | Provides policy-driven still enhancement, watermark/overlay detection, and derivative eviction. | Legacy test_w29_vis.mjs imports at line 10 and exercises paths at lines 29-42. | Partial/weaker equivalent as cited. | P08 post-materialization and before final asset review. **IMPROVE** |

### CARRY ranking by documentary output impact

1. `audit_sequence.mjs` - timeline-wide repetition and still-run checks can improve pacing across the full documentary.
2. `audit_content_dupe.mjs` - catches repeated on-screen text that creates visible clutter and weakens legibility.
3. `look_grade.mjs` - can improve visual consistency and archival treatment; its safeguards must remain active for evidentiary material.

The geometry module is classified IMPROVE and ranks highest overall for protecting map/document framing: P10 retains geometry fields but the P call graph does not invoke the resolver. Enhancement is lower impact and can introduce detail, so it requires source-kind policy and review. No CARRY item found in this focused set is audio-related.

## Exhaustive remaining unreachable inventory

Every remaining module outside the closure is listed below with a source file:line citation and the first useful opening comment when present. These entries remain **UNKNOWN** until module-specific tests, git history, and docs/handoff evidence establish production use, equivalence, and placement. UNKNOWN is retained for utilities whose role does not map to an episode stage.

| Module and source citation | Source-stated purpose / opening description | Disposition |
|---|---|---|
| `build/tools/accept_s15_s30_workstation.mjs:1` | Opening comments do not state purpose; filename indicates accept s15 s30 workstation. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/affected_tests.mjs:15` | The untracked release-candidate projection must not disable result caching/recording during a release (2026-10-09). | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/audit_all.mjs:2` | ONE-COMMAND premium gate — PRODUCTION_MASTER.md §8. Run before every render. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/audit_crossref.mjs:2` | CROSS-REFERENCE GATE (2026-07-13, user-directed, all projects) — catches a defect class | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/audit_css_risk.mjs:2` | CSS ANTI-PATTERN GATE (2026-07-13) — converts the Webber Ep007 post-mortem's manual "check | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/audit_gate_security.mjs:20` | Every source below is load-bearing for a specific check. A missing/corrupt one must be | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/audit_layout.mjs:2` | Automated audit gates — PRODUCTION_MASTER.md §8. Run BEFORE rendering. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/audit_prose.mjs:2` | PLACEHOLDER / META-PROSE DETECTOR (2026-07-14, Codex-incident remediation, Fix 4+7). | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/audit_readability.mjs:2` | audit_readability.mjs — NET-NEW (2026-07-10 evening, Ep007 post-mortem). Fixed hold-time | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/audit_render_signature.mjs:2` | Render-signature audit — Phase 4 (2026-07-21, TwelveLabs competitor-parity gate). Measures | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/audit_semantic_frames.mjs:1` | Opening comments do not state purpose; filename indicates audit semantic frames. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/audit_semantic_frames_core.mjs:2` | SEMANTIC FRAME QA (2026-07-14, Codex-incident remediation, Fix 5 — architecture doc step 3, | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/audit_text.mjs:2` | On-screen text spellcheck — PRODUCTION_MASTER.md §8. A single typo on screen kills premium. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/audit_visual.mjs:2` | PIXEL-LEVEL post-render visual QA (production overhaul 2026-07-10). Gate 2D (audit_layout.mjs) | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/author_library_review.mjs:2` | Owned-library review author (2026-07-28, replicable-workflow tool). GATE_FILES_HARDCODED -- | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/author_media_plan_generic.mjs:2` | Stable generic media-plan entrypoint. The implementation lives separately so active package and | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/author_media_plan_generic_impl.mjs:1` | Opening comments do not state purpose; filename indicates author media plan generic impl. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/author_music_plan.mjs:1` | Opening comments do not state purpose; filename indicates author music plan. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/author_placement_advisory.mjs:1` | Opening comments do not state purpose; filename indicates author placement advisory. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/author_render_input.mjs:2` | Thin gated filesystem adapter for the pure Slice-D render-input producer. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/author_sfx_autoplace.mjs:3` | S22 lock and upstream of assembly: reveal timing is final, while acquisition | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/author_stock_shortlist.mjs:3` | THIS IS THE EARLIEST STAGE THAT CAN EXCLUDE AN UNUSABLE CANDIDATE (2026-08-08). It decides the | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/author_storyboard_draft.mjs:2` | Storyboard draft generator (2026-07-19, replicable-workflow tool). GATE_FILES_HARDCODED | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/autopilot.mjs:1` | Opening comments do not state purpose; filename indicates autopilot. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/autopilot_side_stage.mjs:1` | Opening comments do not state purpose; filename indicates autopilot side stage. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/autopilot_status.mjs:1` | Opening comments do not state purpose; filename indicates autopilot status. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/auto_repair_runner.mjs:1` | Opening comments do not state purpose; filename indicates auto repair runner. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/bind_media_plan_intent.mjs:1` | Opening comments do not state purpose; filename indicates bind media plan intent. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/briefing.mjs:2` | S07 EPISODE BRIEFING — emit the current production arsenal, resolve the channel's creative contract, | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/build_delegation.mjs:2` | Build-only delegation maintenance. Activation is explicit and user-authorized in the | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/channel_doctor.mjs:1` | Opening comments do not state purpose; filename indicates channel doctor. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/channel_init.mjs:1` | Opening comments do not state purpose; filename indicates channel init. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/channel_profile.mjs:1` | Opening comments do not state purpose; filename indicates channel profile. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/channel_standards.mjs:1` | Opening comments do not state purpose; filename indicates channel standards. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/channel_status.mjs:1` | Opening comments do not state purpose; filename indicates channel status. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/channel_sync.mjs:23` | Engine-owned files are OVERLAID from the release, never merged. A merge decides contents from history, so | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/check_undefined_identifiers.mjs:1` | Opening comments do not state purpose; filename indicates check undefined identifiers. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/chroma_key.mjs:2` | Chroma-key pre-pass for solid chroma-background images. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/cloud_render_scheduler.mjs:1` | Opening comments do not state purpose; filename indicates cloud render scheduler. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/comments_learn.mjs:1` | Opening comments do not state purpose; filename indicates comments learn. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/compile_storyboard.mjs:2` | Deterministic compiler: the locked storyboard owns every mechanical media fact. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/control_plane_writer.mjs:6` | C0 is deliberately small.  This writer is the only path allowed to create or | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/creative_author_bridge.mjs:1` | Opening comments do not state purpose; filename indicates creative author bridge. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/creative_qa_verdict.mjs:1` | Opening comments do not state purpose; filename indicates creative qa verdict. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/credentials_status.mjs:11` | Review gateways are governed by review_gateway_policy.json rather than the | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/cutout.mjs:2` | Meticulous cutout pipeline — PRODUCTION_MASTER.md §6. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/declare_treatment_capabilities.mjs:2` | Deterministically declare the data and renderer capabilities of every treatment. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/delivery_finalize.mjs:2` | S29 re-reads every S28 binding before writing a non-destructive completion artifact. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/delivery_verify.mjs:2` | S28 validates current canonical evidence; it never accepts a render or authorizes cleanup. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/disk_evict.mjs:6` | The approved npm route runs this module through node --input-type=module -e so stage_runner | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/ec2_render.mjs:2` | EC2 Spot render worker orchestration (production overhaul 2026-07-10, user-directed). | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/emit_s15_verifier_repair_work_order.mjs:2` | Emit a bounded, provider-free plan for CURRENT selected winners that fail the independent S15 | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/engine_release.mjs:1` | Opening comments do not state purpose; filename indicates engine release. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/episode_diagnosis_bridge.mjs:1` | Opening comments do not state purpose; filename indicates episode diagnosis bridge. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/episode_metrics.mjs:2` | Lightweight local episode-metrics ledger (2026-07-22, vidrush-report idea, right-sized: no | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/episode_worker_bridge.mjs:29` | Review packets are transport-only evidence copies.  Keeping them under the job directory made | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/export_provider_qualification.mjs:1` | Opening comments do not state purpose; filename indicates export provider qualification. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/fetch_entity_inventory.mjs:2` | ENTITY/BRAND INVENTORY (2026-07-30, Phase 2 of the media-first sourcing plan). Runs a broad, | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/fetch_history_media.mjs:1` | Opening comments do not state purpose; filename indicates fetch history media. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/final_acceptance.mjs:2` | Two separate interactive user confirmations are mandatory before episode cleanup. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/freeze_w260_baseline.mjs:1` | Opening comments do not state purpose; filename indicates freeze w260 baseline. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/gemini_key_status.mjs:2` | GEMINI KEY/MODEL STATUS REPORT (2026-07-30, user-directed: "track each and every single api key | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/generate_image_agentspace.mjs:1` | Opening comments do not state purpose; filename indicates generate image agentspace. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/generate_image_ai33.mjs:39` | Frame geometry is a channel-profile setting (generated_image_profile.json target -> packet.target, | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/generate_image_pollinations.mjs:2` | Pollinations image-generation producer (2026-07-21, user-directed policy addition -- see | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/generate_music_ai33.mjs:1` | Opening comments do not state purpose; filename indicates generate music ai33. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/generate_sfx_ai33.mjs:22` | Mixed plans are authored before this route: owned/freesound rows are already | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/guard_snap.mjs:1` | TIMING PROVENANCE GUARD (no-skip doctrine, overhaul 2026-07-12). | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lambda_render.mjs:2` | HyperFrames Lambda does not expose a GPU render option. The engine contract requires | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/acquisition_proof.mjs:9` | Consumer-side validation for the S15 acquisition authorization boundary. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/ai33_pronunciation_dictionary.mjs:1` | Opening comments do not state purpose; filename indicates ai33 pronunciation dictionary. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/analysis_envelope.mjs:1` | Shared production-safe analysis envelope. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/artifact_set_schema.mjs:1` | PipelineArtifactSetV1 embeds one item schema per artifact kind. The standalone schema file is the | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/assemblyai_http.mjs:1` | Opening comments do not state purpose; filename indicates assemblyai http. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/assemblyai_language.mjs:1` | AssemblyAI pre-recorded language normalization. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/asset_manifest.mjs:1` | Opening comments do not state purpose; filename indicates asset manifest. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/auto_repair_dispatch.mjs:1` | Opening comments do not state purpose; filename indicates auto repair dispatch. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/candidate_eligibility.mjs:1` | DETERMINISTIC CANDIDATE ELIGIBILITY (2026-08-08). | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/capability_lease.mjs:1` | Opening comments do not state purpose; filename indicates capability lease. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/channel_framing.mjs:1` | CHANNEL FRAMING (2026-08-06). One source for the editorial tone and audience descriptors that | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/channel_runtime_state.mjs:39` | The managed block is REWRITTEN from the current policy, never only appended: a pattern the policy dropped | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/clip_credit_binding.mjs:1` | Opening comments do not state purpose; filename indicates clip credit binding. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/coalesced_checkpoint_writer.mjs:1` | Opening comments do not state purpose; filename indicates coalesced checkpoint writer. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/codex_cli_qualification.mjs:1` | Opening comments do not state purpose; filename indicates codex cli qualification. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/comments_learn.mjs:1` | Opening comments do not state purpose; filename indicates comments learn. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/comparative_media_review.mjs:1` | BOUNDED COMPARATIVE MEDIA REVIEW (2026-08-17). | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/contact_sheet_observation.mjs:1` | Deterministic contact-sheet observation packets for the visual review funnel. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/contained_temp.mjs:24` | Never use recursive rm: inspect each entry with lstat, unlink junctions/symlinks | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/depth_map.mjs:1` | Opening comments do not state purpose; filename indicates depth map. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/director_tooling.mjs:1` | Opening comments do not state purpose; filename indicates director tooling. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/editorial_scenes.mjs:1` | EDITORIAL SCENES — the locked storyboard's global/editorial-card package (Phase 3.0 slice A). | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/entity_manifest.mjs:1` | ENTITY MANIFEST. Derive subject and evidence entities from the active episode inputs. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/external_action_guard.mjs:1` | Opening comments do not state purpose; filename indicates external action guard. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/film_restore.mjs:1` | Opening comments do not state purpose; filename indicates film restore. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/final_watchthrough_extraction.mjs:1` | Opening comments do not state purpose; filename indicates final watchthrough extraction. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/freshness.mjs:1` | SHARED FRESHNESS STAMP/CHECK (2026-07-27). One generic staleness pattern, reused for every | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/gemini_embedding.mjs:1` | Gemini Embedding 2 ranking adapter. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/gemini_flash_temporal.mjs:19` | Keep semantic/schema inadmissibility isolated from the ordinary Gemini model quota state. A | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/gemini_live_client.mjs:26` | Keep semantic/schema inadmissibility separate from ordinary websocket quota cooldowns. A | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/gemini_live_temporal.mjs:1` | Opening comments do not state purpose; filename indicates gemini live temporal. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/gemini_qualification.mjs:1` | Opening comments do not state purpose; filename indicates gemini qualification. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/gemini_review_scheduler.mjs:1` | Opening comments do not state purpose; filename indicates gemini review scheduler. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/generic_catalog_emission.mjs:1` | Opening comments do not state purpose; filename indicates generic catalog emission. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/geodata_acquisition.mjs:1` | Opening comments do not state purpose; filename indicates geodata acquisition. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/geodata_bundle.mjs:1` | Opening comments do not state purpose; filename indicates geodata bundle. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/history_sourcing_invalidation.mjs:1` | Opening comments do not state purpose; filename indicates history sourcing invalidation. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/history_sourcing_requeue.mjs:1` | Opening comments do not state purpose; filename indicates history sourcing requeue. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/hyperframes_catalog.mjs:1` | Opening comments do not state purpose; filename indicates hyperframes catalog. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/hyperframes_registry_watch.mjs:1` | Opening comments do not state purpose; filename indicates hyperframes registry watch. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/image_treatment.mjs:1` | Opening comments do not state purpose; filename indicates image treatment. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/image_work_orders.mjs:1` | Opening comments do not state purpose; filename indicates image work orders. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/item_structure.mjs:1` | ITEM STRUCTURE — the episode's ordered item set, read from FIRST-CLASS SCRIPT METADATA | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/legacy_data_serializer.mjs:1` | LEGACY DATA SERIALIZER — the only compatibility projection from render_input to build/data.mjs. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/local_candidate_analysis.mjs:1` | Opening comments do not state purpose; filename indicates local candidate analysis. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/local_vision.mjs:2` | Canonical optional local-vision capability boundary. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/look_layer.mjs:1` | Opening comments do not state purpose; filename indicates look layer. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/maintenance.mjs:42` | skills update clones the HyperFrames GitHub repository: allow a slow clone to finish (180 s killed one | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/maintenance_catalogs.mjs:1` | Opening comments do not state purpose; filename indicates maintenance catalogs. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/maintenance_dependencies.mjs:5` | npm.cmd cannot be spawned with shell:false on Windows (Node refuses .cmd without a shell), so the | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/maintenance_rate_limits.mjs:1` | Opening comments do not state purpose; filename indicates maintenance rate limits. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/maintenance_routes.mjs:1` | Opening comments do not state purpose; filename indicates maintenance routes. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/map_tiles.mjs:1` | Opening comments do not state purpose; filename indicates map tiles. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/media_library_contract.mjs:1` | Opening comments do not state purpose; filename indicates media library contract. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/media_plan_evidence.mjs:1` | Opening comments do not state purpose; filename indicates media plan evidence. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/media_pool_adapter.mjs:23` | W208 checkpoints predate per-job adapter identities. Only these five providers changed | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/media_review_ledger.mjs:1` | Cross-project media review knowledge ledger. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/media_role.mjs:1` | MEDIA KIND IS NOT MEDIA ROLE (2026-08-08). | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/media_toolchain.mjs:1` | Opening comments do not state purpose; filename indicates media toolchain. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/miss_shortlist_contract.mjs:1` | Opening comments do not state purpose; filename indicates miss shortlist contract. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/model3d_asset_class.mjs:2` | A model3d allocation may carry the model itself or a hash-bound Poly Haven lighting/material | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/model3d_turntable.mjs:1` | Opening comments do not state purpose; filename indicates model3d turntable. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/model_worker_pool.mjs:1` | Opening comments do not state purpose; filename indicates model worker pool. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/music_candidate_manifest.mjs:1` | Opening comments do not state purpose; filename indicates music candidate manifest. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/near_duplicate_audit.mjs:1` | Opening comments do not state purpose; filename indicates near duplicate audit. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/omniroute_client.mjs:1` | OmniRoute discovery and bounded engineering-route qualification. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/omniroute_lifecycle.mjs:31` | Command + leading args that start the OmniRoute CLI. On Windows the npm shim is a .cmd, which | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/openai_review_gateway.mjs:10` | Credential destinations are a security boundary, not runtime configuration. The qualification | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/opencode_worker_executor.mjs:1` | Opening comments do not state purpose; filename indicates opencode worker executor. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/openrouter_shadow.mjs:1` | OpenRouter free multimodal shadow/assist adapter. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/operator_ui_snapshot.mjs:8` | Callers may lengthen only the read deadline (tests under pooled preship load, ship 38); every size bound stays capped. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/ox_engineering_writer.mjs:1` | Opening comments do not state purpose; filename indicates ox engineering writer. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/performance_metrics.mjs:1` | Pure, dependency-free performance telemetry aggregation. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/placement_advisory_contract.mjs:1` | Opening comments do not state purpose; filename indicates placement advisory contract. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/pool_catalog_adapter.mjs:1` | Opening comments do not state purpose; filename indicates pool catalog adapter. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/pool_index.mjs:1` | Opening comments do not state purpose; filename indicates pool index. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/pool_slice_stream.mjs:1` | Opening comments do not state purpose; filename indicates pool slice stream. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/preship_untracked_guard.mjs:19` | The release candidate projection is written by ship_release.sh before preship and is excluded from engine-tree identity; | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/producer_provenance.mjs:20` | Resolve the generation record written beside an image artifact. The sidecar | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/production_ready.mjs:1` | Opening comments do not state purpose; filename indicates production ready. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/provider_contract_watch.mjs:19` | Key-bearing routes that are intentionally outside the media-search registry (LLM, | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/provider_essentiality.mjs:1` | PROVIDER ESSENTIALITY (2026-07-28, user-directed). Before this file, a live-probe failure on any | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/provider_preflight_scope.mjs:8` | The only supported provider-scoped media preflight is the bounded ITEM10 | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/provider_qualification_migration_root.mjs:1` | Opening comments do not state purpose; filename indicates provider qualification migration root. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/provider_use_qualification.mjs:1` | Opening comments do not state purpose; filename indicates provider use qualification. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/release_marker.mjs:20` | A ship that is stopped (TaskStop / Ctrl-C) can leave its engine_release child alive, holding the marker and | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/release_train_fixture.mjs:43` | This suite intentionally replays several release/adoption cases against the | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/relevance_derivation.mjs:1` | DERIVED-RELEVANCE FRESHNESS (2026-08-08). | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/render_frontier.mjs:1` | Opening comments do not state purpose; filename indicates render frontier. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/render_input.mjs:1` | RENDER INPUT — the typed, renderer-neutral artifact that replaces the hand-authored build/data.mjs | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/render_input_producer.mjs:1` | RENDER-INPUT PRODUCER — deterministic bridge from locked state to the Slice-C schema. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/repair_brief.mjs:1` | Opening comments do not state purpose; filename indicates repair brief. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/research_evidence.mjs:1` | Opening comments do not state purpose; filename indicates research evidence. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/resume_cursor_projection.mjs:1` | Opening comments do not state purpose; filename indicates resume cursor projection. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/retention_feedback.mjs:1` | Opening comments do not state purpose; filename indicates retention feedback. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/reviewed_still_asset.mjs:1` | Opening comments do not state purpose; filename indicates reviewed still asset. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/review_funnel.mjs:1` | Deterministic S13/S14 review-funnel packets. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/review_gateway_probe.mjs:1` | Qualification telemetry is intentionally a small allowlist. Provider responses may contain | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/review_gateway_qualification.mjs:1` | Opening comments do not state purpose; filename indicates review gateway qualification. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/review_provider_pool.mjs:12` | This module is the provider-pool boundary for image-capable independent review.  It deliberately | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/review_schema.mjs:1` | BOUNDED, CLASSIFIED RECOVERY FROM MALFORMED REVIEWER OUTPUT (2026-08-07). | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/s12_pool_routing.mjs:37` | Profile routing must never strand an entity media class: when no profile-fit provider | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/s12_provider_timing.mjs:1` | Opening comments do not state purpose; filename indicates s12 provider timing. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/s15_current_batch_continuation.mjs:12` | Provider-free continuation identity for a completed source successor whose parent | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/s15_evidence_repair.mjs:1` | S15 selected-winner evidence repair. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/s15_exact_assignment_merge.mjs:3` | Keep the parent-assignment identity deliberately small and deterministic. Candidate verdicts | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/s15_parent_assignment_snapshot.mjs:1` | Opening comments do not state purpose; filename indicates s15 parent assignment snapshot. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/scene_bindings.mjs:1` | SCENE BINDINGS (2026-08-06). Resolves the structured data a beat can offer to the scene router. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/scene_router.mjs:1` | DESIGNED SCENE ROUTER (2026-08-06). Chooses WHICH designed scene a beat renders as, from | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/script_shape.mjs:1` | SCRIPT SHAPE (2026-08-06). Step 2 of STRUCTURE_INTELLIGENCE.md: measure where THIS story | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/selection_identity.mjs:1` | WHAT A FROZEN MEDIA SELECTION IS AN ANSWER TO (2026-08-08). | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/semantic_frame_cache.mjs:17` | Bind one extracted semantic-QA frame to the exact rendered chapter bytes, local timestamp, | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/sfx_autoplace.mjs:3` | This module is deliberately offline. It reads an already-resolved beat list, | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/sfx_generation_manifest.mjs:1` | Opening comments do not state purpose; filename indicates sfx generation manifest. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/sot_captions.mjs:1` | Opening comments do not state purpose; filename indicates sot captions. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/sot_safety.mjs:1` | Opening comments do not state purpose; filename indicates sot safety. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/source_credit_layout.mjs:1` | Opening comments do not state purpose; filename indicates source credit layout. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/spatial_visuals.mjs:1` | Opening comments do not state purpose; filename indicates spatial visuals. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/stage_gates.mjs:1` | Opening comments do not state purpose; filename indicates stage gates. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/step_output_capture.mjs:1` | Opening comments do not state purpose; filename indicates step output capture. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/structure_envelope.mjs:1` | STRUCTURE ENVELOPE (2026-08-06). The reconciliation core described in STRUCTURE_INTELLIGENCE.md. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/temporal_frame_packet.mjs:1` | Opening comments do not state purpose; filename indicates temporal frame packet. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/temporal_frame_verdict.mjs:2` | Deterministic reducer for the bounded Flash temporal fallback. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/terminal_assignment.mjs:1` | TERMINAL ASSIGNMENT RECONCILIATION | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/timestamp_resolver.mjs:1` | One deterministic owner for transcript cue timing. Producers resolve before serialization; | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/transcript_cue.mjs:1` | SHARED TRANSCRIPT CUE-RESOLUTION LIBRARY (2026-07-19, EP001 timing-drift incident remediation). | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/transcript_path.mjs:1` | CANONICAL TRANSCRIPT PATH RESOLVER (2026-08-07, Phase 2.1). | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/treatment_ladder_identity.mjs:1` | Opening comments do not state purpose; filename indicates treatment ladder identity. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/treatment_planner.mjs:1` | Pure treatment selection. This module consumes already-authored beat/evidence/media | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/treatment_qa_review.mjs:32` | Bounded review concurrency per process: a qualification run otherwise fires every vote of every treatment at once. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/undefined_identifiers.mjs:19` | These tools pass callbacks to browser evaluation contexts. Keep their Web Platform globals | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/visual_fill_priority.mjs:1` | Opening comments do not state purpose; filename indicates visual fill priority. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/voice_isolation.mjs:1` | Opening comments do not state purpose; filename indicates voice isolation. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/w194_dryrun_guard.mjs:1` | Opening comments do not state purpose; filename indicates w194 dryrun guard. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/w194_real_command_preload.mjs:1` | Opening comments do not state purpose; filename indicates w194 real command preload. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/w260_baseline.mjs:1` | Opening comments do not state purpose; filename indicates w260 baseline. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/workflow_resume_cursor.mjs:1` | Opening comments do not state purpose; filename indicates workflow resume cursor. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/lib/workflow_resume_preflight.mjs:1` | Opening comments do not state purpose; filename indicates workflow resume preflight. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/llm_draft_storyboard.mjs:2` | LLM STORYBOARD REVIEW DRAFT (2026-07-27). A fresh local Claude Opus session critiques the LATEST submitted storyboard | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/llm_draft_text.mjs:2` | LLM TEXT DRAFTING (2026-07-27). Claude-local drafts text-only artifacts that the bounded | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/llm_review_audio.mjs:2` | LLM AUDIO REVIEW (2026-07-26, consensus added 2026-07-27). Gemini auditions narration/music/sfx | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/llm_review_frames.mjs:2` | LLM SEMANTIC FRAME REVIEW (2026-07-26). Producer side of S27: reads | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/llm_review_generated_media.mjs:1` | Opening comments do not state purpose; filename indicates llm review generated media. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/llm_review_media.mjs:2` | LLM MEDIA REVIEW (2026-07-26). Gemini opens the REAL preview/strip/waveform for one selected | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/llm_triage_candidates.mjs:2` | LLM CANDIDATE TRIAGE (2026-07-27). Two-pass narrowing over assets/history/_review/candidates.json: | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/maintenance_daily.mjs:1` | Opening comments do not state purpose; filename indicates maintenance daily. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/make_fixture_episode.mjs:2` | SYNTHETIC EPISODE GENERATOR (2026-08-07). | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/measure_media_geometry.mjs:2` | MEASURE MEDIA GEOMETRY (2026-08-06). Probes the real pixel dimensions of every asset the locked | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/measure_script_shape.mjs:2` | MEASURE SCRIPT SHAPE (2026-08-06). Step 2 of STRUCTURE_INTELLIGENCE.md. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/media_census.mjs:1` | Opening comments do not state purpose; filename indicates media census. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/media_library.mjs:1` | Episode-to-episode reuse keeps metadata and safe re-fetch recipes in immutable records. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/media_library_census.mjs:1` | Opening comments do not state purpose; filename indicates media library census. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/merge_research_evidence.mjs:12` | The claim/source ledgers are tracked, channel-owned research: an uncommitted merge left the channel dirty and | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/migrate_gate_evidence.mjs:18` | --delegation migrates the build delegation record (approvals[]) the same way as the gate manifest | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/migrate_p_pipeline.mjs:7` | Plans are hashed as sha256:<hex> (identityHash); accept the dry-run planSha256 with or without the prefix. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/mix_final_audio.mjs:1` | Opening comments do not state purpose; filename indicates mix final audio. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/normalize_backdrops.mjs:2` | NORMALIZE BACKDROPS (2026-08-06). Transcodes the durable backdrop library to 1080p H.264. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/plan_structure.mjs:2` | PLAN STRUCTURE (2026-08-06). Step 1 of STRUCTURE_INTELLIGENCE.md: replace the fixed structural | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/pool_shadow_compare.mjs:2` | Offline shadow comparison over already captured episode evidence. This file makes no provider, | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/pool_slice_review.mjs:1` | Opening comments do not state purpose; filename indicates pool slice review. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/preflight.mjs:2` | MANDATORY session preflight — PRODUCTION_MASTER.md §2 step 0. Run BEFORE any episode work. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/preflight_documentary.mjs:12` | --diagnostic must always be able to SAY it is non-authoritative. validateArchitecture() throws on | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/preflight_media_sources.mjs:20` | Resolve through the active-job/reservation/cursor authority; environment values | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/prepare_concat.mjs:23` | chapter.id is interpolated straight into paths under chaptersRoot. data.mjs is repo-controlled, | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/prepare_episode.mjs:1` | Opening comments do not state purpose; filename indicates prepare episode. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/prepare_gpt_image_prompt.mjs:35` | The house style and its prompt requirements live in generated_image_profile.json, not here: this | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/probe_gemini_keys.mjs:2` | Per-credential Gemini capability probe. This is maintenance evidence, not production | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/production_mode.mjs:2` | PRODUCTION MODE ARTIFACT TOOL. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/project_close.mjs:2` | S30 purges episode media bytes after final delivery validation; project reset remains separately user-authorized. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/provider_contract_watch.mjs:1` | Opening comments do not state purpose; filename indicates provider contract watch. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/provider_probe.mjs:1` | Opening comments do not state purpose; filename indicates provider probe. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/publish_job_revision.mjs:1` | Opening comments do not state purpose; filename indicates publish job revision. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/publish_media_flow_gate.mjs:1` | Opening comments do not state purpose; filename indicates publish media flow gate. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/publish_treatment_qualification.mjs:1` | Opening comments do not state purpose; filename indicates publish treatment qualification. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/p_editorial_session.mjs:1` | Opening comments do not state purpose; filename indicates p editorial session. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/p_readiness.mjs:1` | Opening comments do not state purpose; filename indicates p readiness. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/qualify_gemini_actual_media.mjs:1` | Opening comments do not state purpose; filename indicates qualify gemini actual media. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/qualify_gemini_flash_temporal.mjs:3` | Qualification-only benchmark for the exact Flash-Lite temporal fallback. It uses the checked-in | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/qualify_gemini_keys.mjs:1` | Opening comments do not state purpose; filename indicates qualify gemini keys. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/qualify_gemini_live.mjs:24` | Run the real temporal contract against a caller-supplied local fixture and atomically publish a | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/qualify_gemini_p_audio.mjs:1` | Opening comments do not state purpose; filename indicates qualify gemini p audio. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/qualify_omniroute_free_lanes_fixture.mjs:3` | Fixture-only qualification for promising free OmniRoute multimodal candidates. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/qualify_opencode_workers.mjs:1` | Opening comments do not state purpose; filename indicates qualify opencode workers. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/qualify_provider_protected_context.mjs:42` | A fresh live W287 receipt bound to the CURRENT contract is the same evidence the next qualification export publishes. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/qualify_review_gateways.mjs:1` | Opening comments do not state purpose; filename indicates qualify review gateways. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/qualify_s15_s30_release_candidate.mjs:1` | Opening comments do not state purpose; filename indicates qualify s15 s30 release candidate. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/reconcile_s15_verifier_exclusions.mjs:2` | Reconcile already-persisted selected-winner verifier findings into the canonical exact-edge | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/refresh_capabilities.mjs:2` | WEEKLY LLM CAPABILITY REFRESH (2026-07-27, D5). Probes every model actually named in | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/refresh_episode_cursor.mjs:2` | Cursor is deliberately a projection of recovery_resolver, never a second pipeline inference. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/refresh_omniroute_free_inventory.mjs:1` | Opening comments do not state purpose; filename indicates refresh omniroute free inventory. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/refresh_omniroute_models.mjs:1` | Opening comments do not state purpose; filename indicates refresh omniroute models. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/refresh_opencode_go_models.mjs:1` | Opening comments do not state purpose; filename indicates refresh opencode go models. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/refresh_provider_docs.mjs:2` | WEEKLY PROVIDER-DOCS REFRESH (2026-07-27). Runs the SAME live probes preflight_media_sources.mjs | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/refresh_provider_limits.mjs:1` | Opening comments do not state purpose; filename indicates refresh provider limits. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/register_credited_excerpt.mjs:1` | Opening comments do not state purpose; filename indicates register credited excerpt. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/register_generated_image.mjs:34` | Validate every packet field the manifest entry below depends on BEFORE the file copy (a side | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/register_generated_media.mjs:21` | FAIL CLOSED on the policy itself. The floors below were read straight off the policy and compared | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/render_catalog_adopted_fixture.mjs:1` | Opening comments do not state purpose; filename indicates render catalog adopted fixture. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/render_chapter.mjs:2` | ASSEMBLY RENDER WRAPPER — PRODUCTION_MASTER.md §2 step 9. NEVER run bare hyperframes | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/render_treatment_fixture.mjs:3` | Offline visual proof for every module-backed treatment variant. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/repair_candidate_batch_integrity.mjs:1` | Opening comments do not state purpose; filename indicates repair candidate batch integrity. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/repair_terminal_review_state.mjs:2` | One-shot migration for the known pre-8067bfa terminal-review partial-write incident.  This is | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/research_evidence_generic.mjs:1` | Opening comments do not state purpose; filename indicates research evidence generic. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/reset_episode.mjs:2` | Safe episode reset. Default keeps ONLY videos/<EP>/<EP>_FINAL.mp4 from the episode. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/resolve_review_gaps.mjs:2` | Resolve exhausted S15 gaps through the ordered, role-aware treatment ladder. Widening and review | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/resume_audit.mjs:1` | Opening comments do not state purpose; filename indicates resume audit. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/resume_episode.mjs:1` | Opening comments do not state purpose; filename indicates resume episode. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/retention_learn.mjs:1` | Opening comments do not state purpose; filename indicates retention learn. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/run_episode.mjs:2` | LOCAL HANDOFF ORCHESTRATOR (2026-07-12) — run this directly in PowerShell/terminal and | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/run_generated_residuals.mjs:1` | Opening comments do not state purpose; filename indicates run generated residuals. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/run_render_bridge.mjs:2` | Canonical deterministic bridge: compiled lock -> measured media -> render_input -> data.mjs -> legacy verification. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/run_summary_router.mjs:2` | S26 is deterministic routing only. It refuses a filename-only or stale S25 summary. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/script_loop.mjs:1` | Opening comments do not state purpose; filename indicates script loop. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/script_retention_check.mjs:1` | Opening comments do not state purpose; filename indicates script retention check. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/selection_golden.mjs:2` | FREEZE AND VALIDATE THE ACCEPTED MEDIA SELECTION (2026-08-08). | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/serialize_data_module.mjs:2` | Thin gated writer. Semantic projection lives in lib/legacy_data_serializer.mjs for model-free tests. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/setup_cv_env.mjs:1` | Opening comments do not state purpose; filename indicates setup cv env. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/setup_media_tools.mjs:1` | Opening comments do not state purpose; filename indicates setup media tools. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/sfx_library_fill.mjs:2` | Manual, bounded acquisition only. Never invoked by production sourcing. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/shadow_s15.mjs:2` | Sequential, provider-free S15 proof runner for an already copied channel state. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/shadow_w472_stage_contracts.mjs:1` | Shadow proof, not a hardening test: needs a private channel copy at .tmp/W472-shadow (see plan/orders/W472/W472_contract_reuse_audit.md). | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/shadow_w472_unit_reuse.mjs:1` | Shadow proof, not a hardening test: needs a private channel copy at .tmp/W472-shadow (see plan/orders/W472/W472_contract_reuse_audit.md). | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/ship_preflight.mjs:17` | Sealed invocation-ledger segments are hash-chained archives; sync, adopt and the supervisor never load them. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/slice_episode.mjs:2` | Slice TH.mp4 into per-chapter input-video.mp4 files. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/slice_source.mjs:2` | SOURCE SLICER — multi-interval reuse of a single source clip (2026-07-13, user-directed). | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/smoke_archival_sources.mjs:1` | Opening comments do not state purpose; filename indicates smoke archival sources. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/snapshot_regression.mjs:2` | Golden-frame visual regression (2026-07-22, vidrush-report idea, right-sized: no staged | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/snap_timestamps.mjs:2` | Read-only post-serialization timing verifier. Timing is resolved upstream by author_render_input. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/stage_runner.mjs:1` | Opening comments do not state purpose; filename indicates stage runner. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/stage_status.mjs:8` | 2026-07-18: print AGENTS.md's gate-pinned state at the top of every npm run resume, since | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/stage_timing.mjs:1` | Opening comments do not state purpose; filename indicates stage timing. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/state.mjs:2` | PIPELINE STATE ENGINE — PRODUCTION_MASTER.md §0. State updates are NOT agent discipline, | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/stock_sfx_kit.mjs:3` | Channel-scoped SFX kit stocking. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/storyboard.mjs:2` | STAGED STORYBOARD ENGINE (overhaul 2026-07-12) — draft → review → final(LOCKED) → data.mjs. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/storyboard_advisor.mjs:2` | STORYBOARD ADVISOR (2026-07-13, user-directed) — an ADVISORY planning aid, NOT a hard gate. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/storyboard_cycle.mjs:1` | Opening comments do not state purpose; filename indicates storyboard cycle. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/study_competitor.mjs:2` | COMPETITOR STUDY → EDIT_DNA v2 (2026-07-13 architecture upgrade, doc §10). Given ONE OR MORE | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/supervisor_probe.mjs:2` | Read-only probe: candidate code/config comes from this release checkout; job state and channel adoption facts come from cwd. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/sync_library_miss_binding.mjs:2` | RESTAMP owned-library-miss plan/inventory BINDING WITHOUT RE-REVIEWING (2026-08-02, incident | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/sync_suite.mjs:2` | RETIRED (2026-07-22, user directive): Wassup Doc is now a standalone project with its own | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/transcribe_aai.mjs:2` | AssemblyAI-backed transcription — cloud STT, MANDATORY first choice (§2.2, §14). | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/tts_ai33.mjs:37` | Common narration abbreviations whose period must not be treated as a sentence boundary -- | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/validate_architecture.mjs:32` | IMAGE ROUTES, DATA-DRIVEN (2026-08-06). This used to demand two specific route KEYS | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/validate_credited_excerpts.mjs:13` | Platform-aware bundled ffprobe (2026-08-06): the two candidate paths were win32/x64/ffprobe.exe | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/validate_media_plan.mjs:1` | Opening comments do not state purpose; filename indicates validate media plan. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/validate_music_plan.mjs:11` | PORTABILITY (2026-08-06). Three things here were channel choices frozen into gated tool code: | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/validate_sfx_plan.mjs:1` | Opening comments do not state purpose; filename indicates validate sfx plan. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/verify_final_media.mjs:11` | final_concat.sh legitimately calls this script TWICE in one CONCAT stage: once against the | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/verify_generated_media.mjs:10` | REVIEW FLOORS (2026-08-06). Two problems lived in the scoring line below. (1) It re-implemented | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/verify_handoff_authorization.mjs:6` | Exactly one episode argument. .find() alone silently took the FIRST episode-shaped token and | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/verify_library_review.mjs:36` | Hoisted out of the per-item loop (2026-08-06): the inventory file was re-read and re-SHA-256'd, | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/verify_media_review.mjs:1` | Opening comments do not state purpose; filename indicates verify media review. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/verify_music_review.mjs:1` | Opening comments do not state purpose; filename indicates verify music review. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/verify_narration_review.mjs:15` | Resolve symlinks before every read/write path check; the manifest is rewritten on approval. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/verify_placement_advisory.mjs:1` | Opening comments do not state purpose; filename indicates verify placement advisory. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/verify_project_hardening.mjs:34` | Offline regressions are expected to complete in seconds; the historical slowest test is well | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/verify_sfx_review.mjs:1` | Opening comments do not state purpose; filename indicates verify sfx review. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/verify_transcript_sync.mjs:2` | INDEPENDENT TRANSCRIPT-TIMING TRUTH GATE (2026-07-19, EP001 timing-drift incident remediation). | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/wassupdoc_autonomous.mjs:2` | Bounded, non-destructive phase recovery controller. It owns P1-P6 only. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/wm_login.mjs:2` | Wikimedia Enterprise login — USER-RUN ONLY (the agent never handles the password). | **UNKNOWN** - evidence and P-equivalence need module-specific review. |
| `build/tools/youtube_meta.mjs:2` | YouTube packaging — PRODUCTION_MASTER.md §9. | **UNKNOWN** - evidence and P-equivalence need module-specific review. |

## P pipeline anchors

- P stage executables and purposes: `production/EXECUTION_MAP.json` entries P00-P13.
- P12 final-watchthrough artifacts: `build/tools/p12_delivery.mjs:45-48`, `build/tools/lib/p12_delivery_supplier.mjs:10,242,330`, and `build/tools/lib/p12_delivery_writer.mjs:119`.
- P10 geometry metadata: `build/tools/p10_lock_compile.mjs:38,53`. This does not call the S-era framing resolver.
- Legacy geometry/enhancement/grade path: `build/tools/measure_media_geometry.mjs:21-22,286,340`.
- Legacy visual module tests: `build/tools/legacy/test_w29_vis.mjs:10,13-14,29-42,66-74`. This is test evidence, not proof of current P validation.
- Historical shortlist contract references: `build/tools/legacy/test_s14_batch_integrity.mjs:72,116,377`; shared eligibility extraction: `build/tools/lib/candidate_eligibility.mjs:7`.

The inventory is exhaustive for the specified file depths, but UNKNOWN entries are not a claim that each file is an S-era episode capability. No tests were run for this read-only order.
