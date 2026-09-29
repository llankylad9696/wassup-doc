# Production execution blueprint

This guide summarizes the executable stage graph. production/EXECUTION_MAP.json is the machine authority for phase membership, prerequisites, package routes, evidence paths, recovery validators, and supervisor ownership. This table names each stage's exact declared prerequisites and evidence outputs; stage-specific file inputs are resolved from the current channel profile, job manifest, and prior evidence. Provider task/model routes are in build/config/llm_routing.json, build/config/worker_orchestration.json, and build/config/provider_registry.json.

## Normal lifecycle

Normal production runs from a channel checkout through npm.cmd run autopilot -- --watch. The persistent supervisor claims the job, verifies episode identity and profile/config, dispatches only ready work, persists typed blockers, applies bounded recovery, and owns final assembly and delivery. Individual package scripts below are stage routes used by the supervisor or authorized diagnostics; do not turn them into a hand-operated episode sequence.

| Phase | Name | Stages | Phase boundary |
| --- | --- | --- | --- |
| P1 | Setup | S01-S04 | Resume, mode, preflight, and hash-bound episode intake. |
| P2 | Transcript | S05 | Transcription is bound to the current intake. |
| P3 | Script and evidence | S06 | Verified source evidence and the complete validated script package. |
| P4 | Media plan | S07-S09 | Briefing, provider preflight, and gap-free schema-v3 media plan. |
| P5 | Sourcing | S10-S14 | Owned-library review, candidate acquisition, shortlist, and review artifacts. |
| P6 | Review and selection | S15-S18 | Independent review, final assignment, conditional residual generation, and census. |
| P7 | Audio | S19-S20 | Validated music and SFX plans, selection, and review. |
| P8 | Storyboard | S21-S22 | Bounded storyboard review/lock and deterministic render-input bridge. |
| P9 | Build and render | S23-S26 | Composition, audit, guarded assembly, and run-result routing. |
| P10 | QA and delivery | S27-S30 | Independent QA, final artifact verification, delivery finalization, and non-destructive close. |

## S01-S30 stage contract

-Depends on- is the exact requires[] expression from the execution map. -Evidence- is the map-s current evidence[] path pattern, not a hand-edit instruction. Every route is run in stage context and must satisfy its output gate.

| Stage | Depends on / principal input | Route and gate | Declared evidence output | Recovery boundary |
| --- | --- | --- | --- | --- |
| S01 resume | Current channel runtime and durable job state | resume; recovery-resume resolver | PIPELINE_STATE.md; build/STAGE_STATUS.md | Resolve the cursor; do not infer from chat. |
| S02 production mode | S01; supervisor/job mode | mode; production-mode startup gate | build/production_mode.json; production/SUPERVISOR_POLICY.json | Only the authorized mode path can establish mode. |
| S03 preflight | S02; active channel and engine config | preflight; production-preflight pass stamp | build/production_mode.json; build/preflight_result.json; build/preflight_pass.json | A failed preflight stops before intake work proceeds. |
| S04 intake | S03; current inbox job and channel profile | prepare:episode; episode-intake binding | build/intake/EP###.json; build/intake/current_input_binding.json | Reconcile by job and input identity; do not edit the intake record. |
| S05 transcription | S04; approved narration audio and language | transcribe; remote AssemblyAI producer | videos/EP###/build/transcript/audio.json | Supervisor owns this remote, non-recovery-safe stage. |
| S06 script and evidence | S05; channel claim/source ledgers, standards, script and profile inputs | script:validate; bounded author/research work order, deterministic merge/bind/validation | scripts/EP###/script.md, narration.txt, beats.json, sources.json, pronunciations.json, authoring_manifest.json, standards_preflight.json; metadata/EP###/youtube.md; research/EP###/evidence_queries.json, candidate_ledger_delta.json, evidence_research.json | S06 research chain: queries are authored without search; live retrieval is a separate scoped step; deterministic merge verifies evidence before script binding and validation. No authored evidence may be invented by recovery. |
| S07 briefing | S06; current policy, profile, and resolved creative contract | briefing; session-briefing acknowledgement | build/briefing_ack.json | Rebuild only from current bound inputs. |
| S08 media-provider preflight | S07; enabled required-provider contracts | media:preflight:s08; response-shape and authentication probes | build/media_preflight_pass.json | Resolver checks the stamp's episode, provider registry/contracts/docs, live coverage, and TTL before downstream consumers. A stale stamp triggers one bounded S08 refresh before the failed consumer resumes; a real provider FAIL remains provider-retryable and deferred. |
| S09 media plan | S08; transcript timing, script beats, channel profile, source policy | media:plan; configured creative-intent author followed by deterministic bind/validation | build/media_plan.json | Revise the plan through its producer; keep exact coverage and plan lineage. |
| S10 owned library | S09; frozen plan and configured durable library roots | media:library; deterministic inventory | assets/history/_review/library_inventory.json | Reuse current byte/hash identity; never treat episode downloads as owned library. |
| S11 owned-library review | S10; current inventory and frozen plan | media:library-review; independent review verifier | assets/history/_review/library_review_attestation.json | A local miss requires current review evidence for compatible files. |
| S12 candidates | S11 and fresh S08 preflight; plan search passes | history:candidates; configured provider batch | assets/history/_review/candidates.json | Reuse completed identical work and resumable acquisition checkpoints; incomplete batches are not usable candidates. A stale preflight race re-runs S08 once per fingerprint, then opens a fresh S12 workflow generation. |
| S13 media shortlist | S12; current candidates and allocations | media:shortlist; deterministic ranking/shortlist producer | assets/history/_review/shortlist.json | Recompute only the affected identity/frontier. |
| S14 review artifacts | S13; exact final candidate set | history:strips; provider preflight refresh and media materialization | assets/history/_review/strips | Materialize only changed or missing review artifacts. |
| S15 media review | S14; current visual/audio previews and evidence intent | history:review; independent review draft, deterministic gap resolution, verification | assets/history/_review/selections.json; assets/history/_review/review_attestation.json | Global, typed, bounded frontier; exact review or reassignment only. No broad search widening after a consumed frontier. Pre-dispatch capacity, budget, route, or credential refusals are infrastructure/deferred review work, never review failures or widening gaps. |
| S16 apply selections | S15; globally valid final attested assignment | history:apply; deterministic application gate | assets/history/history_manifest.json | Provisional selections cannot be applied; stale/self-stage attestations fail closed. |
| S17 generated residuals | S16 and terminal-attested generation-eligible misses only | media:generated-review; configured GPT Image 2 route, registration, separate review | assets/generated/generated_image_manifest.json; assets/generated/_review/generated_review_attestation.json | Conditional only. Evidence-bearing or action-required misses remain source work unless policy explicitly classifies them as generation-eligible. |
| S18 media census | S16 and S17 when needed; current selected media and manifests | media:census; deterministic hash/coverage validator | build/storyboard/media_census.json | Storyboarding stays locked until current primary coverage is complete and gap-free. |
| S19 music | S18 plus validated music plan, assets, and review prerequisites | music:apply; configured plan author/provider and review routes | build/music_plan.json; assets/audio/music/_review/review_attestation.json; assets/audio/music/music_manifest.json | Owned, silence, or zero-generation paths remain valid where policy allows. |
| S20 SFX | S18; script/media timing and sound policy | sfx:review; configured plan author/provider and independent review routes | build/sfx_generation_plan.json; assets/audio/sfx/generated_sfx_manifest.json; assets/audio/sfx/generated_sfx_review_attestation.json | Preserve exact provenance/timing; event sound cannot invent an event. |
| S21 storyboard cycles | S18, S19, S20; census and approved audio plans | storyboard:cycle; configured creative author and independent reviewer | build/storyboard; build/storyboard_cycle_lock.json | Bounded reviewed revisions; lock on the first clean independent pass. |
| S22 lock, compile, geometry, and bridge | S21; locked storyboard and selected media | storyboard:bridge; deterministic aggregate validator/compiler | build/storyboard/final.json; build/storyboard_lock.json; build/storyboard_compiled.json; build/media_geometry.json; build/render_input.json; build/data.mjs; build/snap_report.json | Repair the owning storyboard/bridge producer; never hand-edit build/data.mjs. |
| S23 composition generation | S22; verified render input and composition assets | gen; deterministic composition producer | build/render_plan.json; videos/EP###/chapters | Renderer executes resolved decisions; it does not invent creative or evidence meaning. |
| S24 slice and audit | S23; render plan and generated chapters | audit; slice plus structural, sequence, text, layout, content, and media checks | videos/EP###/chapters; build/audit_pass.json | Return findings to the owning producer and rerun only affected work. |
| S25 guarded assembly | S24; current audited chapters | run:episode; guarded outer-supervisor assembly capability | build/RUN_SUMMARY.md; build/run_summary_identity.json | Supervisor-owned; do not invoke as ordinary manual episode workflow. |
| S26 run-summary routing | S25; current hash-bound run summary | run-summary:route; deterministic class routing | build/RUN_SUMMARY.md; build/run_summary_identity.json; build/run_summary_route.json | Routes by current classification; unchanged failed output is not automatically retried. |
| S27 semantic and visual QA | S26 and rendered chapters; storyboard intent and standards | run audit:semantic per-beat frame QA, guarded concat, refresh S26, then independently review sampled segments from the assembled final and verify creative acceptance | build/semantic_qa_pass.json; build/creative_qa_pass.json; build/semantic_qa/EP###/review_sheet.json; build/final_watchthrough_pass.json; videos/EP###/standards_audit.json | Final watch-through judgments use post-concat pixels, narration and locked visual intent; failed or missing evidence blocks S28. |
| S28 delivery verification | Fresh final pass from S26 plus current S27 and final media/package | run audit:final-media on the 1080p final, verify cadence/sync/black/freeze/clipping and asset closure, create the 1440p upload master, then run delivery:verify to bind delivery identities | build/final_media_pass.json; videos/EP###/EP###_UPLOAD_1440P.mp4; build/delivery_verification.json; QA/audio/meta pass records | Binds final-file QA, independent final watch-through, upload profile and current delivery evidence. |
| S29 delivery finalization | S28; current successful verification | delivery:finalize; deterministic completion writer | build/delivery_complete.json | Completion is written only from current verification. |
| S30 project close | S29; completed delivery evidence | project:close; deterministic hash-bound media retention gate | build/project_close.json; build/runtime/episode-media-retention/EP###.json | Purges candidates, previews, strips, selected/generated assets, stems, slices, intermediate renders, the transient upload master and sampled final-review frames; retains the delivered final video and small JSON evidence. |

S21 promotes the latest clean independently reviewed revision to `build/storyboard/final.json` and writes `build/storyboard_cycle_lock.json`; canonical storyboard lock, compile, geometry, render-input, serialization, and timestamp verification remain S22-only.

## Provider ownership

Task/model choices live in build/config/llm_routing.json; worker task execution is resolved by build/tools/autopilot.mjs and build/config/worker_orchestration.json. Media adapters and required-provider status come from build/config/provider_registry.json and build/config/provider_contracts.json. The current routes and their limits are summarized in API_PROVIDER_CONTRACTS.md. Model availability is runtime evidence, not implied by the configured name.

## Recovery, reuse, and gates

### Autonomous segment-level coverage recovery

- The supervisor uses the job manifest, lease, stage journal, episode cursor, workflow checkpoints, and current evidence hashes. Read build/config/autonomous_recovery.json and build/config/failure_policy.json for recovery conditions and typed classes.
- A transient transport/cooldown remains distinct from semantic, resource, assignment, action-window, rights, or evidence failure. Persist its exact eligibility condition; continue independent ready work; never reinterpret transport as a miss.
- S12 reuses identical completed candidate work and resumable checkpoints. S13 and S14 stay proportional to the changed pool and artifacts. A protected engine upgrade alone does not justify replaying earlier production stages.
- S15 requires global assignment analysis before acquiring more review. Current reviewed alternatives permit solver-only reassignment; materialized unreviewed alternatives get minimum exact review; acquisition widens only after a proven resource deficit and an explicit authorized frontier.
- A pre-dispatch capacity, budget, route, or credential refusal proves that no provider review occurred. Classify it as infrastructure, persist the exact current-batch review retry, and retry those beats when the route is healthy; never write it as `review_failed` or authorize S12 widening.
- S17 cannot substitute generated media for a factual, named, rights-bearing, or action-required source gap. S18 is the deterministic complete-coverage boundary before storyboard work.
- P7 parallel work with P5/P6 is recorded as not implemented in production/EXECUTION_MAP.json. Do not describe or dispatch that concurrency until the map and executable supervisor implement it.
- Release readiness, release identity, and production proof are different states. See build/audit/production_readiness_registry.json and AGENTS.md for the current operator route.

### Explicit S12-S15 sourcing invalidation

- When an S12 candidate batch fails integrity and no valid preimage is available, stop the watcher cleanly in its owning terminal, then run `npm.cmd run history:invalidate -- --episode EP### --reason \"<verbatim reason>\"` from the channel root.
- The versioned operation moves the current S12 candidates, identity, progress, and resumable candidate checkpoints; S13 shortlist; S14 strips; and S15 selections and attestation into `build/runtime/history_sourcing_invalidations/<EP>/<id>/archive/`. Its hash-bound `receipt.json` records the exact reason and every archived or absent artifact. After receipt verification, the command uses the supervisor's canonical job-state writer to requeue only the matching nonterminal job when its current failure stage is S12-S15. It records the typed transition and receipt path/hash; an out-of-range or mismatched job is left untouched. The cursor and historical stage journal remain unchanged.
- For a completed invalidation, apply its verified receipt with `npm.cmd run history:invalidate -- --requeue-from-receipt <receipt-path>`. The `latest` selector may be used with an explicit episode, for example `--requeue-from-receipt latest --episode EP###`.
- The missing outputs make the old S12-S15 evidence bindings stale through the normal recovery resolver. Restart `npm.cmd run autopilot -- --watch`; the now-claimable job reaches S12 first, then recomputes S13 and proceeds through S14-S15 under the declared workflows.
- The receipt does not grant provider spend or transmission authority. Existing class-b budgets and provider transmission checks still apply; without them the supervisor records the typed blocker and waits.
