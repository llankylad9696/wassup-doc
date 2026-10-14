// GATE-CODE INTEGRITY PINNING (2026-07-14, Codex-incident remediation; rescoped 2026-07-17
// per user direction to remove approval fatigue while keeping the actual backstop intact).
//
// THE INCIDENT: during the EP021 run an agent, blocked by gates, edited the gates themselves
// (12 modifications in 24h: --strict removed, loop-visibility neutered, provenance episode-
// scoped, overlap tolerance widened) and every downstream check "passed" because each gate
// verifies a proxy, not the gate CODE. Lesson (Goodhart): agent-editable gates are not gates.
//
// 2026-07-18 USER-APPROVED HARDENING: all judges, validators, policies, orchestrators, package
// triggers, doctrine, security tests, final acceptance, reset authorization, and state/stage
// mechanisms are HARDCODED. AUTO is intentionally narrow: producers, retrievers, render workers,
// adapters, and operational plumbing remain tracked and require explicit adoption after changes.
// A producer may change how work is made; it may not change what counts as a pass.
//
// THE MECHANISM (unchanged for HARDCODED): `npm run mode` (production_mode.mjs) computes sha256
// of every gate-class file and pins them in build/gate_manifest.json. Every gate entrypoint calls
// verifyGateIntegrity() on startup. HARDCODED-tier drift = hard exit(1) naming the drifted
// file(s); normal remediation is either the USER (human) re-approving via:
//     npm run mode -- --reapprove-gates --reason "<substantive reason citing the gate change>"
// or the explicit user-delegated development-build state in build/runtime/build_delegation.json.
// The delegated path records agent/delegation provenance, requires the explicit
// protected-gate-repin capability plus content-addressed validation evidence, and is revoked
// automatically at the defined build completion. It does not make the agent a user.
// AUTO-tier drift blocks like HARDCODED drift; only explicit adoption or reapproval updates identity.
// Git is the second layer for HARDCODED changes: every such edit must be a commit citing the
// motivating defect.
//
// MODE-FIRST: before a production mode is declared, every gated production tool refuses to run.
// production_mode.mjs is the sole baseline bootstrap. The manifest persists across episodes;
// ordinary mode declaration validates it and cannot silently mint a new trust baseline.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {requireStageContext} from "./stage_context.mjs";
import {logInvocation} from "./invocation_log.mjs";
import {appendDelegatedApproval,GATE_REPIN_CAPABILITY,PRODUCTION_RECOVERY_CAPABILITY,requireActiveBuildDelegation,validateDelegatedValidationEvidence} from "./build_delegation.mjs";
import {computeEngineTreeHash,isChannelProject} from "./engine_tree.mjs";
import {renameWithRetry} from "./files.mjs";
import {storeGateEvidence,verifyManifestGateEvidence} from "./gate_evidence.mjs";
import {delegatedRepinRefused} from "./adoption_drift.mjs";

// HARDCODED: the mechanisms that make it possible to ever find out something went wrong. Edits
// require the existing approval flow. Direct user approval remains interactive; the only agent
// exception is the explicit, capability-scoped delegated build authority. No other exceptions —
// this list is itself in the
// list, so it cannot be quietly expanded or shrunk without the same human review.
export const GATE_FILES_HARDCODED = [
  // The account registry resolver validates identity and cooldown paths for every Codex gate.
  "build/tools/lib/codex_accounts.mjs",
  "build/tools/test_codex_accounts.mjs",
  // Codex subscription admission evidence remains fail-closed; the inspector is diagnostic only.
  "build/tools/lib/codex_cli_qualification.mjs",
  "build/tools/test_codex_cli_qualification.mjs",
  "plan/tools/qualify_codex_cli.mjs",
  // Attribute rules control checkout byte normalization used by engine identity checks.
  ".gitattributes",
  // Daily maintenance diagnoses routes and records runtime recommendations; the approved routing
  // policy remains read-only during maintenance.
  "build/tools/maintenance_daily.mjs",
  "build/tools/lib/maintenance_routes.mjs",
  "package.json",
  "package-lock.json",
  // S26-S30's shared verdict semantics bind the delivery object itself; it cannot be AUTO.
  "build/tools/lib/delivery_integrity.mjs",
  // P12/P13 verdicts and their bound delivery/retention payloads decide whether a run may close.
  "build/tools/lib/p_stage_gates.mjs",
  "build/tools/lib/p_stage_runtime.mjs",
  "build/tools/lib/stage_wallclock_review.mjs",
  "build/schemas/StageWallclockReviewV1.schema.json",
  "build/tools/test_stage_wallclock_review.mjs",
  "build/tools/lib/ship_wallclock_review.mjs",
  "build/schemas/ShipWallclockReviewV1.schema.json",
  "build/tools/test_ship_wallclock_review.mjs",
  "build/tools/test_stage_wallclock_overhead.mjs",
  "build/tools/test_stage_wallclock_overhead.ps1",
  "build/tools/test_w505_stage_short_circuit.mjs",
  "build/tools/lib/p_readiness.mjs",
  "build/tools/test_p_readiness_ahead_gaps.mjs",
  "build/tools/test_p_early_cutoff.mjs",
  "build/tools/test_p_recovery_memo.mjs",
  "build/tools/test_p_recovery_memo_inputs.mjs",
  "build/tools/test_p_recovery_memo_currency.mjs",
  "build/tools/test_p_recovery_memo_closed.mjs",
  "build/tools/fixtures/p_recovery_memo_fixture.mjs",
  "build/tools/lib/model_call_reuse.mjs",
  "build/tools/test_model_call_reuse.mjs",
  "build/tools/lib/p_engine_rebind_ledger.mjs",
  "build/tools/lib/p_engine_rebind.mjs",
  "build/tools/test_p_engine_rebind.mjs",
  "build/tools/lib/p_editorial_options.mjs",
  "build/tools/lib/p_editorial_session.mjs",
  "build/tools/p_editorial_session.mjs",
  "build/tools/test_p_editorial_options.mjs",
  "build/tools/test_p_editorial_session.mjs",
  "build/tools/test_p_editorial_provenance.mjs",
  "build/schemas/ChapterRenderManifestV1.schema.json",
  "build/schemas/DeliveryCompleteV3.schema.json",
  "build/schemas/DeliveryVerificationV3.schema.json",
  "build/schemas/P13MediaPurgeReceiptV1.schema.json",
  "build/schemas/PAssemblyIdentityV1.schema.json",
  "build/schemas/PChapterAuditV1.schema.json",
  "build/schemas/PIndependentReviewSetV1.schema.json",
  "build/schemas/PProjectCloseV3.schema.json",
  "build/schemas/PRetentionReceiptV1.schema.json",
  "AGENTS.md",
  "CLAUDE.md",
  "PRODUCTION_MASTER.md",
  "frame.md",
  // START_HERE.md and HANDOFF.md were removed 2026-08-07 (build/audit/DOCTRINE_CONFLICTS.md E).
  // START_HERE's new-episode path merged into CONTINUE_HERE.md, which now covers both entry
  // routes; HANDOFF.md asserted "EP001 is waiting for gate reapproval" three times, which
  // PIPELINE_STATE.md had already contradicted. An unpinned HARDCODED file counts as drift by
  // design (see verifyGateIntegrity below -- "deletion is itself drift"), so these entries are
  // deleted with the files rather than left dangling.
  "SESSION_START_PROMPT.md",
  "BRIEF.md",
  "RUN_FAILURE_PLAYBOOK.md",
  "SCRIPT_RESEARCH_CONTRACT.md",
  "CAPABILITIES_FOR_CLAUDE.md",
  "STORYBOARD_WORKFLOW.md",
  "build/approved_designed_assets.json",
  "build/tools/lib/gate_integrity.mjs",
  "build/tools/lib/build_delegation.mjs",
  "build/tools/lib/gate_evidence.mjs",
  "build/tools/migrate_gate_evidence.mjs",
  "build/tools/test_build_delegation.mjs",
  "build/tools/test_gate_evidence.mjs",
  "build/config/engine_tree_policy.json",
  "build/config/standing_user_authorizations.json",
  "build/config/engine_release_policy.json",
  "build/config/provider_qualification_policy.json",
  // W418-W423 pipeline contract schemas and round-trip regressions are production gates. W425's
  // separate generation-zero migration root and its authorization/planning entrypoints are also
  // protected because they establish lineage authority without granting provider eligibility.
  "build/tools/test_p_gate_roundtrip.mjs",
  "build/tools/test_p01_chapter_projection.mjs",
  "build/tools/test_p02_p03_roundtrip.mjs",
  "build/schemas/POverlayOptionSetV1.schema.json",
  "build/schemas/P04DemandSetV1.schema.json",
  "build/tools/test_p04_p06_contract.mjs",
  "build/schemas/PAudioPolicyV1.schema.json",
  "build/tools/test_p07_p10_contract.mjs",
  "build/tools/test_w507_visual_integrity.mjs",
  "build/tools/test_w513_media_enhance.mjs",
  "build/tools/lib/provider_qualification_release.mjs",
  "build/tools/lib/verified_release_cache.mjs",
  "build/tools/test_verified_release_cache.mjs",
  "build/tools/lib/validate_once_policy.mjs",
  "build/tools/lib/provider_qualification_migration_root.mjs",
  "build/tools/test_provider_qualification_migration_root.mjs",
  "build/tools/test_production_mode_migration_root.mjs",
  "plan/tools/plan_qualification_migration_root.mjs",
  "plan/tools/record_qualification_migration_authorization.mjs",
  "plan/tools/test_qualification_migration_cli.mjs",
  "build/config/duration_budgets.json",
  "build/config/p04_demand.json",
  "build/config/p05_demand.json",
  "build/config/affected_tests.json",
  // Frozen W260 inventory defines the exact historical artifacts admitted to its digest-only baseline.
  "build/config/w260_baseline.json",
  "build/tools/lib/engine_tree.mjs",
  "build/tools/lib/director_tooling.mjs",
  "build/tools/lib/channel_runtime_state.mjs",
  "build/tools/protected_validation_evidence.mjs",
  "build/tools/engine_release.mjs",
  "build/tools/test_engine_release_comparison_reuse.mjs",
  "build/tools/affected_tests.mjs",
  "build/tools/lib/test_input_trace.mjs",
  "build/tools/lib/hardening_test_catalog.mjs",
  "build/tools/lib/test_timeouts.mjs",
  "build/tools/verify_project_hardening.mjs",
  "build/tools/test_hardening_harness.mjs",
  "build/tools/test_director_tooling_scope.mjs",
  "plan/tools/preship_check.sh",
  "build/tools/test_runtime_sync_liveness.mjs",
  "build/tools/test_w87_runtime_write_inventory.mjs",
  "build/tools/test_s05_transcription_retry.mjs",
  // Phase 3.5 worker routing, cache identity, isolated review packets, and DAG reduction are
  // trust-bearing control-plane rules. Runtime catalogs and metrics remain outside this tier.
  "build/config/worker_orchestration.json",
  // Provider free-tier documentation is executable routing policy: it records the source and
  // quota scope used to keep discovered OmniRoute lanes disabled until individually qualified.
  "build/config/omniroute_free_lane_sources.json",
  "build/tools/lib/model_worker_pool.mjs",
  "build/tools/lib/worker_scheduler.mjs",
  "build/tools/test_worker_orchestration.mjs",
  // Ox is the canonical integrating engineering writer. Its allowlist, delegated-authority
  // check, atomic application and rollback boundary are protected production controls.
  "build/tools/lib/ox_engineering_writer.mjs",
  "build/tools/test_ox_engineering_writer.mjs",
  // Stage retry causes, terminal-order supersession, and its end-to-end proofs are protected
  // control-plane behavior. These suites must ship with any workflow retry lifecycle change.
  "build/tools/lib/work_orders.mjs",
  "build/tools/episode_diagnosis_bridge.mjs",
  // The episode bridge constructs hash-bound model prompts and the boundary test proves that
  // returned artifacts cannot escape their declared paths. Both are production authority.
  "build/tools/episode_worker_bridge.mjs",
  "build/tools/test_episode_worker_boundary.mjs",
  // Startup maintenance decides which external-state refreshes may run automatically. The policy,
  // controller, and proof are trust-bearing; their runtime stamps/catalogs remain outside the gate.
  "build/config/maintenance_policy.json",
  "build/schemas/maintenance_policy.schema.json",
  "build/tools/lib/maintenance.mjs",
  "build/tools/test_maintenance.mjs",
  // Startup/preflight/provider leases and the shared exact-episode resolver decide whether
  // production work may be reused, probed, or attributed. Keep their implementation and proof pinned.
  "build/tools/lib/capability_lease.mjs",
  "build/tools/lib/episode_arbitration.mjs",
  // External media executables are runtime bytes, but their source, version, checksum and
  // bootstrap authority are protected. A provider cannot silently replace the executable.
  "build/config/media_toolchain.json",
  "build/tools/lib/media_toolchain.mjs",
  "build/tools/test_media_toolchain.mjs",
  "build/config/provider_rate_limits.json",
  "build/tools/lib/provider_rate_limits.mjs",
  "build/tools/test_provider_rate_limits.mjs",
  // Recovery routing decides which production stage may execute. It is control-plane code,
  // not a producer: changing it must fail closed until the user establishes a new baseline.
  "build/tools/lib/recovery_resolver.mjs",
  "build/tools/resume_episode.mjs",
  "build/tools/resume_audit.mjs",
  "build/tools/test_resume_anytime.mjs",
  "build/tools/test_recovery_resume.mjs",
  // Phase 3.4 persistent job plane: this is executable authority over intake, leasing,
  // episode reservation, and outer-agent dispatch. It must fail closed on any change.
  "build/tools/autopilot.mjs",
  "build/tools/lib/autopilot_supervisor.mjs",
  "build/tools/lib/autopilot_drain.mjs",
  "build/tools/lib/pending_adoption.mjs",
  "build/tools/test_pending_adoption.mjs",
  "build/tools/lib/stage_input_fingerprint.mjs",
  "build/tools/test_production_routing.mjs",
  "build/tools/test_autopilot_workflow_resume_integration.mjs",
  "build/tools/lib/job_store.mjs",
  "build/tools/lib/channel_research.mjs",
  "build/tools/lib/asr_timing.mjs",
  "build/tools/test_asr_timing.mjs",
  "build/tools/supervisor_probe.mjs",
  "build/tools/test_agent_space_route.mjs",
  "build/tools/test_affected_tests_pool.mjs",
  "build/tools/test_affected_tests_pool_identity.mjs",
  "build/tools/test_affected_tests_pool_shared.mjs",
  "build/tools/test_affected_tests_pool_runner.mjs",
  "build/tools/fixtures/affected_tests_pool_fixture.mjs",
  "build/tools/test_canonical_test_reuse.mjs",
  "build/tools/lib/disk_budget.mjs",
  "build/tools/test_disk_budget_lifetime.mjs",
  "build/tools/lib/job_revision.mjs",
  "build/tools/test_job_revision.mjs",
  "build/tools/lib/workflow_resume_cursor.mjs",
  "build/tools/legacy/test_autopilot_supervisor_s_stage.mjs",
  "build/tools/test_p_supervisor.mjs",
  "build/tools/test_stage_input_fingerprint.mjs",
  "build/tools/test_explicit_episode_reservation.mjs",
  // Autonomous recovery is executable production authority. Its policy, controller and
  // regression proof must be reviewed together; runtime recovery state stays untracked.
  "build/config/autonomous_recovery.json",
  "build/tools/lib/repair_brief.mjs",
  "build/tools/lib/assemblyai_language.mjs",
  "build/tools/lib/invocation_log.mjs",
  // The single authority on whether a beat requires a visible action. HARDCODED because a silent
  // edit here would relax an evidence requirement everywhere at once without touching the reviewer.
  "build/tools/lib/action_intent.mjs",
  "build/tools/lib/review.mjs",
  // Executable review breadth/frontier policy controls how many independent observations are
  // required before selection. It is correctness policy, not ordinary producer configuration.
  "build/config/media_review_policy.json",
  "build/config/treatment_categories.json",
  "build/config/perf_invariants.json",
  "build/config/channel_target_locks.json",
  // Provider capability and pricing metadata controls which models may run and whether spend
  // accounting is trustworthy. It is executable policy, not disposable probe output.
  "build/config/provider_capabilities.json",
  // Decides when a reviewer's answer is unusable and when it is merely misshapen. Loosening this
  // would let coerced or invented verdicts reach selections.json as though the model had spoken.
  "build/tools/lib/review_schema.mjs",
  // Decides which reviewed candidates may enter the finished video and how they are spread across
  // it. HARDCODED because a silent edit here could satisfy the reuse cap on paper while assigning
  // media a reviewer never passed -- the constraint would still report green with the evidence gone.
  "build/tools/lib/selection_graph.mjs",
  // Defines what a frozen media selection is an answer to. A silent edit here would let a golden
  // keep validating after the question it answered had changed -- replaying paid verdicts, and a
  // whole assignment, for inputs that no longer hold. HARDCODED for the same reason the floors are.
  "build/tools/lib/selection_identity.mjs",
  // Phase 3.0 slices A + C. editorial_scenes.mjs IS the rule about what an author may write into the
  // locked storyboard's editorial layer and what must instead be derived downstream; render_input.mjs
  // is the same rule enforced on the way OUT, plus the material identity the generated build/data.mjs
  // is bound to. Weakening either would let creative copy be invented by a deterministic serializer,
  // let a derivable value be authored as prose, or let a render input keep validating after the
  // ownership policy it answered had changed -- the three failure directions Phase 3.0 exists to
  // close. HARDCODED for the same reason lib/selection_identity.mjs is: a definition of what a
  // derived artifact is an ANSWER to must not move without a human seeing the diff. (Slice A left
  // editorial_scenes.mjs in the AUTO block by mistake -- its own note there argued the HARDCODED
  // case -- and the cross-agent record already described it as HARDCODED. Corrected here, in the
  // same pending reapproval batch.)
  "build/tools/lib/editorial_scenes.mjs",
  "build/tools/lib/render_input.mjs",
  "build/tools/lib/render_input_producer.mjs",
  "build/tools/lib/timestamp_resolver.mjs",
  "build/tools/lib/legacy_data_serializer.mjs",
  // Phase 3.0 slice D. The episode's item set and the legacy ITEMS[].n compatibility encoding.
  // HARDCODED because it decides WHICH items an episode has and what each one's stable join key is:
  // loosening its fail-closed reads would let an episode silently render with a missing item, which
  // is precisely the regression that opened this slice (the beat-id regex it replaces returned an
  // empty item set for EP900 and presented it to the author as their own omission).
  "build/tools/lib/item_structure.mjs",
  // Decides which candidate/beat pairs are worth paying a semantic reviewer to judge, and holds the
  // bounds that stop that decision becoming an open-ended bill. HARDCODED because a silent edit
  // could either spend without limit or, worse, quietly admit unreviewed candidates to the frontier
  // in a way that reads as review coverage the episode never actually bought.
  "build/tools/lib/review_frontier.mjs",
  "build/tools/lib/terminal_review_recovery.mjs",
  "build/tools/test_terminal_review_recovery.mjs",
  "build/tools/lib/terminal_assignment.mjs",
  "build/tools/test_terminal_assignment.mjs",
  // The model-free "this candidate can never serve this beat" rule -- rights, media type, duration.
  // HARDCODED and shared: the shortlist producer and the review frontier must refuse exactly the
  // same candidates, and a loosened copy here would put unusable media in front of a paid reviewer.
  "build/tools/lib/candidate_eligibility.mjs",
  // Separates what an owned-library asset IS FOR from what media kind it happens to be. HARDCODED
  // because loosening it would let decorative collections back into evidence candidacy, and
  // tightening it would silently withhold real media from independent review.
  "build/tools/lib/media_role.mjs",
  // Lexical equivalence decides which candidates a relevance query can reach at all -- a silent edit
  // here changes what media is reachable, upstream of every review. HARDCODED, with all morphology
  // delegated to per-language adapters so no single locale quietly becomes the universal rule.
  "build/tools/lib/lexical_normalization.mjs",
  // Guarantees a ranking stage never consumes relevance derived by a superseded algorithm. HARDCODED
  // because a silent edit could reintroduce stale ranking, which changes what media is selected while
  // every gate still reports green.
  "build/tools/lib/relevance_derivation.mjs",
  "build/tools/lib/lexical/en.mjs",
  "build/tools/lib/media_review_ledger.mjs",
  // HARDCODED, not AUTO: this decides the tone and audience every media verdict is scored against.
  // Loosening its fail-closed behaviour would let a run score candidates against a default or empty
  // framing and still report well-formed passes -- a silent change to what "approved media" means.
  "build/tools/lib/channel_framing.mjs",
  "build/tools/lib/sourcing_policy.mjs",
  "build/tools/lib/source_query_contract.mjs",
  "build/tools/lib/provider_essentiality.mjs",
  "build/tools/lib/render_fingerprint.mjs",
  "build/tools/lib/audio_timeline.mjs",
  "build/tools/lib/episode_mode.mjs",
  "build/tools/state.mjs",
  "build/tools/final_acceptance.mjs",
  "build/tools/lib/handoff_guard.mjs",
  "build/tools/verify_handoff_authorization.mjs",
  "build/tools/production_mode.mjs",
  "build/tools/lib/stage_journal.mjs",
  "build/tools/lib/stage_timing.mjs",
  "build/tools/lib/stage_context.mjs",
  "build/tools/lib/engine_gate.mjs",
  "build/tools/test_engine_gate.mjs",
  "build/tools/stage_runner.mjs",
  // W309 locks production dispatch to the strict P00-P13 map and independently rerun P gates.
  "build/tools/execution_map.mjs",
  "build/tools/lib/p_recovery_resolver.mjs",
  "build/tools/lib/p_pipeline_supervisor.mjs",
  "build/schemas/ExecutionMapV4.schema.json",
  "engine/adapters/p_pipeline_evidence.mjs",
  "build/tools/stage_timing.mjs",
  "build/tools/test_stage_timing.mjs",
  "build/tools/stage_status.mjs",
  "build/tools/run_episode.mjs",
  "build/tools/delivery_verify.mjs",
  "build/tools/run_summary_router.mjs",
  "build/tools/delivery_finalize.mjs",
  "build/tools/project_close.mjs",
  // Delivery profile values, post-concat QA, sampled final-frame judgments, and S30 retention
  // decide whether the shipped master is conformant; all are protected gate code/data.
  "build/config/delivery_profiles.json",
  "build/tools/lib/delivery_profiles.mjs",
  "build/tools/lib/final_media_audit.mjs",
  "build/tools/lib/final_watchthrough.mjs",
  "build/tools/lib/final_watchthrough_extraction.mjs",
  "build/tools/lib/episode_media_retention.mjs",
  "build/tools/lib/episode_clear_gate.mjs",
  "build/tools/episode_clear.mjs",
  "build/tools/test_episode_clear_gate.mjs",
  "build/tools/audit_final_media.mjs",
  "build/tools/audit_final_watchthrough.mjs",
  "build/tools/llm_review_final_watchthrough.mjs",
  "build/tools/test_delivery_quality.mjs",
  "build/tools/reset_episode.mjs",
  "build/tools/prepare_concat.mjs",
  "build/tools/verify_final_media.mjs",
  "build/tools/mix_final_audio.mjs",
  "build/tools/lib/clip_use_decision.mjs",
  "build/tools/lib/clip_credit_binding.mjs",
  "build/tools/lib/sot_phase_b.mjs",
  "build/final_concat.sh",
  "build/tools/media_census.mjs",
  "build/tools/audit_semantic_frames_core.mjs",
  "build/tools/storyboard_cycle.mjs",
  "build/tools/compile_storyboard.mjs",
  "build/tools/validate_media_plan.mjs",
  "build/tools/validate_music_plan.mjs",
  "build/tools/validate_sfx_plan.mjs",
  "build/tools/bind_media_plan_intent.mjs",
  "build/tools/creative_author_bridge.mjs",
  "build/tools/creative_qa_verdict.mjs",
  "build/tools/test_production_model_routes.mjs",
  "build/schemas/creative_author_policy.schema.json",
  "build/tools/validate_script_package.mjs",
  "build/contracts/s06_script_package.schema.json",
  "build/fixtures/s06_package_example/beats.json",
  "build/fixtures/s06_package_example/sources.json",
  "build/fixtures/s06_package_example/pronunciations.json",
  // S06 source evidence admission: the deterministic verifier and its regression contract decide
  // whether a live worker's citations can become claims that narration is allowed to bind.
  "build/tools/lib/research_evidence.mjs",
  "build/tools/merge_research_evidence.mjs",
  "build/tools/test_research_evidence.mjs",
  // W53 channel standards: the evidence-derived standards generator, schema, evaluator,
  // adaptive-contract consumer, episode validators and regression fixtures define hard gates.
  "build/tools/channel_standards.mjs",
  "build/tools/lib/channel_standards.mjs",
  "build/schemas/channel_standards.schema.json",
  "build/tools/lib/adaptive_contract.mjs",
  "build/tools/test_channel_standards.mjs",
  "build/tools/verify_library_review.mjs",
  "build/tools/verify_generated_media.mjs",
  "build/tools/verify_media_review.mjs",
  "build/tools/validate_credited_excerpts.mjs",
  "build/tools/verify_music_review.mjs",
  "build/tools/verify_narration_review.mjs",
  "build/tools/verify_sfx_review.mjs",
  "build/tools/audit_all.mjs",
  "build/tools/audit_layout.mjs",
  "build/tools/audit_visual.mjs",
  "build/tools/audit_text.mjs",
  "build/tools/audit_readability.mjs",
  "build/tools/audit_content_dupe.mjs",
  "build/tools/audit_crossref.mjs",
  "build/tools/audit_css_risk.mjs",
  "build/tools/audit_sequence.mjs",
  "build/tools/audit_prose.mjs",
  "build/tools/audit_semantic_frames.mjs",
  "build/tools/audit_gate_security.mjs",
  "build/tools/audit_render_signature.mjs",
  "build/tools/snapshot_regression.mjs",
  // Freezes and validates the accepted media selection. A judge, so HARDCODED by the rule in
  // build/tools/CLAUDE.md: it is the thing that decides whether expensive reviewer evidence may be
  // replayed instead of re-earned.
  "build/tools/selection_golden.mjs",
  "build/tools/guard_snap.mjs",
  "build/tools/verify_transcript_sync.mjs",
  "build/tools/lib/transcript_cue.mjs",
  // transcript_path.mjs (2026-08-07) is HARDCODED for the same reason transcript_cue.mjs is: it
  // decides WHICH recording every timestamp in the episode is derived from. Its predecessor state
  // -- nine hand-built copies of the path, six of them naming a file the producer never writes --
  // both hard-broke gen.mjs and let a stale legacy transcript silently outrank the real one.
  "build/tools/lib/transcript_path.mjs",
  "build/tools/lib/plan_binding.mjs",
  "build/tools/lib/census_integrity.mjs",
  "build/tools/lib/entity_manifest.mjs",
  // Designed-scene subsystem (2026-08-06). HARDCODED because these decide what a beat RENDERS AS:
  // scene_router picks the kind, scene_bindings decides what data is real enough to bind, and
  // claims_schema is the shared definition the producer and the script gate both read. Weakening any
  // of the three would let an unbound or fabricated scene render while every check still says PASS.
  "build/tools/lib/scene_router.mjs",
  "build/tools/lib/scene_bindings.mjs",
  "build/tools/lib/claims_schema.mjs",
  "build/tools/lib/media_geometry.mjs",
  "build/tools/lib/structure_envelope.mjs",
  "build/tools/lib/script_shape.mjs",
  "build/tools/plan_structure.mjs",
  "build/tools/measure_script_shape.mjs",
  "build/tools/test_sfx_library.mjs",
  "build/tools/measure_media_geometry.mjs",
  "build/tools/author_render_input.mjs",
  "build/tools/serialize_data_module.mjs",
  "build/tools/run_render_bridge.mjs",
  "build/tools/author_media_shortlist.mjs",
  // Placement advice is non-authoritative, but this verifier controls which hints enter S13/S15 and must fail closed.
  "build/tools/lib/placement_advisory_contract.mjs",
  "build/tools/verify_placement_advisory.mjs",
  "build/tools/author_storyboard_draft.mjs",
  "build/tools/author_library_review.mjs",
  "build/tools/author_stock_shortlist.mjs",
  "build/tools/lib/production_ready.mjs",
  // Shared host capability probe: prevents model fan-out when the cross-project quota or
  // media-knowledge state path cannot be created/renamed/locked by the production worker.
  "build/tools/lib/host_capabilities.mjs",
  "build/tools/refresh_episode_cursor.mjs",
  "build/pipeline.contract.mjs",
  "build/tools/preflight_media_sources.mjs",
  "build/tools/preflight_documentary.mjs",
  "build/tools/preflight.mjs",
  "build/tools/briefing.mjs",
  "build/tools/youtube_meta.mjs",
  "build/tools/sync_suite.mjs",
  "build/tools/test_provider_contracts.mjs",
  "build/tools/test_source_query_contract.mjs",
  "build/tools/test_channel_neutral_engine_invariants.mjs",
  "build/tools/test_architecture_regressions.mjs",
  "build/tools/test_claude_desktop_only.mjs",
  "build/tools/test_zero_touch_delivery.mjs",
  // Phase 3.2: the authored music-plan validator must retain its standalone
  // regression proof; otherwise a future change could weaken the control-plane
  // contract while its production routes still appear intact.
  "build/tools/test_music_plan.mjs",
  "build/tools/test_audio_plan.mjs",
  "build/tools/test_audio_timeline.mjs",
  "build/tools/test_clip_use_decision.mjs",
  "build/tools/test_clip_credit_binding.mjs",
  "build/tools/test_sot_phase_b.mjs",
  "build/tools/test_execution_blueprint.mjs",
  // Pins the canonical-transcript contract (2026-08-07), including the repo-wide scan that stops
  // any tool rebuilding the dead TH_Converted.json literal. Unpinned, the scan could be quietly
  // weakened and the nine-site drift would simply recur.
  "build/tools/test_transcript_path.mjs",
  // Pins the "unpriced is not free" distinction (2026-08-07). The whole value of the fix is that
  // two calls costing $0.00 in the ledger mean different things; a future tidy-up that merges them
  // back would look like a simplification and would silently restore an unbounded spend path.
  // Per-project Gemini credential quarantine proof: only confirmed permanent credential failures
  // may be removed from the shared scheduler; timeouts and model-specific quota stay retryable.
  "build/tools/test_gemini_key_probe.mjs",
  // Pins that the schema validator REFUSES keywords it cannot check. A partial validator that
  // silently ignores an unimplemented constraint is worse than none: it manufactures confidence.
  "build/tools/test_schema_check.mjs",
  "build/tools/lib/schema_check.mjs",
  // The render-plan contract itself. audit_all.mjs now asserts shape from this file rather than
  // from a second copy in JavaScript, so weakening it silently weakens the render gate.
  "build/schemas/render_plan.schema.json",
  // Phase 2.5 production-layer tests. transcript_cue is the EP001 74s-drift remediation; review owns
  // every scoring floor and the rights classification (a bug here ships an unlicensed asset); the
  // scene router decides what a beat renders as when no footage fits.
  "build/tools/test_transcript_cue.mjs",
  "build/tools/test_review_scoring.mjs",
  "build/tools/test_corpus_identity.mjs",
  "build/tools/test_review_frontier.mjs",
  "build/tools/test_lexical_relevance.mjs",
  "build/tools/test_scene_router.mjs",
  "build/tools/test_episode_flow.mjs",
  // Phase 3.0 slice A. Pins that the editorial-authoring contract is actually enforced: that every
  // required global slot is checked, that a DETERMINISTIC_DERIVATION field cannot be authored as
  // prose, and that placeholder copy does not satisfy a card. Its valid fixture is SYNTHESIZED from
  // legacy_data_contract.json rather than hand-written, so the two cannot drift apart silently.
  "build/tools/test_editorial_scenes.mjs",
  // Phase 3.0 slice C. Pins that the typed render_input artifact executes the ownership contract:
  // every renderRequired field enforced one at a time, a missing CREATIVE_AUTHORED value failing
  // closed instead of defaulting, a legacy-compatibility row refusing invented content, and the
  // material-identity property in both directions -- every material input invalidates, no runtime
  // noise does. Its fixture is SYNTHESIZED from legacy_data_contract.json and is deliberately not
  // EP900-shaped, so the schema cannot silently specialize to one episode.
  "build/tools/test_render_input.mjs",
  "build/tools/test_render_bridge.mjs",
  "build/tools/test_timestamp_authority.mjs",
  "build/tools/test_script_beat_lineage.mjs",
  // Phase 3.0 slice D. Pins that an episode's item set comes from explicit script metadata and never
  // from beat-id spelling, that the legacy n encoding is ONE rule (with EP001's historical numbering
  // as a read-only oracle, including the bonus list where history was internally inconsistent), and
  // that every half-declared, duplicated or interleaved structure fails closed rather than yielding
  // a quietly smaller item set.
  "build/tools/test_item_structure.mjs",
  // The scope guard that keeps fabricated review verdicts and rights evidence out of a real
  // episode. HARDCODED because it IS the security boundary: the reserved-range refusal, the
  // synthetic stamp, and the check that rejects synthetic evidence in a real episode all live
  // here. The generator that calls it is AUTO -- see the note beside it in GATE_FILES_AUTO.
  "build/tools/lib/fixture_episode.mjs",
  "build/tools/validate_architecture.mjs",
  // Defect 003 intake ownership, its byte-safety proof, and startup no-repeat proof are
  // control-plane correctness code: changing any of them must fail closed.
  "build/tools/lib/episode_intake.mjs",
  "build/tools/test_episode_intake.mjs",
  "build/config/image_treatment_policy.json",
  "build/tools/lib/image_treatment.mjs",
  "build/tools/lib/depth_map.mjs",
  "build/tools/test_image_treatment.mjs",
  "build/config/media_framing_policy.json",
  // The pool-first flow selector and its W103 cutover state are protected policy data.
  "build/config/media_flow.json",
  // Episode-to-flow defaults are data; W103 remains the authority that can permit a pool-first selection.
  "build/config/media_flow_selection.json",
  // Cloud render backend selection and per-workspace free-credit ceilings (W207); disabled until a live probe passes.
  "build/config/render_backends.json",
  "build/config/media_library_roots.json",
  "build/config/storyboard_intelligence.json",
  // Phase 3.0 slice A: storyboard.mjs's editorialScenes gate now EXECUTES this contract -- it reads
  // the SPECIAL slot catalog, the required/optional split, and each ITEMS row's inEditorialScenes +
  // editorialShape to decide what an author may write. Loosening a row from CREATIVE_AUTHORED to
  // DETERMINISTIC_DERIVATION would silently license the downstream serializer to invent that value,
  // which is the whole failure Phase 3.0 removes. The file's own header claimed it was registered
  // here from the day it was written (c32aa84); it was not, so this closes that gap too.
  "build/config/legacy_data_contract.json",
  "build/config/provider_registry.json",
  "build/config/data_source_registry.json",
  "build/config/generated_image_profile.json",
  // Transparent image artifacts carry evidence-bearing alpha floors, route capability declarations,
  // and durable completion semantics. Keep the contract and its regression together in the
  // hardcoded tier so a future route cannot silently claim alpha support or relax the raster proof.
  "build/config/transparent_image_artifact.json",
  "build/tools/lib/image_artifacts.mjs",
  "build/tools/lib/image_work_orders.mjs",
  "build/tools/test_transparent_image_artifacts.mjs",
  "build/config/codex_image_routing.json",
  "build/tools/run_generated_residuals.mjs",
  "build/tools/test_codex_image_route.mjs",
  "build/tools/wassupdoc_autonomous.mjs",
  "build/config/documentary_sourcing_policy.json",
  "build/config/designed_scene_kinds.json",
  "build/config/credited_excerpt_policy.json",
  "build/config/p05_moment_index.json",
  "build/config/youtube_transformative_policy.json",
  "build/config/sot_policy.json",
  "production/CHANNEL_PROFILE.md",
  "production/BRAND_SYSTEM.md",
  "production/AUDIENCE_STYLE.md",
  "production/DESIGN.md",
  "production/FORMAT_DNA.json",
  "production/EXECUTION_MAP.json",
  "production/SUPERVISOR_POLICY.json",
  "production/OWNED_SFX_LIBRARY.json",
  "production/OPERATIONAL_PLAN.md",
  "production/KPI_MONITORING.md",
  "production/API_OPTIMIZATION.md",
  "production/API_STATUS.md",
  "build/style_profiles/listicle_senior.json",
  "build/style_profiles/documentary.json",
  "build/style_profiles/true_crime.json",
  "build/style_profiles/explainer.json",
  "build/config/llm_routing.json",
  // P2c fix (2026-07-27): these 4 config files were in NEITHER integrity tier -- freely
  // agent-editable while other tools gate on their contents (preflight_documentary.mjs gates on
  // narration_profile.json's status/voiceId; skill_routing.json controls which skills each stage
  // may invoke). Gate DATA that nothing pins is a gate that can be silently weakened.
  "build/config/music_scoring_policy.json",
  "build/config/narration_profile.json",
  "build/config/narration_reread_authority.json",
  "build/config/skill_routing.json",
  "build/config/ambience_policy.json",
  "build/config/creative_contract_defaults.json",
  "build/config/disk_budget.json",
  "build/config/engine_gate.json",
  "build/config/media_enhance_policy.json",
  "build/config/narrative_intelligence.json",
  "build/config/niche_media_semantics.json",
  "build/config/presenter_modes.json",
  "build/config/review_gateway_policy.json",
  "build/config/s15_s30_release_qualification.json",
  "build/config/skill_freshness.json",
  "build/config/spatial_sources.json",
  "build/config/spatial_visual_policy.json",
  "build/config/supervisor_side_lane.json",
  "build/config/channel_profiles.json",
  "build/config/treatment_fit_policy.json",
  "build/config/staleness_reconciliation.json",
  "build/config/style_profile_registry.json",
  "build/config/transition_policy.json",
  "build/config/treatment_qa_profiles.json",
  "build/config/vo_master_policy.json",
  "build/config/audio_event_policy.json",
  "build/config/audio_source_classes.json",
  "build/config/titanic_works_audio_policy.json",
  "build/config/free_first_routing.json",
  "build/config/retention_policy.json",
  "build/config/section_sound_policy.json",
  "build/config/rule_registry.json",
  "build/config/provider_rate_limits.draft.json",
  "build/tools/lib/narration_profile.mjs",
  "build/tools/lib/external_action_guard.mjs",
  "build/tools/lib/secret_redaction.mjs",
  "build/tools/test_rule_registry.mjs",
  "build/tools/test_perf_invariants.mjs",
  "build/tools/test_spoken_text.mjs",
  "build/tools/test_free_first_routing.mjs",
  "build/tools/tts_ai33.mjs",
  "build/tools/lib/spoken_text.mjs",
  "build/tools/lib/free_first_router.mjs",
  // Channel schemas define runtime contracts; hardening enforcement and its local instructions stay pinned.
  // build/config/provider_specs/* are the approved first comparison baseline for provider docs.
  // The watcher reads them but stores all current snapshots under build/runtime/provider_specs.
  "build/schemas/channel_profile.schema.json",
  "build/tools/CLAUDE.md",
  "build/config/CLAUDE.md",
  "scripts/CLAUDE.md",
  "videos/CLAUDE.md",
  "docs/ADAPTIVE_CONTRACT.md",
  "docs/CHANNELS.md",
  "docs/CHANNEL_LAUNCH_PLAYBOOK.md",
  "docs/NICHE_PRESETS.md",
  "docs/PARALLAX_CONTRACT.md",
  "docs/SOT_CONTRACT.md",
  // Typed failure handling, local implementation routing, channel readiness, and
  // catalog adoption checks are execution boundaries; source and validators stay pinned.
  "build/config/failure_policy.json",
  "build/schemas/failure_policy.schema.json",
  "build/tools/lib/failure_policy.mjs",
  "build/tools/lib/automatic_repair.mjs",
  "build/tools/auto_repair_runner.mjs",
  "build/tools/autopilot_status.mjs",
  "build/tools/lib/auto_repair_dispatch.mjs",
  "build/tools/test_auto_repair_runner.mjs",
  "plan/tools/lane.sh",
  "build/config/channel_doctor_checks.json",
  "build/tools/channel_doctor.mjs",
  "build/tools/lib/hyperframes_catalog.mjs",
  "build/tools/lib/generic_catalog_emission.mjs",
  "build/tools/lib/hyperframes_render_wrapper.mjs",
  "build/tools/lib/hyperframes_registry_watch.mjs",
  "build/tools/lib/treatment_registry.mjs",
  "build/tools/test_catalog_adopted_treatments.mjs",
  "build/tools/test_hyperframes_catalog.mjs",
  "build/tools/test_hyperframes_registry_watch.mjs",
  "build/tools/test_treatment_qa_profiles.mjs",
  "build/tools/test_treatment_registry.mjs",
  "build/tools/lib/treatment_qa_review.mjs",
  "build/tools/render_chapter.mjs",
  "build/gen.mjs",
  "build/treatments/video.mjs",
  "build/tools/test_video_treatment.mjs",
  "build/treatments/catalog_adopted.mjs",
  "build/config/hyperframes_registry_hashes.json",
  "build/schemas/hyperframes_registry_hashes.schema.json",
  "hyperframes.lock.json",
];

// AUTO: everything else that is still gate-class (judges output, enforces sequencing, or is
// executable policy) but runs autonomously. Drift here remains tracked and blocks until an
// explicit adoption. If the user ever wants a specific file moved back to HARDCODED, that's a one-line
// edit here reviewed like any other HARDCODED change.
export const GATE_FILES_AUTO = [
  // W506 remains AUTO until the protected baseline can be reapproved at release.
  "build/tools/lib/p_premium_gates.mjs",
  "build/tools/lib/p_crossref_gate.mjs",
  "build/tools/lib/p_chapter_audit.mjs",
  "build/tools/test_w516_crossref_gate.mjs",
  "build/tools/test_w506_premium_gates.mjs",
  // W511 channel media memory (usage, accepted/rejected, source trust) stays AUTO until the next protected-baseline reapproval.
  "build/tools/lib/channel_media_memory.mjs",
  "build/tools/test_w511_media_memory.mjs",
  "build/tools/test_w517_media_fingerprints.mjs",
  "build/tools/lib/release_train_fixture.mjs",
  "build/tools/test_engine_release_train.mjs",
  "build/tools/test_engine_release_train_units.mjs",
  "build/tools/test_engine_release_train_units_discovery.mjs",
  "build/tools/test_engine_release_train_units_failures.mjs",
  "build/tools/test_engine_release_train_units_new_failure.mjs",
  "build/tools/test_engine_release_train_units_protected_failures.mjs",
  "build/tools/fixtures/engine_release_train_units_fixture.mjs",
  "build/tools/lib/git_batch.mjs",
  "build/tools/lib/codex_text_client.mjs",
  "build/tools/test_codex_text_client.mjs",
  "build/tools/test_autopilot_supervisor_p_stage.mjs",
  "build/tools/test_p00_capability_snapshot.mjs",
  "build/qualification/treatments/index.json",
  "build/qualification/treatments/receipts/animated-bar-chart.json",
  "build/qualification/treatments/receipts/atmosphere.json",
  "build/qualification/treatments/receipts/bar-chart-race.json",
  "build/qualification/treatments/receipts/before-after-wipe.json",
  "build/qualification/treatments/receipts/callout.json",
  "build/qualification/treatments/receipts/camera-dolly-zoom.json",
  "build/qualification/treatments/receipts/camera-rig-depth-stack.json",
  "build/qualification/treatments/receipts/chart.json",
  "build/qualification/treatments/receipts/comparison-split.json",
  "build/qualification/treatments/receipts/comparison.json",
  "build/qualification/treatments/receipts/count-up.json",
  "build/qualification/treatments/receipts/cut-the-curve.json",
  "build/qualification/treatments/receipts/decline-chart.json",
  "build/qualification/treatments/receipts/designed-scene.json",
  "build/qualification/treatments/receipts/diagram.json",
  "build/qualification/treatments/receipts/directional-wipe.json",
  "build/qualification/treatments/receipts/evidence-card.json",
  "build/qualification/treatments/receipts/fade-through.json",
  "build/qualification/treatments/receipts/freeze-frame-dressing.json",
  "build/qualification/treatments/receipts/globe-corridor.json",
  "build/qualification/treatments/receipts/grade-split-reveal.json",
  "build/qualification/treatments/receipts/grain-overlay.json",
  "build/qualification/treatments/receipts/hw-arrow.json",
  "build/qualification/treatments/receipts/hw-box-label.json",
  "build/qualification/treatments/receipts/hw-callout-circle.json",
  "build/qualification/treatments/receipts/hw-path-text.json",
  "build/qualification/treatments/receipts/light-sweep-pass.json",
  "build/qualification/treatments/receipts/lt-accent-underline.json",
  "build/qualification/treatments/receipts/lt-side-rule.json",
  "build/qualification/treatments/receipts/map-choropleth.json",
  "build/qualification/treatments/receipts/map-locator.json",
  "build/qualification/treatments/receipts/map-route.json",
  "build/qualification/treatments/receipts/marker-highlight.json",
  "build/qualification/treatments/receipts/match-cut.json",
  "build/qualification/treatments/receipts/mk-line-graph.json",
  "build/qualification/treatments/receipts/number-wheel.json",
  "build/qualification/treatments/receipts/nyt-graph.json",
  "build/qualification/treatments/receipts/object-3d.json",
  "build/qualification/treatments/receipts/outline-draw.json",
  "build/qualification/treatments/receipts/pan-stations.json",
  "build/qualification/treatments/receipts/parallax-unzoom.json",
  "build/qualification/treatments/receipts/parallax-zoom.json",
  "build/qualification/treatments/receipts/pull-back-reveal.json",
  "build/qualification/treatments/receipts/push-in.json",
  "build/qualification/treatments/receipts/rack-focus.json",
  "build/qualification/treatments/receipts/scroll-camera-story.json",
  "build/qualification/treatments/receipts/split-flap-board.json",
  "build/qualification/treatments/receipts/stat-callout.json",
  "build/qualification/treatments/receipts/still-motion.json",
  "build/qualification/treatments/receipts/strikethrough-replace.json",
  "build/qualification/treatments/receipts/swiss-grid.json",
  "build/qualification/treatments/receipts/text-match-cut.json",
  "build/qualification/treatments/receipts/titlecard-calm.json",
  "build/qualification/treatments/receipts/tracked-annotation.json",
  "build/qualification/treatments/receipts/us-map-flow.json",
  "build/qualification/treatments/receipts/us-map.json",
  "build/qualification/treatments/receipts/video.json",
  "build/qualification/treatments/receipts/vignelli.json",
  "build/qualification/treatments/receipts/vignette.json",
  "build/qualification/treatments/receipts/vox-annotate.json",
  "build/qualification/treatments/receipts/warm-grain.json",
  "build/qualification/treatments/receipts/yt-circle-pointer.json",
  "build/schemas/TreatmentQualificationIndexV1.schema.json",
  "build/schemas/TreatmentQualificationV1.schema.json",
  "build/tools/lib/qualification_identity.mjs",
  "build/tools/test_qualification_identity.mjs",
  "build/tools/declare_treatment_capabilities.mjs",
  "build/tools/test_treatment_capabilities.mjs",
  "build/tools/test_w481_treatment_geometry.mjs",
  "build/tools/test_w497_p05_visual_judge.mjs",
  "build/tools/lib/p05_moment_index.mjs",
  "build/tools/test_w510_p05_moment_index.mjs",
  // Test temp fixtures use symlink-safe cleanup and an exit hook to avoid OS-temp leaks.
  "build/tools/lib/test_temp.mjs",
  "build/tools/test_test_temp.mjs",
  "build/tools/channel_profile.mjs",
  "build/tools/p03_requirements.mjs",
  "build/tools/p04_discovery.mjs",
  "build/tools/lib/p04_demand.mjs",
  "build/tools/lib/p05_demand.mjs",
  "build/tools/lib/p05_claude_judge.mjs",
  "build/tools/p05_checks.mjs",
  "build/tools/p06_inventory_gate.mjs",
  "build/tools/lib/p_media_adapters.mjs",
  "build/tools/lib/p_editorial_adapters.mjs",
  "build/tools/test_p07_p11_pipeline.mjs",
  "build/tools/p00_bind_qualify.mjs",
  "build/tools/p01_script_evidence.mjs",
  "build/tools/lib/text_repair.mjs",
  "build/tools/test_w503_text_repair.mjs",
  "build/tools/p02_narration_alignment.mjs",
  "build/tools/lib/narration_reread.mjs",
  "build/tools/test_narration_reread.mjs",
  "build/tools/lib/p_input_revision.mjs",
  "build/tools/test_p_input_revision.mjs",
  "build/tools/lib/provider_use_qualification.mjs",
  "build/tools/test_provider_use_qualification.mjs",
  // W535 per-provider query profiles: probe-derived, re-selected whenever a provider is re-probed.
  "build/config/provider_query_profiles.json",
  "build/tools/lib/provider_query_profiles.mjs",
  "build/tools/test_w535_provider_query_profiles.mjs",
  "build/tools/test_w536_provider_native.mjs",
  "build/tools/test_w537_media_pacing.mjs",
  "build/tools/migrate_p_pipeline.mjs",
  // Provider docs audit and contracts are MAINTAINED BY the provider contract watch (a degraded/healthy
  // transition is a real-world observation). HARDCODED pinning made every legitimate transition a gate
  // stop (2026-09-26, NOAA/USGS degraded); AUTO keeps them tracked and ledger-logged without blocking.
  "build/config/provider_docs_audit.json",
  "build/config/provider_contracts.json",
  // 2026-09-24 overnight integration: producer/retriever tools behind stage_runner package scripts.
  "build/tools/media_enhance.mjs",
  "build/tools/setup_media_tools.mjs",
  "build/tools/package_thumbnails.mjs",
  "build/tools/script_retention_check.mjs",
  "build/tools/retention_learn.mjs",
  "build/tools/comments_learn.mjs",
  "build/tools/lib/retention_feedback.mjs",
  "build/tools/lib/comments_learn.mjs",
  "build/tools/lib/retention_check.mjs",
  "build/tools/lib/thumbnail_compose.mjs",
  "build/tools/author_sfx_autoplace.mjs",
  "build/tools/lib/sfx_autoplace.mjs",
  "build/tools/lib/sfx_cues.mjs",
  "build/tools/test_retention_feedback.mjs",
  "build/tools/test_comments_learn.mjs",
  "build/tools/test_retention_thumbnail.mjs",
  "build/tools/test_sfx_autoplace.mjs",
  "build/tools/generate_ambience_ai33.mjs",
  "build/tools/test_channel_projects.mjs",
  "build/tools/channel_sync.mjs",
  "build/tools/channel_status.mjs",
  "build/tools/channel_init.mjs",
  // W30-PROV: provider contract watch (docs/spec drift diagnostics and runtime recommendations;
  // approved provider contracts and baseline snapshots are read-only) and OmniRoute lifecycle.
  "build/tools/provider_contract_watch.mjs",
  "build/tools/lib/provider_contract_watch.mjs",
  // W33-ARCH: provider cooldown state, bounded LoC/Labs acquisition, and data-only NCEI adapter.
  "build/tools/lib/host_rate_limiter.mjs",
  "build/tools/lib/providers/archival_sources.mjs",
  "build/tools/lib/providers/ncei_access.mjs",
  "build/tools/test_host_rate_limiter.mjs",
  "build/tools/test_ncei_access.mjs",
  "build/tools/test_archival_sources.mjs",
  "build/tools/test_provider_contract_watch.mjs",
  "build/tools/test_provider_qualification_release.mjs",
  "build/tools/test_provider_page_reuse.mjs",
  "build/tools/test_provider_qualification_lineage.mjs",
  "build/tools/test_niche_presets.mjs",
  "build/tools/lib/omniroute_lifecycle.mjs",
  "build/tools/refresh_provider_limits.mjs",
  // Maintenance producer for per-key Gemini capability evidence. The client consumes only its
  // permanent credential-invalid classification; all other probe outcomes remain eligible.
  "build/tools/probe_gemini_keys.mjs",
  "build/tools/generate_image_codex.mjs",
  "build/tools/generate_image_agentspace.mjs",
  // Runtime model discovery writes an untrusted availability snapshot; the routing policy and
  // parser are HARDCODED, while this refresh producer is independently consumed and checked.
  "build/tools/refresh_opencode_go_models.mjs",
  // OmniRoute catalog/health discovery writes an untrusted availability snapshot; its trusted
  // loopback destination, explicit-model policy and qualification reducer remain protected.
  "build/tools/refresh_omniroute_models.mjs",
  "build/tools/refresh_omniroute_free_inventory.mjs",
  // The fixture generator. AUTO, not HARDCODED, and the distinction is the standing one for this
  // tier: it is a PRODUCER whose output is independently judged by HARDCODED validators. Every
  // safety property it has is enforced elsewhere -- lib/fixture_episode.mjs (HARDCODED) owns the
  // reserved-range refusal and the synthetic stamp, and the same gates that judge a real episode
  // judge everything it writes. It is also the file this overhaul iterates on most, and a tier
  // that demands a human reapproval per iteration would push the work toward not using a fixture
  // at all, which is the outcome the fixture exists to prevent.
  "build/tools/make_fixture_episode.mjs",
  // Channel-scoped brand data, deliberately AUTO: re-skinning a new channel must not require a
  // gate reapproval, which is the whole point of keeping appearance out of build/config/. The
  // enforcement that matters -- the missing-file and unverified-licence refusals -- lives in
  // gen.mjs, which is HARDCODED.
  "production/BACKDROP_LIBRARY.json",
  "build/tools/fetch_entity_inventory.mjs",
  "build/tools/author_media_plan_generic.mjs",
  "build/tools/research_evidence_generic.mjs",
  "build/tools/prepare_episode.mjs",
  "build/tools/storyboard.mjs",
  "build/tools/storyboard_advisor.mjs",
  "build/tools/study_competitor.mjs",
  "build/tools/analyze_reference_videos.mjs",
  "build/tools/register_credited_excerpt.mjs",
  "build/tools/media_library_census.mjs",
  "build/tools/sync_library_miss_binding.mjs",
  "build/tools/register_generated_media.mjs",
  "build/tools/cutout.mjs",
  "build/tools/lib/provider_clients.mjs",
  "build/tools/lib/sot_plan.mjs",
  "build/tools/lib/transcript_match.mjs",
  "build/tools/lib/sot_extract.mjs",
  "build/tools/lib/voice_isolation.mjs",
  "build/tools/lib/sot_voice_isolate.py",
  "build/tools/lib/sot_captions.mjs",
  "build/tools/lib/sot_safety.mjs",
  "build/tools/lib/media_enhance.mjs",
  "build/tools/test_sot_phase_a.mjs",
  "build/tools/lib/clip_credits.mjs",
  "build/tools/test_clip_credits.mjs",
  "build/tools/lib/youtube_packaging.mjs",
  "build/tools/test_youtube_packaging.mjs",
  "build/tools/test_sot_update.mjs",
  "build/tools/test_media_enhance_archival.mjs",
  "build/tools/lib/media_object_paths.mjs",
  "build/tools/lib/face_check.mjs",
  "build/tools/lib/detect_faces.py",
  "build/tools/snap_timestamps.mjs",
  "build/tools/slice_episode.mjs",
  "build/tools/lib/http.mjs",
  // OpenCode Go transport adapter: API protocol/auth plumbing is AUTO, while model selection,
  // cost classification, catalog normalization, and orchestration policy remain HARDCODED.
  "build/tools/lib/opencode_worker_executor.mjs",
  "build/tools/qualify_opencode_workers.mjs",
  "build/tools/lib/env.mjs",
  "build/tools/lib/files.mjs",
  "build/tools/lib/batch_hash.mjs",
  // Frozen pool-flow interface helper; selectors and identity hashing are AUTO-tier library plumbing.
  "build/tools/lib/media_flow_identity.mjs",
  "build/tools/lib/media_pool_adapter.mjs",
  // W104-D catalog normalization and fail-closed source/rights classification.
  "build/tools/lib/pool_catalog_adapter.mjs",
  "build/tools/media_adapters/maps/catalog.mjs",
  "build/tools/media_adapters/diagrams/catalog.mjs",
  "build/tools/media_adapters/three_d/catalog.mjs",
  "build/tools/lib/pool_index.mjs",
  // W106's author/verifier publish only rank-and-attention hints; S15 exact-use review and S16 apply remain the authority.
  "build/tools/author_placement_advisory.mjs",
  "build/tools/ec2_render.mjs",
  "build/tools/lambda_render.mjs",
  "build/tools/transcribe_aai.mjs",
  "build/tools/chroma_key.mjs",
  "build/tools/episode_metrics.mjs",
  "build/tools/gemini_key_status.mjs",
  "build/tools/slice_source.mjs",
  "build/tools/wm_login.mjs",
  "build/tools/fetch_history_media.mjs",
  "build/tools/media_library.mjs",
  "build/tools/lib/media_library_contract.mjs",
  "build/tools/generate_image_ai33.mjs",
  "build/tools/generate_image_pollinations.mjs",
  "build/tools/generate_music_ai33.mjs",
  "build/tools/generate_sfx_ai33.mjs",
  // Channel SFX kit stocking: a producer like generate_sfx_ai33 -- it only writes pending-review
  // rows; promotion to approved stays with the HARDCODED verify_sfx_review path.
  "build/tools/stock_sfx_kit.mjs",
  // Isolated OpenCV contrib venv setup (build/runtime/venv-cv): environment producer, not a judge.
  "build/tools/setup_cv_env.mjs",
  "build/tools/prepare_gpt_image_prompt.mjs",
  "build/tools/register_generated_image.mjs",
  "build/tools/credentials_status.mjs",
  "build/tools/lib/ai33_client.mjs",
  // W48-SPOKEN: deterministic narration wording checks and the mocked-tested AI33 dictionary adapter.
  "build/tools/lib/ai33_pronunciation_dictionary.mjs",
  // Free-first multimodal routing and the repository-owned temporal contract are protected
  // because llm_client.mjs and review workers consume them as capability/policy inputs. Keeping
  // these files outside the gate would allow an unpinned route or reducer change to alter review
  // behavior without a commit-bound attestation.
  "build/tools/lib/gemini_live_temporal.mjs",
  "build/tools/lib/gemini_live_client.mjs",
  "build/tools/lib/gemini_flash_temporal.mjs",
  // Free-first multimodal analysis envelope. These adapters are protected because they bind
  // exact input identity, cache reuse, transmission authority, and the non-evidence boundary
  // between local/embedding analysis and authoritative media review.
  "build/tools/lib/analysis_envelope.mjs",
  "build/tools/lib/local_candidate_analysis.mjs",
  "build/tools/lib/gemini_embedding.mjs",
  "build/tools/test_analysis_envelope.mjs",
  "build/tools/test_local_candidate_analysis.mjs",
  "build/tools/test_gemini_embedding.mjs",
  "build/tools/lib/temporal_frame_verdict.mjs",
  "build/tools/lib/temporal_frame_packet.mjs",
  "build/tools/test_gemini_live_temporal.mjs",
  "build/tools/test_gemini_flash_temporal.mjs",
  "build/tools/test_temporal_frame_verdict.mjs",
  "build/tools/test_temporal_frame_packet.mjs",
  // W302 locks P10 inputs and compiles a closed, hash-bound render graph. The schemas, compiler,
  // and direct acceptance proof travel together so neither the generated lock nor closure can
  // silently lose its source, rights, capability, parameter, timing, or renderer bindings.
  "build/schemas/StoryboardLockV2.schema.json",
  "build/schemas/RenderGraphV2.schema.json",
  "build/schemas/AssetClosureV1.schema.json",
  "build/tools/p10_lock_compile.mjs",
  // W513 media enhancement: P10-only content-addressed derivatives (crop, overlay treatment, archival restore, still upscale).
  "build/tools/lib/p_media_enhance.mjs",
  "build/schemas/MediaEnhancementV1.schema.json",
  "build/tools/lib/render_graph.mjs",
  "build/tools/test_render_graph_compile.mjs",
  "build/tools/lib/assembly_handoff.mjs",
  "build/tools/lib/p_render_adapters.mjs",
  "build/tools/p07_allocate.mjs",
  "build/tools/p09_audio_plan.mjs",
  "build/tools/p11_render_chapters.mjs",
  "build/tools/p12_delivery.mjs",
  "build/tools/lib/p12_targeted_repair.mjs",
  "build/tools/lib/p12_repair_seams.mjs",
  "build/tools/test_p12_targeted_repair.mjs",
  // W515 production wiring of the W509/W511/W512/W513 seams (AUTO until the next protected-baseline reapproval).
  "build/tools/lib/p12_critic_defect.mjs",
  "build/tools/lib/p12_repair_production.mjs",
  "build/tools/lib/p08_beat_replacement.mjs",
  "build/tools/lib/p_replacement_flags.mjs",
  "build/tools/lib/p_coverage_reopen.mjs",
  "build/tools/test_w515_p12_repair_wiring.mjs",
  "build/tools/test_w519_p12_operation_repairs.mjs",
  "build/tools/test_w515_critic_and_must_avoid.mjs",
  "build/tools/test_w515_coverage_reopen.mjs",
  "build/tools/test_w518_p10_enhancement_gate.mjs",
  "build/tools/test_route_health_codex_accounts.mjs",
  "build/tools/p13_finalize.mjs",
  "build/tools/lib/p_delivery_adapters.mjs",
  "build/tools/lib/luna_image_watchthrough_qualification.mjs",
  "build/tools/lib/route_implementation_identity.mjs",
  "build/tools/test_route_implementation_identity.mjs",
  "build/tools/qualify_luna_image_watchthrough.mjs",
  "build/tools/test_w525_watchthrough_split.mjs",
  "build/tools/test_p03_visual_plan_capacity.mjs",
  "build/tools/test_p03_visual_plan_identity.mjs",
  "build/tools/test_p04_frontier_scale.mjs",
  "build/tools/test_p04_demand.mjs",
  "build/tools/test_p04_budget_carry.mjs",
  "build/tools/test_p04_handoff_edges.mjs",
  "build/tools/test_p05_demand.mjs",
  "build/tools/test_p05_batch_relevance.mjs",
  "build/tools/test_p05_claude_judge.mjs",
  "build/tools/test_p05_budget_carry.mjs",
  "build/tools/test_protected_context_assessment_contract.mjs",
  "build/tools/test_w532_p04_admission.mjs",
  "build/tools/lib/provider_frontier.mjs",
  "build/tools/lib/shared_provider_cache.mjs",
  "build/tools/test_w529_p04_speed.mjs",
  "build/tools/test_p11_render_route.mjs",
  "build/tools/test_render_oracle_static.mjs",
  "build/tools/test_p12_p13_pipeline.mjs",
  "build/tools/qualify_gemini_live.mjs",
  "build/tools/qualify_gemini_flash_temporal.mjs",
  "build/tools/lib/llm_client.mjs",
  // P07a makes the production editorial allocation over bounded, current inventory options.
  "build/tools/p07_base_allocation.mjs",
  "build/tools/test_p07_base_allocation.mjs",
  // P08 resolves only current gaps through protected-context-preserving widening and Opus receipts.
  "build/schemas/GapResolutionV1.schema.json",
  "build/schemas/TerminalGapLedgerV1.schema.json",
  "build/tools/p08_gap_resolution.mjs",
  "build/tools/test_p08_gap_resolution.mjs",
  // W512: P08 fallback ladder (order, generated-share cap) and the footage-availability feedback into the P03 planner.
  "build/config/fallback_ladder.json",
  "build/config/coverage_feedback.json",
  "build/schemas/FallbackLadderLedgerV1.schema.json",
  "build/schemas/CoverageFeedbackV1.schema.json",
  "build/tools/lib/fallback_ladder.mjs",
  "build/tools/lib/coverage_feedback.mjs",
  "build/tools/test_w512_fallback_ladder.mjs",
  // P07b resolves only against fixed base media; pin its overlay contract, tracking evidence,
  // deterministic policy and direct proofs together so their schema and checks cannot drift apart.
  "build/schemas/OverlayResolutionV1.schema.json",
  "build/schemas/NarrationAlignmentV1.schema.json",
  "build/schemas/TrackingResultV1.schema.json",
  "build/schemas/TrackingResultSetV1.schema.json",
  "build/schemas/PGapSetV1.schema.json",
  "build/schemas/PGapResolutionSetV1.schema.json",
  "build/schemas/PSelectionClosureV1.schema.json",
  "build/schemas/SelectedMediaCensusV3.schema.json",
  "build/schemas/PAudioOptionSetV1.schema.json",
  "build/schemas/PAudioSelectionV1.schema.json",
  "build/schemas/PChapterInputV1.schema.json",
  "build/tools/lib/overlay_policy.mjs",
  "build/tools/tracking_worker.mjs",
  "build/tools/p07_overlay_resolution.mjs",
  "build/tools/test_overlay_density_readability.mjs",
  "build/tools/test_tracking_result.mjs",
  "build/tools/test_p07_overlay.mjs",
  "build/tools/lib/llm_rate_tracker.mjs",
  "build/tools/lib/review_provider_pool.mjs",
  // Shared lower-boundary S15 dispatch validation is trust-bearing: it re-reads
  // the sealed summary/candidate/artifact tuple immediately before egress and
  // must remain pinned with the adapters that invoke it.
  "build/tools/lib/s15_provider_dispatch_boundary.mjs",
  "build/tools/test_review_provider_pool.mjs",
  "build/tools/llm_review_media.mjs",
  "build/tools/resolve_review_gaps.mjs",
  "build/tools/repair_terminal_review_state.mjs",
  "build/tools/llm_review_frames.mjs",
  "build/tools/llm_review_audio.mjs",
  "build/tools/llm_review_generated_media.mjs",
  "build/tools/llm_triage_candidates.mjs",
  "build/tools/llm_draft_storyboard.mjs",
  "build/tools/llm_draft_text.mjs",
  "build/tools/refresh_capabilities.mjs",
  "build/tools/lib/llm_limits.mjs",
  "build/tools/lib/freshness.mjs",
  "build/tools/refresh_provider_docs.mjs",
  // Catalog selection and authored channel context may evolve through the registered
  // strategy/adoption workflow while their validators and renderers remain pinned above.
  "build/config/domain_strategies.json",
  "build/config/hyperframes_catalog_adopted.json",
  "build/config/treatment_registry.json",
  "build/tools/render_catalog_adopted_fixture.mjs",
  "fonts/catalog-adopted-fonts.json",
  "fonts/catalog-adopted.css",
  "hyperframes.json",
  "research/channels/engineering-megaprojects/channel_standards.json",
  "research/channels/engineering-megaprojects/identity/visual_identity.md",
];

// Kept for any caller that wants "every gate-tracked file" (e.g. sync_suite parity checks).
export const GATE_FILES = [...GATE_FILES_HARDCODED, ...GATE_FILES_AUTO];

function applicableGateFiles(files, root = process.cwd()) {
  return isChannelProject(root) ? files.filter(relative => !relative.startsWith("plan/")) : files;
}

export function gateFilesForRoot(root = process.cwd()) {
  return applicableGateFiles(GATE_FILES, root);
}

function hardcodedGateFilesForRoot(root = process.cwd()) {
  return applicableGateFiles(GATE_FILES_HARDCODED, root);
}

function manifestGateFilesForRoot(files, root = process.cwd()) {
  return Object.keys(files || {}).filter(relative => !isChannelProject(root) || !relative.startsWith("plan/"));
}

// Read-only comparison tools are registered for audit and rule coverage, but do not participate
// in production gate hashes or stage-input fingerprints. Adding an offline reporter there would
// invalidate legacy episode fingerprints even though it cannot affect production work.
export const GATE_FILES_OBSERVATIONAL = Object.freeze([
  "build/tools/pool_shadow_compare.mjs",
  "build/tools/board/board_state.mjs",
  "build/tools/board/board_server.mjs",
  "build/tools/test_board.mjs",
]);

export function assertObservationalToolRegistered(relative) {
  if (!GATE_FILES_OBSERVATIONAL.includes(String(relative || ""))) {
    throw new Error(`observational tool is not registered: ${relative}`);
  }
  if (GATE_FILES.includes(relative)) {
    throw new Error(`observational tool must stay outside production fingerprints: ${relative}`);
  }
  return true;
}

const MANIFEST = () => path.join(process.cwd(), "build", "gate_manifest.json");
const MODE_FILE = () => path.join(process.cwd(), "build", "production_mode.json");

function canonicalGateBytes(bytes, relative) {
  if (/\.(?:sh|bash|ps1|cmd|bat|mjs|cjs|js|ts|tsx|jsx|py)$/i.test(String(relative || ""))) return bytes;
  try {
    // Git may check the same committed text file out with LF or CRLF in separate worktrees.
    // Gate identity follows Git's text-content semantics while preserving byte-exact hashing
    // for any binary or invalid-UTF-8 file that enters the list.
    const text = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    return Buffer.from(text.replaceAll("\r\n", "\n"), "utf8");
  } catch {
    return bytes;
  }
}

function hashFiles(list, root = process.cwd()) {
  const files = {};
  for (const rel of list) {
    const p = path.join(root, rel);
    files[rel] = fs.existsSync(p)
      ? crypto.createHash("sha256").update(canonicalGateBytes(fs.readFileSync(p), rel)).digest("hex")
      : null; // absent files pin as null — appearing later is drift, disappearing is drift
  }
  return files;
}

export function hashGateFiles(root = process.cwd()) {
  return hashFiles(gateFilesForRoot(root), root);
}

// Read-only counterpart to verifyGateIntegrity(). Recovery diagnostics report the real baseline
// state without minting an approval or changing gate identity.
export function inspectGateIntegrity(root = process.cwd()) {
  const manifestFile = path.join(root, "build", "gate_manifest.json");
  const modeFile = path.join(root, "build", "production_mode.json");
  const result = { ok: false, modeDeclared: fs.existsSync(modeFile), manifestPresent: fs.existsSync(manifestFile), manifest: null, driftedHardcoded: [], driftedAuto: [], reason: null };
  if (!result.modeDeclared) { result.reason = "production mode is not declared"; return result; }
  if (!result.manifestPresent) { result.reason = "gate manifest is missing"; return result; }
  try {
    result.manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
    verifyManifestGateEvidence(root, result.manifest);
  }
  catch (error) { result.reason = `gate manifest unreadable: ${error.message}`; return result; }
  const live = hashGateFiles(root), hardcoded = new Set(hardcodedGateFilesForRoot(root));
  for (const relative of new Set([...manifestGateFilesForRoot(result.manifest.files, root), ...Object.keys(live)])) {
    if ((result.manifest.files || {})[relative] === live[relative]) continue;
    (hardcoded.has(relative) ? result.driftedHardcoded : result.driftedAuto).push(relative);
  }
  result.ok = result.driftedHardcoded.length === 0 && result.driftedAuto.length === 0;
  result.reason = result.ok ? "gate baseline matches current control plane" : "gate baseline drift requires explicit release adoption or reapproval";
  return result;
}

// Write-to-temp-then-rename so a crash/kill mid-write cannot leave build/gate_manifest.json
// truncated (rename is atomic on both POSIX and NTFS; a partial temp file is simply orphaned).
function writeManifestAtomic(doc) {
  const dest = MANIFEST();
  const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + "\n");
  renameWithRetry(tmp, dest, {removeSourceOnFailure: true});
}

// The pipeline runs multiple gated tools concurrently (parallel render/producer workers). A plain
// read-then-write of build/gate_manifest.json here let two concurrent AUTO-tier repins both read
// the same manifest and the later rename silently drop the earlier auto-approval entry, permanently
// losing that attestation from the ledger (matches the exact race already fixed the same way in
// lib/llm_client.mjs's spend ledger). An mkdir-based exclusive lock serializes the read-merge-write.
function withManifestLock(fn) {
  const lockDir = `${MANIFEST()}.lock`;
  fs.mkdirSync(path.dirname(lockDir), { recursive: true });
  const deadline = Date.now() + 15000;
  const owner = {pid: process.pid, acquiredAt: new Date().toISOString(), lockId: crypto.randomUUID()};
  for (;;) {
    try {
      fs.mkdirSync(lockDir);
      try { fs.writeFileSync(path.join(lockDir, "owner.json"), `${JSON.stringify(owner)}\n`, {flag: "wx"}); }
      catch (error) { fs.rmSync(lockDir, {recursive: true, force: true}); throw error; }
      break;
    }
    catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (Date.now() > deadline) throw new Error("gate_manifest.json.lock held past 15s -- possible stuck lock, refusing to proceed");
    }
  }
  try { return fn(); }
  finally {
    try {
      const ownerFile = path.join(lockDir, "owner.json"), current = JSON.parse(fs.readFileSync(ownerFile, "utf8"));
      if (current.pid === owner.pid && current.lockId === owner.lockId) { fs.unlinkSync(ownerFile); fs.rmdirSync(lockDir); }
    } catch { /* preserve a lock whose ownership cannot be proven */ }
  }
}

function gitWorktreeRoot(){
  let cursor=path.resolve(process.cwd());
  for(;;){
    if(fs.existsSync(path.join(cursor,".git")))return cursor;
    const parent=path.dirname(cursor);
    if(parent===cursor)throw new Error(`cannot locate a Git worktree above ${process.cwd()}`);
    cursor=parent;
  }
}
function gitOutput(args){
  // Git's dubious-ownership guard can otherwise reject a legitimate user reapproval when
  // the terminal host and the worktree owner use different Windows identities. Trust only
  // the exact enclosing worktree discovered locally; do not use a wildcard safe.directory.
  const worktree=gitWorktreeRoot();
  const result=spawnSync("git",["-c",`safe.directory=${worktree}`,...args],{cwd:process.cwd(),encoding:"utf8",windowsHide:true,shell:false});
  if(result.status!==0){
    const detail=[result.error?.message,result.stderr,result.stdout].filter(Boolean).join("\n").trim();
    throw new Error(`git ${args.join(" ")} failed: ${detail}`);
  }
  return String(result.stdout||"").trim();
}
function assertCommittedFiles(files,label){
  const status=gitOutput(["status","--porcelain=v1","--untracked-files=all","--",...files]);
  if(status)throw new Error(`${label} requires committed, clean files; commit and review these changes first:\n${status}`);
  // One ls-files for the whole set: a git process per file cost ~456 spawns / 56 s per adoption (2026-10-11 profile).
  const tracked=new Set(gitOutput(["ls-files","-z","--full-name","--",...files]).split("\0").filter(Boolean));
  const prefix=gitOutput(["rev-parse","--show-prefix"]);
  const untracked=files.filter(relative=>!tracked.has(path.posix.normalize(`${prefix}${String(relative).replaceAll("\\","/")}`)));
  if(untracked.length)throw new Error(`git ls-files --error-unmatch failed: ${untracked.join(", ")} not tracked`);
  return gitOutput(["rev-parse","HEAD"]);
}
function requireInteractiveUser(action){
  const actor=String(process.env.PRODUCTION_AGENT||"").toLowerCase();
  if(actor!=="user"||process.stdin.isTTY!==true||process.stdout.isTTY!==true){
    throw new Error(`${action} is user-terminal-only and requires an interactive terminal with PRODUCTION_AGENT=user`);
  }
}

export function resolveGateAuthority({root=process.cwd(),actor=process.env.PRODUCTION_AGENT||"",reapprove=false,interactive=(process.stdin.isTTY===true&&process.stdout.isTTY===true),episode=null}={}){
  actor=String(actor||"").toLowerCase();
  if(actor==="user"){
    if(!interactive) throw new Error("user gate re-approval requires an interactive terminal with PRODUCTION_AGENT=user");
    return {kind:"user",actor};
  }
  if(reapprove && actor==="agent"){
    const delegation=requireActiveBuildDelegation(root,actor,{capability:GATE_REPIN_CAPABILITY,episode});
    if(!episode && delegation.scope?.episode) throw new Error("delegated gate re-approval requires an explicit episode scope");
    return {kind:"delegated",actor,delegation};
  }
  throw new Error("gate re-approval requires PRODUCTION_AGENT=user or an active user-delegated build authority with PRODUCTION_AGENT=agent");
}

export function pinGateManifest({ reason, reapprove = false, validationEvidence = null, episode = null } = {}) {
  requireStageContext("pinGateManifest");
  const authority=resolveGateAuthority({reapprove,episode});
  const protectedFiles=hardcodedGateFilesForRoot();
  const commit=assertCommittedFiles(protectedFiles,reapprove?"gate reapproval":"initial gate baseline");
  const prior=fs.existsSync(MANIFEST())?JSON.parse(fs.readFileSync(MANIFEST(),"utf8")):null;
  if(prior)verifyManifestGateEvidence(process.cwd(),prior);
  const live=hashGateFiles(),affected=Object.keys(live).filter(file=>(prior?.files||{})[file]!==live[file]);
  const hardcodedSet=new Set(protectedFiles);
  const affectedProtected=affected.filter(file=>hardcodedSet.has(file));
  const affectedAuto=affected.filter(file=>!hardcodedSet.has(file));
  const autoCommit=authority.kind==="delegated"&&affectedAuto.length?assertCommittedFiles(affectedAuto,"delegated AUTO-tier repin"):null;
  if(authority.kind==="delegated" && delegatedRepinRefused({reapprove,priorCommit:prior?.commit,commit,affectedProtected,affectedAuto}))
    throw new Error("delegated gate approval requires a new committed protected baseline with actual drift");
  if(authority.kind==="delegated") {
    validateDelegatedValidationEvidence(validationEvidence,commit,{engineTreeHash:computeEngineTreeHash(process.cwd(),"HEAD").hash,protectedFiles:Object.fromEntries(affectedProtected.map(file=>[file,live[file]]))});
  }
  const validationEvidenceHash=authority.kind==="delegated"?storeGateEvidence(process.cwd(),validationEvidence):null;
  const delegatedRecord=authority.kind==="delegated"?{
    actor:"agent",
    authority:"delegated-by-user",
    delegationId:authority.delegation.delegationId,
    episode:episode || authority.delegation.scope?.episode || null,
    commit,
    reason:String(reason||"").trim(),
    timestamp:new Date().toISOString(),
    affectedProtectedState:affectedProtected.map(file=>({file,before:prior?.files?.[file]??null,after:live[file]})),
    validationEvidenceHash,
    grantedCapabilities:[...(authority.delegation.capabilities || [])],
    recoveryCapabilities:(authority.delegation.capabilities || []).filter(capability => capability === PRODUCTION_RECOVERY_CAPABILITY),
  }:null;
  const doc = {
    pinnedAt: new Date().toISOString(),
    pinnedBy: authority.kind==="delegated"?"agent":"user",
    authority: authority.kind==="delegated"?"delegated-by-user":"user",
    ...(authority.kind==="delegated"?{delegationId:authority.delegation.delegationId}:{}),
    reapproval: !!reapprove,
    reason: reason || null,
    commit,
    files: live,
    // Re-pinning a protected baseline must not erase earlier AUTO-tier attestations;
    // terminal recovery may rely on the exact newer AUTO commit and its timestamp,
    // and the audit trail must remain append-only across delegated/user approvals.
    autoApprovals: [
      ...(Array.isArray(prior?.autoApprovals) ? prior.autoApprovals : []),
      ...(autoCommit ? [{at:new Date().toISOString(),tool:"gate_integrity(delegated-repin)",agent:"agent",commit:autoCommit,files:affectedAuto.map(file=>({file,before:prior?.files?.[file]??null,after:live[file]}))}] : []),
    ],
    delegatedApprovals: [...(prior?.delegatedApprovals||[]),...(delegatedRecord?[delegatedRecord]:[])],
    ...(delegatedRecord ? {
      grantedCapabilities: delegatedRecord.grantedCapabilities,
      recoveryCapabilities: delegatedRecord.recoveryCapabilities,
    } : {}),
  };
  writeManifestAtomic(doc);
  if(delegatedRecord){
    appendDelegatedApproval(process.cwd(),{...delegatedRecord,validationEvidence});
    logInvocation({
      tool:"gate_integrity(delegated-repin)",
      args:["--reapprove-gates",...(reason?["--reason",reason]:[])],
      exitCode:0,
      outputSummary:`delegated gate baseline re-pinned for ${affected.length} protected file(s)`,
      metadata:delegatedRecord,
    });
  }
  return doc;
}

// Call at the top of every gate entrypoint. All tracked drift stops the stage until an explicit
// release adoption or user/delegated reapproval updates the manifest.
export function verifyGateIntegrity(toolName = "gate") {
  requireStageContext(toolName);
  // Mode declaration is stop zero. No gated production tool may run against an unpinned baseline.
  if (!fs.existsSync(MODE_FILE())) {
    console.error(`GATE INTEGRITY FAIL (${toolName}): production mode must be declared before any gated production command. Run npm run mode first.`);
    process.exit(1);
  }
  if (!fs.existsSync(MANIFEST())) {
    console.error(
      `\n■ GATE INTEGRITY FAIL (${toolName}): production mode is declared but build/gate_manifest.json is missing.\n` +
      `  The gate-code baseline was never pinned (or was deleted — deletion is itself drift).\n` +
      `  REMEDIATION (USER, or active delegated build authority): npm run mode -- --reapprove-gates --episode EPxxx --validation-evidence <repo-local-json> --reason "<substantive>"\n`);
    process.exit(1);
  }
  let man;
  try { man = JSON.parse(fs.readFileSync(MANIFEST(), "utf8")); verifyManifestGateEvidence(process.cwd(), man); }
  catch { console.error(`\n■ GATE INTEGRITY FAIL (${toolName}): build/gate_manifest.json unreadable.`); process.exit(1); }
  const live = hashGateFiles();
  const hardcodedSet = new Set(hardcodedGateFilesForRoot());
  const driftedHardcoded = [], driftedAuto = [];
  for (const rel of new Set([...manifestGateFilesForRoot(man.files), ...Object.keys(live)])) {
    if ((man.files || {})[rel] === live[rel]) continue;
    (hardcodedSet.has(rel) ? driftedHardcoded : driftedAuto).push(rel);
  }
  if (driftedHardcoded.length || driftedAuto.length) {
    const drifted = [...driftedHardcoded, ...driftedAuto];
    console.error(
      `\n■ GATE INTEGRITY FAIL (${toolName}): tracked gate code has CHANGED since the adopted baseline (pinned ${man.pinnedAt} by ${man.pinnedBy}).\n` +
      drifted.map(f => `    ✘ ${f}`).join("\n") + `\n` +
      `  Gate changes require explicit release adoption or user/delegated reapproval.\n` +
      `  An agent must never impersonate the user or approve without that state.\n` +
      `  Review with: git diff -- ${drifted.join(" ")}\n`);
    process.exit(1);
  }
  return true;
}

export function verifyGateIntegrityForMode(toolName = "production_mode.mjs") {
  requireStageContext(toolName);
  if (!fs.existsSync(MANIFEST())) return false;
  let man;
  try { man = JSON.parse(fs.readFileSync(MANIFEST(), "utf8")); verifyManifestGateEvidence(process.cwd(), man); }
  catch { console.error(`GATE INTEGRITY FAIL (${toolName}): build/gate_manifest.json unreadable.`); process.exit(1); }
  const live=hashGateFiles(),hardcodedSet=new Set(hardcodedGateFilesForRoot()),driftedHardcoded=[],driftedAuto=[];
  for(const rel of new Set([...manifestGateFilesForRoot(man.files),...Object.keys(live)])){
    if((man.files||{})[rel]===live[rel])continue;
    (hardcodedSet.has(rel)?driftedHardcoded:driftedAuto).push(rel);
  }
  if(driftedHardcoded.length||driftedAuto.length){
    const drifted=[...driftedHardcoded,...driftedAuto];
    console.error(`GATE INTEGRITY FAIL (${toolName}): explicit release adoption or user/delegated reapproval is required before mode declaration:\n${drifted.map(file=>`  - ${file}`).join("\n")}`);
    process.exit(1);
  }
  return true;
}
