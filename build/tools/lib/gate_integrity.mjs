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
// adapters, and operational plumbing may self-repin only after their exact changes are committed.
// A producer may change how work is made; it may not change what counts as a pass.
//
// THE MECHANISM (unchanged for HARDCODED): `npm run mode` (production_mode.mjs) computes sha256
// of every gate-class file and pins them in build/gate_manifest.json. Every gate entrypoint calls
// verifyGateIntegrity() on startup. HARDCODED-tier drift = hard exit(1) naming the drifted
// file(s); normal remediation is either the USER (human) re-approving via:
//     npm run mode -- --reapprove-gates --reason "<substantive reason citing the gate change>"
// or the explicit user-delegated development-build state in build/runtime/build_delegation.json.
// The delegated path records agent/delegation provenance, requires the explicit
// protected-gate-repin capability plus a commit-bound validation attestation, and is revoked
// automatically at the defined build completion. It does not make the agent a user.
// AUTO-tier drift instead self-repins immediately and logs.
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

// HARDCODED: the mechanisms that make it possible to ever find out something went wrong. Edits
// require the existing approval flow. Direct user approval remains interactive; the only agent
// exception is the explicit, capability-scoped delegated build authority. No other exceptions —
// this list is itself in the
// list, so it cannot be quietly expanded or shrunk without the same human review.
export const GATE_FILES_HARDCODED = [
  "package.json",
  "package-lock.json",
  // S26-S30's shared verdict semantics bind the delivery object itself; it cannot be AUTO.
  "build/tools/lib/delivery_integrity.mjs",
  // Build-1 exact Grocery Verdict EP002 production acceptance is a truth-bearing gate. Its
  // prospective job evidence, evaluator and regressions may not be widened back into a retired
  // multi-real-channel requirement or weakened to convert qualification into production proof.
  "build/tools/lib/production_proof.mjs",
  "build/tools/production_promotion_gate.mjs",
  "build/tools/test_production_promotion_gate.mjs",
  // Whole-project Goal Mode completion is a trust-bearing gate. A model may propose stopping,
  // but only this deterministic all-row evaluator may emit the terminal completion marker.
  "build/tools/lib/build1_goal_completion.mjs",
  "build/tools/build1_goal_completion_gate.mjs",
  "build/tools/test_build1_goal_completion_gate.mjs",
  // Hosted exact-HEAD acceptance is completion authority only when the canonical workflow's
  // immutable GitHub artifact revalidates against live Actions metadata and Phase1 semantics.
  ".github/workflows/full-project-hardening.yml",
  "build/tools/lib/hosted_exact_head_acceptance.mjs",
  "build/tools/hosted_exact_head_acceptance.mjs",
  "build/tools/test_hosted_exact_head_acceptance.mjs",
  "build/audit/production_readiness_registry.json",
  // Phase-2 backend contracts are allowed to exist before UI/canary activation, but their truth
  // boundaries are protected: ProfilePack may not overwrite active channel state, performance
  // learning may not fabricate/cross channels, and operator commands may not bypass promotion or
  // canonical control-plane routes.
  "build/schemas/profile_pack.schema.json",
  "build/schemas/channel_performance_observation.schema.json",
  "build/tools/lib/profile_pack.mjs",
  "build/tools/lib/profile_pack_receipt.mjs",
  "build/tools/profile_pack.mjs",
  // A legacy real-production workspace may contain tracked channel identity plus untracked durable
  // evidence while its engine commit is obsolete. This migration boundary is HARDCODED because it
  // decides exactly which bytes may cross into a clean final-engine worktree; weakening it could
  // silently copy old engine source or overwrite channel-owned evidence while still claiming an
  // exact release SHA.
  "build/tools/prepare_runtime_preserving_release_workspace.mjs",
  "build/tools/test_runtime_preserving_release_workspace.mjs",
  "build/tools/lib/profile_pack_acceptance.mjs",
  "build/tools/profile_pack_acceptance.mjs",
  "build/tools/lib/archive_atlas_portability_acceptance.mjs",
  "build/tools/archive_atlas_portability_acceptance.mjs",
  "build/tools/lib/channel_performance_learning.mjs",
  "build/tools/channel_performance_learning.mjs",
  "build/tools/lib/channel_performance_acceptance.mjs",
  "build/tools/channel_performance_acceptance.mjs",
  // Stale reservation recovery is a protected control-plane mutation: its exact-head,
  // delegated-capability, lease-fence and immutable-quarantine contract must move with its
  // focused regressions rather than becoming an unpinned operator escape hatch.
  "build/tools/lib/stale_reservation_recovery.mjs",
  "build/tools/test_stale_reservation_recovery.mjs",
  "build/tools/test_stale_reservation_successor.mjs",
  "build/tools/lib/operator_control.mjs",
  "build/tools/operator_control.mjs",
  "build/tools/test_phase2_backend.mjs",
  "build/tools/test_phase2_acceptance.mjs",
  "build/tools/lib/operator_ui_adoption.mjs",
  "build/tools/lib/operator_ui.mjs",
  "build/tools/lib/operator_ui_acceptance.mjs",
  "build/tools/operator_ui.mjs",
  "build/tools/operator_ui_acceptance.mjs",
  "build/tools/test_operator_ui.mjs",
  "build/tools/test_operator_ui_acceptance.mjs",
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
  "build/tools/test_build_delegation.mjs",
  "build/tools/lib/secret_redaction.mjs",
  "build/tools/test_secret_redaction.mjs",
  // Realpath-aware containment is a security primitive used by protected evidence, recovery and
  // review-packet boundaries. It may not remain AUTO while HARDCODED callers trust its verdict.
  "build/tools/lib/files.mjs",
  // Phase 3.5 worker routing, cache identity, isolated review packets, and DAG reduction are
  // trust-bearing control-plane rules. Runtime catalogs and metrics remain outside this tier.
  "build/config/worker_orchestration.json",
  // Build-1 Sol authority verification is a protected dispatch boundary: its signature, target,
  // repository/input binding, route telemetry, and Luna-only worker contract must move together
  // with the compatibility entry point and focused regression.
  "build/tools/lib/build1_sol_authority.mjs",
  "build/tools/lib/build1_authority.mjs",
  "build/tools/test_build1_sol_authority.mjs",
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
  "build/tools/lib/work_orders.mjs",
  "build/tools/test_work_orders.mjs",
  "build/tools/phase35_worker_bridge.mjs",
  // The episode bridge constructs hash-bound model prompts and the boundary test proves that
  // returned artifacts cannot escape their declared paths. Both are production authority.
  "build/tools/episode_worker_bridge.mjs",
  "build/tools/test_episode_worker_boundary.mjs",
  // Startup maintenance decides which external-state refreshes may run automatically. The policy,
  // controller, and proof are trust-bearing; their runtime stamps/catalogs remain outside the gate.
  "build/config/maintenance_policy.json",
  "build/tools/lib/maintenance.mjs",
  "build/tools/test_maintenance.mjs",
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
  "build/tools/test_recovery_resume.mjs",
  // Exact S15 continuation is a protected recovery authority: its manifest identity,
  // deferred-resume lineage and activation markers must move only with a commit-bound proof.
  "build/tools/lib/s15_recovery_continuation.mjs",
  "build/tools/lib/s15_recovery_activation.mjs",
  "build/tools/test_s15_recovery_continuation.mjs",
  "build/tools/test_s15_recovery_activation.mjs",
  // Materialization-follow-up dispatch is executable S15 recovery authority: it decides which
  // marker-selected summary bytes may reach the reviewer and forbids global-summary fallback.
  // Protect the boundary and its real-consumer adversarial proof together.
  "build/tools/lib/s15_materialization_followup_dispatch.mjs",
  "build/tools/test_s15_exact_review_execution.mjs",
  // Exact/current S15 restoration decides which historical evidence may become executable or
  // provider-dispatch authority. These helpers are direct trust boundaries, not AUTO producers.
  "build/tools/lib/s15_parent_assignment_snapshot.mjs",
  "build/tools/lib/s15_current_batch_continuation.mjs",
  "build/tools/lib/s15_restored_residual_plan.mjs",
  "build/tools/lib/s15_restored_residual_continuation.mjs",
  "build/tools/lib/s15_restored_residual_execution_bridge.mjs",
  "build/tools/lib/s15_restored_residual_supervisor_handoff.mjs",
  "build/tools/lib/s15_restored_residual_stable_compile.mjs",
  "build/tools/test_s15_parent_assignment_snapshot.mjs",
  "build/tools/test_s15_current_batch_continuation.mjs",
  "build/tools/test_s15_restored_residual_plan.mjs",
  "build/tools/test_s15_restored_residual_continuation.mjs",
  "build/tools/test_s15_restored_residual_execution_bridge.mjs",
  "build/tools/test_s15_restored_residual_supervisor_handoff.mjs",
  "build/tools/test_s15_restored_residual_stable_compile.mjs",
  // The exact S15 source-deficiency successor is imported directly by the protected supervisor
  // and decides which canonical files and recovery generation may become executable authority.
  "build/tools/lib/s15_deficiency_successor.mjs",
  "build/tools/test_s15_deficiency_successor.mjs",
  "build/tools/test_s15_source_deficiency_eligibility.mjs",
  // Generic S16-S30 restart adoption mutates durable completion state. The cursor and its
  // preflight must be commit-bound so a restart cannot silently relax provenance checks.
  "build/tools/lib/workflow_resume_cursor.mjs",
  "build/tools/lib/workflow_resume_preflight.mjs",
  "build/tools/test_workflow_resume_cursor.mjs",
  "build/tools/test_workflow_resume_preflight.mjs",
  // Phase 3.4 persistent job plane: this is executable authority over intake, leasing,
  // episode reservation, and outer-agent dispatch. It must fail closed on any change.
  "build/tools/autopilot.mjs",
  "build/tools/lib/autopilot_supervisor.mjs",
  "build/tools/test_autopilot_supervisor.mjs",
  "build/tools/production_submit.mjs",
  "build/tools/lib/production_job_submission.mjs",
  "build/tools/test_fresh_production_job_bootstrap.mjs",
  // Host-start continuation is a separate trust boundary from lease recovery. These files decide
  // whether Windows may launch the canonical persistent supervisor after logon, what workspace and
  // runtime it may execute, and whether a same-name scheduled task is repo-owned or foreign.
  "build/tools/windows_autopilot_startup.mjs",
  "build/tools/windows_autopilot_startup.ps1",
  "build/tools/windows_autopilot_watch.ps1",
  "build/tools/test_windows_autopilot_startup.mjs",
  "build/tools/lib/host_start_continuity.mjs",
  "build/tools/host_start_continuity.mjs",
  "build/tools/test_host_start_continuity.mjs",
  // Hourly continuity is intentionally separate from AtLogOn proof. These files decide whether a
  // periodic scheduler run may launch the canonical watcher after a stall, so they are direct
  // execution authority and must remain HARDCODED-protected with their deterministic regression.
  "build/tools/lib/autopilot_watch_fence.mjs",
  "build/tools/test_supervisor_lease_fencing.mjs",
  "build/tools/windows_autopilot_deadman.mjs",
  "build/tools/windows_autopilot_deadman.ps1",
  "build/tools/windows_autopilot_deadman_watch.ps1",
  "build/tools/test_windows_autopilot_deadman.mjs",
  // Build-1 qualification is allowed to substitute deterministic synthetic S06 authors only inside
  // the reserved fixture campaign. The campaign identity/guard, synthetic-authority reducer and its
  // regression are therefore trust-bearing control-plane code, not ordinary fixture producers.
  "build/tools/build1_qualification_campaign.mjs",
  "build/tools/lib/build1_qualification_scenario_guard.mjs",
  "build/tools/lib/no_network_guard.cjs",
  // The Phase-1 orchestrator decides which exact commit is executed, installs the approved gate
  // baseline into isolated worktrees, injects the canonical restart/fault schedule, and proves
  // concurrency isolation. Those are execution-authority decisions, not fixture production, so the
  // orchestrator and its regression must move with the protected campaign contract.
  "build/tools/build1_qualification_orchestrator.mjs",
  "build/tools/lib/build1_qualification_fixture_reasoning.mjs",
  // Qualification S15 semantic-review replay/import is direct evidence authority. The carrier
  // verifies current source/S14 bytes and committed review-contract identity; the importer is the
  // only writer from explicit independent responses into scenario semantic-review packs. Both and
  // their regression must therefore be protected, not merely imported by another protected file.
  "build/tools/lib/build1_qualification_fixture_media_review.mjs",
  "build/tools/import_build1_qualification_review_responses.mjs",
  "build/tools/test_build1_qualification_review_evidence.mjs",
  "build/tools/test_build1_qualification_campaign.mjs",
  "build/tools/test_build1_qualification_orchestrator.mjs",
  "build/tools/test_build1_qualification_fixture_reasoning.mjs",
  // Defect 004 proves persistent-supervisor authority against the real map. Removing it would
  // turn a correctness regression into an untested control-plane change.
  "build/tools/test_phase35_defect004.mjs",
  // Defect 006 proves recovery chronology, episode binding, and stage evidence hashing.
  "build/tools/test_phase35_defect006.mjs",
  "build/tools/test_phase35_defect008.mjs",
  // Autonomous recovery is executable production authority. Its policy, controller and
  // regression proof must be reviewed together; runtime recovery state stays untracked.
  "build/config/autonomous_recovery.json",
  // Phase 3.5 closure auditor/controller/canary are trust-bearing control-plane code.
  "build/tools/phase35_closure_audit.mjs",
  "build/tools/test_phase35_closure.mjs",
  "build/tools/lib/phase35_repair_brief.mjs",
  "build/tools/phase35_closure.mjs",
  "scripts/phase35_closure.ps1",
  "build/tools/lib/assemblyai_language.mjs",
  "build/tools/lib/invocation_log.mjs",
  // The single authority on whether a beat requires a visible action. HARDCODED because a silent
  // edit here would relax an evidence requirement everywhere at once without touching the reviewer.
  "build/tools/lib/action_intent.mjs",
  "build/tools/lib/review.mjs",
  // Executable review breadth/frontier policy controls how many independent observations are
  // required before selection. It is correctness policy, not ordinary producer configuration.
  "build/config/media_review_policy.json",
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
  "build/tools/lib/stage_context.mjs",
  "build/tools/stage_runner.mjs",
  "build/tools/stage_status.mjs",
  "build/tools/run_episode.mjs",
  "build/tools/delivery_verify.mjs",
  "build/tools/run_summary_router.mjs",
  "build/tools/delivery_finalize.mjs",
  "build/tools/project_close.mjs",
  "build/tools/reset_episode.mjs",
  "build/tools/prepare_concat.mjs",
  "build/tools/verify_final_media.mjs",
  "build/tools/mix_final_audio.mjs",
  "build/final_concat.sh",
  "build/tools/media_census.mjs",
  "build/tools/storyboard_cycle.mjs",
  "build/tools/compile_storyboard.mjs",
  "build/tools/validate_media_plan.mjs",
  "build/tools/validate_music_plan.mjs",
  "build/tools/validate_sfx_plan.mjs",
  "build/tools/validate_script_package.mjs",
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
  "build/tools/author_grocery_media_plan.mjs",
  "build/tools/author_media_shortlist.mjs",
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
  "build/tools/lib/briefing_ack.mjs",
  "build/tools/test_briefing_ack.mjs",
  "build/tools/youtube_meta.mjs",
  "build/tools/sync_suite.mjs",
  "build/tools/test_provider_contracts.mjs",
  "build/tools/test_source_query_contract.mjs",
  "build/tools/test_architecture_regressions.mjs",
  "build/tools/test_zero_touch_delivery.mjs",
  // Phase 3.2: the authored music-plan validator must retain its standalone
  // regression proof; otherwise a future change could weaken the control-plane
  // contract while its production routes still appear intact.
  "build/tools/test_music_plan.mjs",
  "build/tools/test_audio_timeline.mjs",
  "build/tools/test_grocery_sourcing.mjs",
  "build/tools/test_execution_blueprint.mjs",
  // Pins the canonical-transcript contract (2026-08-07), including the repo-wide scan that stops
  // any tool rebuilding the dead TH_Converted.json literal. Unpinned, the scan could be quietly
  // weakened and the nine-site drift would simply recur.
  "build/tools/test_transcript_path.mjs",
  // Pins the "unpriced is not free" distinction (2026-08-07). The whole value of the fix is that
  // two calls costing $0.00 in the ledger mean different things; a future tidy-up that merges them
  // back would look like a simplification and would silently restore an unbounded spend path.
  "build/tools/test_llm_cost.mjs",
  // Per-project Gemini credential quarantine proof: only confirmed permanent credential failures
  // may be removed from the shared scheduler; timeouts and model-specific quota stay retryable.
  "build/tools/test_gemini_key_probe.mjs",
  // Pins that a --loop sweep terminates for a named reason, and that a finding must recur across
  // independent reviews of the same bytes before it blocks. The two halves are useless apart --
  // confirmation without the cache bypass is a gate that never opens -- so both are pinned together.
  "build/tools/test_sweep_bounds.mjs",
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
  "build/tools/lib/fixture_source_documents.mjs",
  "build/tools/validate_architecture.mjs",
  "build/tools/prepare_grocery_episode.mjs",
  // The channel-neutral intake CLI carries the explicit unbound-input quarantine switch. Keep it
  // protected with the wrapper so the supported archive route cannot be widened silently.
  "build/tools/prepare_episode.mjs",
  // Defect 003 intake ownership, its byte-safety proof, and startup no-repeat proof are
  // control-plane correctness code: changing any of them must fail closed.
  "build/tools/lib/episode_intake.mjs",
  "build/tools/test_episode_intake.mjs",
  "build/tools/test_startup_reconcile.mjs",
  "build/config/image_treatment_policy.json",
  "build/config/media_framing_policy.json",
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
  "build/tools/test_wassupdoc_autonomous.mjs",
  "build/tools/wassupdoc_autonomous.mjs",
  "build/config/documentary_sourcing_policy.json",
  "build/config/provider_docs_audit.json",
  "build/config/provider_contracts.json",
  "build/config/designed_scene_kinds.json",
  "build/config/credited_excerpt_policy.json",
  "build/config/youtube_transformative_policy.json",
  "build/config/grocery_evidence_sources.json",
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
  "build/config/documentary_profile.json",
  "build/config/music_scoring_policy.json",
  "build/config/narration_profile.json",
  "build/config/skill_routing.json",
];

// AUTO: everything else that is still gate-class (judges output, enforces sequencing, or is
// executable policy) but runs autonomously. Drift here self-repins and is always logged, never
// silently. If the user ever wants a specific file moved back to HARDCODED, that's a one-line
// edit here reviewed like any other HARDCODED change.
export const GATE_FILES_AUTO = [
  "build/tools/refresh_provider_limits.mjs",
  // Maintenance producer for per-key Gemini capability evidence. The client consumes only its
  // permanent credential-invalid classification; all other probe outcomes remain eligible.
  "build/tools/probe_gemini_keys.mjs",
  "build/tools/generate_image_codex.mjs",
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
  "build/tools/seed_build1_qualification_episode.mjs",
  "build/tools/research_evidence_build1_fixture.mjs",
  // Channel-scoped brand data, deliberately AUTO: re-skinning a new channel must not require a
  // gate reapproval, which is the whole point of keeping appearance out of build/config/. The
  // enforcement that matters -- the missing-file and unverified-licence refusals -- lives in
  // gen.mjs, which is HARDCODED.
  "production/BACKDROP_LIBRARY.json",
  "build/tools/fetch_entity_inventory.mjs",
  "build/tools/storyboard.mjs",
  "build/tools/storyboard_advisor.mjs",
  "build/tools/study_competitor.mjs",
  "build/tools/analyze_reference_videos.mjs",
  "build/tools/register_credited_excerpt.mjs",
  "build/tools/research_grocery_evidence.mjs",
  "build/tools/media_library_census.mjs",
  "build/tools/sync_library_miss_binding.mjs",
  "build/tools/register_generated_media.mjs",
  "build/tools/cutout.mjs",
  "build/tools/lib/provider_clients.mjs",
  "build/tools/lib/media_object_paths.mjs",
  "build/tools/lib/face_check.mjs",
  "build/tools/lib/detect_faces.py",
  "build/tools/snap_timestamps.mjs",
  "build/tools/render_chapter.mjs",
  "build/tools/slice_episode.mjs",
  "build/tools/lib/http.mjs",
  // OpenCode Go transport adapter: API protocol/auth plumbing is AUTO, while model selection,
  // cost classification, catalog normalization, and orchestration policy remain HARDCODED.
  "build/tools/lib/opencode_worker_executor.mjs",
  "build/tools/qualify_opencode_workers.mjs",
  "build/tools/lib/env.mjs",
  "build/tools/lib/batch_hash.mjs",
  "build/tools/ec2_render.mjs",
  "build/tools/lambda_render.mjs",
  "build/tools/transcribe_aai.mjs",
  "build/tools/chroma_key.mjs",
  "build/tools/episode_metrics.mjs",
  "build/tools/gemini_key_status.mjs",
  "build/tools/slice_source.mjs",
  "build/tools/wm_login.mjs",
  "build/gen.mjs",
  "build/tools/fetch_history_media.mjs",
  "build/tools/media_library.mjs",
  "build/tools/generate_image_ai33.mjs",
  "build/tools/generate_image_pollinations.mjs",
  "build/tools/generate_music_ai33.mjs",
  "build/tools/generate_sfx_ai33.mjs",
  "build/tools/prepare_gpt_image_prompt.mjs",
  "build/tools/register_generated_image.mjs",
  "build/tools/tts_ai33.mjs",
  "build/tools/credentials_status.mjs",
  "build/tools/lib/ai33_client.mjs",
  // Free-first multimodal routing and the repository-owned temporal contract are protected
  // because llm_client.mjs and review workers consume them as capability/policy inputs. Keeping
  // these files outside the gate would allow an unpinned route or reducer change to alter review
  // behavior without a commit-bound attestation.
  "build/config/free_first_routing.json",
  "build/tools/lib/free_first_router.mjs",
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
  "build/tools/test_free_first_routing.mjs",
  "build/tools/test_gemini_live_temporal.mjs",
  "build/tools/test_gemini_live_client.mjs",
  "build/tools/test_gemini_flash_temporal.mjs",
  "build/tools/test_temporal_frame_verdict.mjs",
  "build/tools/test_temporal_frame_packet.mjs",
  "build/tools/qualify_gemini_live.mjs",
  "build/tools/qualify_gemini_flash_temporal.mjs",
  "build/tools/lib/llm_client.mjs",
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
];

// Kept for any caller that wants "every gate-tracked file" (e.g. sync_suite parity checks).
export const GATE_FILES = [...GATE_FILES_HARDCODED, ...GATE_FILES_AUTO];

const MANIFEST = () => path.join(process.cwd(), "build", "gate_manifest.json");
const MODE_FILE = () => path.join(process.cwd(), "build", "production_mode.json");

function hashFiles(list, root = process.cwd()) {
  const files = {};
  for (const rel of list) {
    const p = path.join(root, rel);
    files[rel] = fs.existsSync(p)
      ? crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex")
      : null; // absent files pin as null — appearing later is drift, disappearing is drift
  }
  return files;
}

export function hashGateFiles(root = process.cwd()) {
  return hashFiles(GATE_FILES, root);
}

export function delegatedProtectedFileHashes(affected = [], live = {}) {
  const hardcoded = new Set(GATE_FILES_HARDCODED);
  return Object.fromEntries(affected.filter(file => hardcoded.has(file)).map(file => [file, live[file]]));
}

// Read-only counterpart to verifyGateIntegrity(). Recovery diagnostics must report the real
// baseline state without minting an approval, exiting a process, or AUTO-tier self-repinning.
export function inspectGateIntegrity(root = process.cwd()) {
  const manifestFile = path.join(root, "build", "gate_manifest.json");
  const modeFile = path.join(root, "build", "production_mode.json");
  const result = { ok: false, modeDeclared: fs.existsSync(modeFile), manifestPresent: fs.existsSync(manifestFile), manifest: null, driftedHardcoded: [], driftedAuto: [], reason: null };
  if (!result.modeDeclared) { result.reason = "production mode is not declared"; return result; }
  if (!result.manifestPresent) { result.reason = "gate manifest is missing"; return result; }
  try { result.manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8")); }
  catch (error) { result.reason = `gate manifest unreadable: ${error.message}`; return result; }
  const live = hashGateFiles(root), hardcoded = new Set(GATE_FILES_HARDCODED);
  for (const relative of new Set([...Object.keys(result.manifest.files || {}), ...Object.keys(live)])) {
    if ((result.manifest.files || {})[relative] === live[relative]) continue;
    (hardcoded.has(relative) ? result.driftedHardcoded : result.driftedAuto).push(relative);
  }
  result.ok = result.driftedHardcoded.length === 0 && result.driftedAuto.length === 0;
  result.reason = result.ok ? "gate baseline matches current control plane" : result.driftedHardcoded.length ? "HARDCODED gate baseline drift requires user reapproval" : "AUTO gate baseline drift requires normal integrity processing";
  return result;
}

// Write-to-temp-then-rename so a crash/kill mid-write cannot leave build/gate_manifest.json
// truncated (rename is atomic on both POSIX and NTFS; a partial temp file is simply orphaned).
function writeManifestAtomic(doc) {
  const dest = MANIFEST();
  const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + "\n");
  fs.renameSync(tmp, dest);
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
  for (;;) {
    try { fs.mkdirSync(lockDir); break; }
    catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (Date.now() > deadline) throw new Error("gate_manifest.json.lock held past 15s -- possible stuck lock, refusing to proceed");
    }
  }
  try { return fn(); }
  finally { try { fs.rmdirSync(lockDir); } catch { /* best-effort */ } }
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
function gitCommitIsAncestor(ancestor, descendant){
  const worktree=gitWorktreeRoot();
  const result=spawnSync("git",["-c",`safe.directory=${worktree}`,"merge-base","--is-ancestor",String(ancestor||""),String(descendant||"")],{cwd:process.cwd(),encoding:"utf8",windowsHide:true,shell:false});
  if(result.status===0)return true;
  if(result.status===1)return false;
  const detail=[result.error?.message,result.stderr,result.stdout].filter(Boolean).join("\n").trim();
  throw new Error(`git merge-base --is-ancestor failed: ${detail}`);
}
export function classifyDelegatedGateReapproval({priorCommit,commit,affectedGateState=[],priorIsAncestor=false}={}){
  const prior=String(priorCommit||"").toLowerCase(),next=String(commit||"").toLowerCase();
  if(!/^[a-f0-9]{40}$/.test(next)||prior===next) throw new Error("delegated gate approval requires a new committed exact HEAD");
  if(!Array.isArray(affectedGateState)) throw new Error("delegated gate approval requires an affected gate-state array");
  if(affectedGateState.length) return "protected-drift-repin";
  // Qualification semantic packs and other truth-bearing evidence are intentionally committed but
  // are not themselves gate code. They can therefore advance HEAD while every protected byte stays
  // identical. Exact-head hosted/goal acceptance still needs the manifest commit to advance. This
  // bounded rebind is not permission to invent drift: the old protected baseline must be a real
  // ancestor and the caller separately validates the complete HARDCODED hash set at the new HEAD.
  if(!/^[a-f0-9]{40}$/.test(prior)||priorIsAncestor!==true)
    throw new Error("delegated exact-head rebind requires the prior protected baseline commit to be an ancestor of current HEAD");
  return "exact-head-rebind";
}
function assertCommittedFiles(files,label){
  const status=gitOutput(["status","--porcelain=v1","--untracked-files=all","--",...files]);
  if(status)throw new Error(`${label} requires committed, clean files; commit and review these changes first:\n${status}`);
  for(const relative of files)gitOutput(["ls-files","--error-unmatch","--",relative]);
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
  const commit=assertCommittedFiles(GATE_FILES_HARDCODED,reapprove?"gate reapproval":"initial gate baseline");
  const prior=fs.existsSync(MANIFEST())?JSON.parse(fs.readFileSync(MANIFEST(),"utf8")):null;
  const live=hashGateFiles(),affected=Object.keys(live).filter(file=>(prior?.files||{})[file]!==live[file]);
  const delegatedApprovalKind=authority.kind==="delegated"
    ? classifyDelegatedGateReapproval({
        priorCommit:prior?.commit,
        commit,
        affectedGateState:affected,
        priorIsAncestor:affected.length===0&&/^[0-9a-f]{40}$/i.test(String(prior?.commit||""))
          ? gitCommitIsAncestor(prior.commit,commit)
          : false,
      })
    : null;
  const delegatedExactHeadRebind=delegatedApprovalKind==="exact-head-rebind";
  if(authority.kind==="delegated") {
    const protectedFiles = delegatedExactHeadRebind
      ? live
      : delegatedProtectedFileHashes(affected,live);
    validationEvidence=validateDelegatedValidationEvidence(validationEvidence,commit,{protectedFiles});
  }
  const delegatedRecord=authority.kind==="delegated"?{
    actor:"agent",
    authority:"delegated-by-user",
    delegationId:authority.delegation.delegationId,
    episode:episode || authority.delegation.scope?.episode || null,
    commit,
    approvalKind:delegatedApprovalKind,
    ...(delegatedExactHeadRebind?{reboundFromCommit:String(prior.commit).toLowerCase()}:{}),
    reason:String(reason||"").trim(),
    timestamp:new Date().toISOString(),
    affectedProtectedState:affected.map(file=>({file,before:prior?.files?.[file]??null,after:live[file]})),
    validationEvidence,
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
    autoApprovals: Array.isArray(prior?.autoApprovals) ? prior.autoApprovals : [],
    delegatedApprovals: [...(prior?.delegatedApprovals||[]),...(delegatedRecord?[delegatedRecord]:[])],
    ...(delegatedRecord ? {
      grantedCapabilities: delegatedRecord.grantedCapabilities,
      recoveryCapabilities: delegatedRecord.recoveryCapabilities,
    } : {}),
  };
  writeManifestAtomic(doc);
  if(delegatedRecord){
    appendDelegatedApproval(process.cwd(),delegatedRecord);
    logInvocation({
      tool:"gate_integrity(delegated-repin)",
      args:["--reapprove-gates",...(reason?["--reason",reason]:[])],
      exitCode:0,
      outputSummary:delegatedExactHeadRebind
        ? `delegated gate baseline rebound to exact HEAD with unchanged protected bytes from ${String(prior.commit).slice(0,12)}`
        : `delegated gate baseline re-pinned for ${affected.length} protected file(s)`,
      metadata:delegatedRecord,
    });
  }
  return doc;
}

function autoRepin(man, driftedAutoFiles, live, toolName) {
  // AUTO_CHANGE_ATTESTATION: AUTO is restricted to producers whose outputs are independently
  // judged by HARDCODED validators. Drift is accepted only from a real clean commit, never from
  // an uncommitted in-process edit.
  let commit;
  try { commit=assertCommittedFiles(driftedAutoFiles,"AUTO-tier repin"); }
  catch(error){console.error(`GATE INTEGRITY FAIL (${toolName}): ${error.message}`);process.exit(1);}
  withManifestLock(() => {
    // Re-read the manifest fresh under the lock rather than trusting the (possibly now-stale)
    // `man` snapshot the caller read before acquiring it -- a concurrent repin may have already
    // written its own auto-approval since then, and this merge must not clobber it.
    let fresh;
    try { fresh = JSON.parse(fs.readFileSync(MANIFEST(), "utf8")); }
    catch (error) { console.error(`GATE INTEGRITY FAIL (${toolName}): build/gate_manifest.json unreadable during auto-repin: ${error.message}`); process.exit(1); }
    const before = {};
    fresh.files = fresh.files || {};
    for (const rel of driftedAutoFiles) before[rel] = fresh.files[rel] ?? null;
    for (const rel of driftedAutoFiles) fresh.files[rel] = live[rel];
    fresh.autoApprovals = Array.isArray(fresh.autoApprovals) ? fresh.autoApprovals : [];
    fresh.autoApprovals.push({
      at: new Date().toISOString(),
      tool: toolName,
      agent: process.env.PRODUCTION_AGENT || "claude",
      commit,
      files: driftedAutoFiles.map(rel => ({ file: rel, before: before[rel], after: live[rel] })),
    });
    // Log before persisting: if the ledger write fails, the manifest must NOT already reflect the
    // auto-approval — otherwise a later run sees no drift and the unlogged repin becomes permanent.
    try {
      logInvocation({
        tool: "gate_integrity(auto-repin)",
        args: driftedAutoFiles,
        exitCode: 0,
        outputSummary: `AUTO-tier drift self-approved for ${toolName}: ${driftedAutoFiles.join(", ")}`,
      });
    } catch (error) {
      // The ledger write itself is HARDCODED-protected code; if it is broken, fail loud rather
      // than silently proceeding with an unlogged auto-approval.
      console.error(`GATE INTEGRITY: auto-repin ledger write failed, refusing to proceed silently: ${error.message}`);
      process.exit(1);
    }
    writeManifestAtomic(fresh);
  });
}

// Call at the top of every gate entrypoint. Exits the process on HARDCODED-tier drift; silently
// (but permanently-loggedly) self-heals AUTO-tier drift and continues.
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
  try { man = JSON.parse(fs.readFileSync(MANIFEST(), "utf8")); }
  catch { console.error(`\n■ GATE INTEGRITY FAIL (${toolName}): build/gate_manifest.json unreadable.`); process.exit(1); }
  const live = hashGateFiles();
  const hardcodedSet = new Set(GATE_FILES_HARDCODED);
  const driftedHardcoded = [], driftedAuto = [];
  for (const rel of new Set([...Object.keys(man.files || {}), ...Object.keys(live)])) {
    if ((man.files || {})[rel] === live[rel]) continue;
    (hardcodedSet.has(rel) ? driftedHardcoded : driftedAuto).push(rel);
  }
  if (driftedHardcoded.length) {
    console.error(
      `\n■ GATE INTEGRITY FAIL (${toolName}): HARDCODED gate code has CHANGED since the user-approved baseline (pinned ${man.pinnedAt} by ${man.pinnedBy}).\n` +
      driftedHardcoded.map(f => `    ✘ ${f}`).join("\n") + `\n` +
      (driftedAuto.length ? `  (also ${driftedAuto.length} AUTO-tier file(s) drifted; those will self-repin once the HARDCODED block above is cleared.)\n` : "") +
      `  This code may only change with normal USER re-approval or the explicit active build\n` +
      `  delegation. An agent must never impersonate the user or approve without that state.\n` +
      `  Remediation (USER, or delegated build authority):\n` +
      `      git diff -- ${driftedHardcoded.join(" ")}   # review the change\n` +
      `      npm run mode -- --reapprove-gates --reason "<substantive reason citing the defect>"\n` +
      `  every reapproval is ledger-logged with actor, authority, delegation (when applicable),\n` +
      `  protected hashes, and the motivating reason.\n`);
    process.exit(1);
  }
  if (driftedAuto.length) autoRepin(man, driftedAuto, live, toolName);
  return true;
}

export function verifyGateIntegrityForMode(toolName = "production_mode.mjs") {
  requireStageContext(toolName);
  if (!fs.existsSync(MANIFEST())) return false;
  let man;
  try { man = JSON.parse(fs.readFileSync(MANIFEST(), "utf8")); }
  catch { console.error(`GATE INTEGRITY FAIL (${toolName}): build/gate_manifest.json unreadable.`); process.exit(1); }
  const live=hashGateFiles(),hardcodedSet=new Set(GATE_FILES_HARDCODED),driftedHardcoded=[],driftedAuto=[];
  for(const rel of new Set([...Object.keys(man.files||{}),...Object.keys(live)])){
    if((man.files||{})[rel]===live[rel])continue;
    (hardcodedSet.has(rel)?driftedHardcoded:driftedAuto).push(rel);
  }
  if(driftedHardcoded.length){
    console.error(`GATE INTEGRITY FAIL (${toolName}): user reapproval is required before mode declaration:\n${driftedHardcoded.map(file=>`  - ${file}`).join("\n")}`);
    process.exit(1);
  }
  if(driftedAuto.length)autoRepin(man,driftedAuto,live,toolName);
  return true;
}
