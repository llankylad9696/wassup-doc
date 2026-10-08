# Stale-infrastructure audit (read-only, 2026-10-08)

Authority: plan/ONE_SHOT_BUILD/DECISIONS.md (DEC) + MANDATE.md. Base HEAD a13ed0d (branch codex/astra).
Scope: Part A designs, Part B merged code 3d8b328..HEAD, Part C repo stale inventory, then deletion package + reading order.
Line refs are file:line on HEAD. "Correction" = what the current decision requires.

## Part A - design audit (docs and schematics vs DECISIONS.md)

### A1. Thumbnails (DEC row "Thumbnails": 3 auto-generated Codex GPT-image variants; NanoBanana hand-off superseded)

| Where | Stale statement | Correction |
|---|---|---|
| STATUS.md:15-16 | Phase 6 "NanoBanana thumbnail prompts (.md) -> user generates thumbnails" | Phase 6: "P12 generates three outlier-pattern thumbnails via generate_image_codex.mjs (W426 C4); live check = one zero-cost Codex image call". |
| STATUS.md:17-18 | Phase 7 batched user request includes "thumbnails" | Drop "thumbnails" from the request list. |
| REPORT.md:25 | collector "refuses genuinely absent research, standards or user-generated thumbnail files" | "...research, standards or generated-thumbnail evidence (P12GeneratedThumbnailsV1)". |
| REPORT.md:104 s17(d) | already marked CORRECTED - OK; but REPORT.md:62 P12 row "thumbnail variants genuine" is ambiguous | Add "generated via Codex image route, each citing a measured outlier pattern". |
| W422.astra.md:26 | `thumbnailManifest=user files after three-prompt handoff` | Superseded by W426 A7; mark W422 schematic SUPERSEDED (header line) so no agent re-reads it as live. |
| W422.astra.md:27 | "write three distinct NanoBanana prompt variants ... await user-generated distinct image files" | Same - superseded by W426 A7/C4. |
| W422.astra.md:34 | test "NanoBanana prompts cannot satisfy three thumbnail files" | Replaced by W426 E "prompt-only or user-supplied placeholder cannot satisfy thumbnails". |
| W422.astra.md:35 | Stop "if ... user thumbnail files ... absent" | Stop condition = generator DEFER (AUTH_UNAVAILABLE). |
| plan/orders/W422/W422.draft.patch | contains `writeThumbnailPromptHandoff`, `userThumbnailFiles`, `nanobanana_prompts.md` code | W426 deletes these after applying the patch (W426:120-132). Risk: any agent re-applying the patch alone reintroduces hand-off. Mark the patch historical once W426 merges (DELETE candidate, Part C). |
| W426.astra.md:128,204,237,316 | hard-codes `generation.model === "gpt-image-2"` | DEC "gpt-image models via Codex (latest available)": validate model against `build/config/codex_image_routing.json` current model list, not a literal; otherwise a newer model fails QA_BLOCK. |
| W426.astra.md:231 | packet constraint "no rendered text, letters, logos or watermarks" | Text-free background is fine (text composited later), but drop "logos or watermarks" (user global rule: no negative branding constraints on image prompts; branded props wanted). Suggested: "no rendered text or letters; text is composited later". |
| W426.astra.md:243-246 | thumbnail review is deterministic only; model-observed thumbnail review deferred | Acceptable as interim; record as open gap (actual-media scopes closed enum P12_CHAPTERS/P12_FINAL). |

### A2. S-era / superseded infrastructure relied on by current designs

| Where | Statement | Issue | Correction |
|---|---|---|---|
| W426.astra.md:57-61 (A1) | P12 reads channel-owned `build/intelligence/channel_profile.json` instead of the P00-frozen profile | Mixes S-era profile with P00 frozen ChannelProfileV2 (DEC Pipeline: P00 freezes profile). Unfrozen file can drift mid-run. | Bind it at P00 (add path to RunConfigV1.inputHashes / input-set) and have P12 verify the P00 hash, or add `nicheId` to ChannelProfileV2. Minimum: P12 rechecks sha against the P00 input-set row (as C2 does for scripts). |
| W426.astra.md:205-210 (C3) | writes global `videos/EP/YOUTUBE.md`, `build/youtube_meta_pass.json` using youtube_meta.mjs layout | S-era fixed global paths (REPORT.md:37 "Supersede fixed S paths with P run-scoped equivalents"). Forced by delivery_integrity.mjs DELIVERY_FILES. | Accept for EP001 only because verifier pins them; add to the delivery_integrity follow-up (Part B4) to move to run-scoped paths. |
| W426.astra.md:257 (D2) | P00 readiness lives in `adaptS07S08Readiness` | Live P00 logic in an S-named adapter; agents read it as S-stage. | Rename to `computeP00Readiness` (keep old export as alias only if referenced). Low priority. |
| W426.astra.md:358-364 | "Known verifier limits": delivery_integrity requires route.provider "agent-space", reads S-era `videos/EP/chapters/manifest.json`, allows one generated background | Live verifier encodes superseded Agent.Space + S paths; P-runtime package can never verify. | Needs its own order (W428 proposed, Part B4). Not in W426/W427 Files. |
| W427.astra.md:88 | auth codes list includes `agent-space-auth-required` | Residual Agent.Space code (harmless as a match string). | Keep only if editorial router can still emit it; otherwise drop with the Agent.Space removal (Part B2). |
| W424.astra.md:36 | Repairs `shadow_stage_run` fixture "S13 synthetic stage preconditions" and keeps S shadow tools "while referenced by affected_tests/failure_policy" | Spends a lane repairing S-stage shadow tooling (DEC Pipeline: S01-S30 superseded). | Preferred: delete shadow_run/shadow_stage_run + tests and their affected_tests/failure_policy/gate_manifest refs in the deletion package (Part C). If W424 is already mid-flight, let it finish, then delete. |
| W424.astra.md:35 | ship_release falls back to "newest ancestor legacy release commit as common base" | DEC Lineage: no inferring history from legacy cache/tags; generation-zero root via W425. | Fallback must refuse (typed LINEAGE_ROOT_MISSING) and point to W425 migration root, not use a legacy commit. |
| W424.astra.md:30,38 | keeps `build/tools/legacy/test_engine_release_train.mjs` "as a forwarding historical reader" | Keeps a legacy/ test live. | Delete it once the nonlegacy test exists (Part C deletion package). |
| W419.astra.md:21, W420.astra.md:23 | "S06 anchors", "S12-S18 lessons" | Lessons/adapters only - allowed by DEC ("explicit adapters"). | OK, no change. |
| W421.astra.md:27 | P09 "discovers only owned/licensed/qualified zero-cost options" | Omits DEC Audio route: Suno via AI33 fresh instrumental beds (when zero cost proven live). | Add "plus the Suno/AI33 bed route once its zero-incremental-cost entitlement is qualified (REPORT s17(c))". |
| REPORT.md:33 | "Defer supervisor extraction and S cleanup until after EP001" | Conflicts with the user's current concern (old/new must not be mixed; agents must not read old infra). | Replace with: "S docs/tools/tests not referenced by live P code are deleted now (STALE_AUDIT deletion package); S adapters used by P stages stay, renamed where they hold live logic." |
| REPORT.md:67,71 | "Each package's exact Files ... in OS-P1.astra.md through OS-P6.astra.md" | OS-P1..P8 are superseded by W418-W425 (PACKAGES.md:3 says so). | Point to W418-W427; mark OS-P*.astra.md historical (DELETE, Part C). |
| PACKAGES.md:13-14, STATUS.md:9-12 | package table ends at W425; STATUS still "W426 design (Opus)", "W427 if split" | W426/W427 schematics now exist (56d9c0b) | Add W426 (P12 runtime/thumbnails/P00 readiness) and W427 (routes/P08 review/offline harness) rows with Files; update STATUS phase 3/4. |
| PACKAGES.md:16 | dispatch "through plan/tools/lane.sh" | Consistent with DEC Luna transport (Codex A/B). | OK. |

### A3. Models, routes, spend
- No schematic routes Astra/Sol outside P07-P09: W421:26 and W427:28,34-40 keep Astra/Sol inside the four-task `editorialModelOptions` group (llm_routing.json:785-800). OK.
- No paid route in any schematic; W423 enforces `incrementalChargeUsd===0`. OK.
- --gpu: W422:22,24 and W426 keep it; W427 harness is a declared CPU stub with `real:false` (W427:131-137) - acceptable as synthetic, never READY evidence. OK.
- Media review (DEC Media review row): none of W418-W427 change the observer model, but the live config they bind is wrong - see B3.
- Credits (DEC Credits row): W426 A5 writes `credit.position "bottom-left"` into clip-use records/docs only; no schematic (W418-W427) renders the on-screen `CREDIT:` label in P10/P11. Gap - see B5.

## Part B - merged code audit (`git diff 3d8b328..HEAD`: W418, W419, W420, W421, W423 merged; W422 NOT merged - only plan/orders/W422/W422.draft.patch, handed to W426)

Diff: 193 files, +16839/-202; 56 source files under build/ + 4 under plan/tools. Every added line searched for
agent-space, NanoBanana, Astra/Sol, S-stage imports, paid/USD, caches/media library, --gpu.

### B1. Superseded behaviour reintroduced by W418-W423: none found
- No new import of engine/stages, legacy/, state.mjs, run_episode, storyboard.mjs or media_library from any P producer/lib (imports in build/tools/p0*/p1*/lib/p_*.mjs; only dynamic `agent_space_client.mjs` imports, see B2).
- No NanoBanana / user thumbnail hand-off in merged code (only in the unmerged W422 draft patch; W426 A7 removes it).
- Astra/Sol appear only in llm_routing.json `editorialModelOptions` (p07-base-allocation, p07-overlay-resolution, p08-gap-resolution, p09-audio-selection; llm_routing.json:785-800). OK.
- Spend: PAudioPolicyV1 `maxIncrementalCostUsd const 0`; PLunaRouteEvidenceV1 `incrementalChargeUsd const 0`; p09_audio_plan.mjs rejects NONZERO_AUDIO_COST; p01_luna_canary refuses nonzero billing. OK.
- --gpu: p11_render_chapters.mjs:76 passes `--gpu`; render_chapter.mjs:48 refuses P-mode without it and :249 always passes it; hyperframes_render_wrapper.mjs:128,192 gpu true. OK.
- S adapters added (p_retained_adapters.mjs `add("S05",...)`, retained S06 anchors) are explicit retained-input adapters - allowed by DEC Pipeline.
- Local media: no new persistent cache (p07_overlay_resolution `cacheKey` is an identity check). OK.

### B2. Retained (not reintroduced) Agent.Space production branches - superseded by DEC "Luna transport"
W423 edited these files and kept the branches; they are dead only because `agentSpaceEnabled:false`.

| file:line | What | Correction |
|---|---|---|
| build/tools/lib/p_luna_routes.mjs:19 | policy validator requires `typeof agentSpaceEnabled==="boolean"` | require the key absent (or const false) |
| build/tools/lib/p_luna_routes.mjs:40-41 | Luna receipts accept provider "agent-space" | accept only "codex-subscription" |
| build/tools/lib/p_luna_routes.mjs:108-115 | full Agent.Space completion path (callAgentSpaceText, spend ledger, quota pause) | delete branch |
| build/tools/lib/p_editorial_options.mjs:63,77,79 | editorial router appends an agent-space target when admitted | delete `agentAdmission` and the agent-space target |
| build/config/llm_routing.json:23-31 (`agentSpace` catalogue), :339-342 (`agent-space-overflow` boundedWorkerRoute), :364, :801 (`agentSpaceEnabled`) | config | delete; schemas PipelinePolicyV1, PLunaRouteEvidenceV1, PIndependentReviewV1/SetV1, PAudioSelectionV1, OverlayResolutionV1, BeatAllocationV1, GapResolutionV1, TerminalGapLedgerV1, PipelineArtifactSetV1 drop "agent-space" enum members |
| tests test_p_luna_routes, test_p_editorial_options, test_p_editorial_provenance, test_production_routing, test_production_model_routes, test_agent_space_route, test_architecture_regressions | assert agent-space paths | update with the removal |

W427 owns llm_routing.json, p_luna_routes.mjs, PipelinePolicyV1, PLunaRouteEvidenceV1, test_p_luna_routes, test_production_*,
test_architecture_regressions; this removal is therefore sequenced AFTER W427 (proposed W430) or folded into W427. Not in the deletion package.

### B3. Media-review routing contradicts DEC "Media review" (pre-existing config bound by merged code)
| file:line | What | Correction |
|---|---|---|
| build/config/llm_routing.json:150-156 | gemini-3-flash-preview configured rpd 19 (a 20-RPD Flash) | - |
| llm_routing.json:480-489 `gemini-actual-media-observer`; :805-819 `pActualMediaReview` | P12 chapter/final actual-media observer = gemini-3-flash-preview, `allowModelFallback:false` | DEC: Flash Lite (or qualified Live) for video, Gemma for strips/images, key rotation. Switch model, rerun qualify_gemini_actual_media.mjs. |
| llm_routing.json:690-711 `gemini-p-audio-observer`, `gemini-p-audio-reviewer` | P09 per-audition WAV observer/reviewer on the 20-RPD Flash (one call per selected cue = bulk) | Flash Lite route + rerun qualify_gemini_p_audio.mjs. |

llm_routing.json is W427-owned: add to W427 or the W430 route order; never the deletion lane.

### B4. delivery_integrity.mjs encodes superseded infrastructure (W426 report finding 1; file is Forbidden in W426 and W427)
| build/tools/lib/delivery_integrity.mjs:line | Stale | Correct target |
|---|---|---|
| 256-260 (validateP12DeliveryPackage) | requires `route.provider==="agent-space"` and `reviewerIdentity.provider==="agent-space"` (model gpt-6-luna) for both P12 actual-media reviews | bind to llm_routing.json `pActualMediaReview` (provider gemini, qualified model, qualificationPath) like p_actual_media_review.mjs. The W422 draft P12 service requires "codex-subscription" (draft p_delivery_adapters.mjs ~516/570). Verifier, service and config must agree on the DEC route; a Luna text-only review keeps `observedMediaHashes:[]`. |
| 283 | standards packaging reads S-era `videos/${episode}/chapters/manifest.json` | read P11 `chapter-render-manifest` through the P receipt (readPArtifact) |
| 220-226 | non-hero thumbnail row valid only if `row.source === thumbnails.generatedBackground.file` (one background) | accept `generatedBackgrounds[]` (three), matching each row's source file + sha256 + reviewAttestation (W426 C3 package.json shape) |
| 178-183 DELIVERY_FILES | global `build/youtube_meta_pass.json`, `build/final_watchthrough_*.json` | acceptable for EP001; move to run-scoped paths later |

Fix scope - proposed W428 (one Luna lane, after W426 + W427 merge): Files build/tools/lib/delivery_integrity.mjs,
build/tools/test_delivery_integrity_audio_qa.mjs, build/tools/test_zero_touch_delivery.mjs, build/tools/test_p12_p13_pipeline.mjs,
build/tools/test_p12_supplier_contract.mjs (restore W422 amendment-2 "verifyDelivery accepts the package"), and
build/tools/lib/p_delivery_adapters.mjs only if the reviewer provider literal must change. Acceptance: verifyDelivery accepts the W426
twenty-binding package; "agent-space" and "chapters/manifest.json" gone from delivery_integrity.mjs. Overlaps W426 Files -> after W426.

### B5. On-screen CREDIT label not rendered by any P stage (W426 report finding 2; DEC "Credits")
- Evidence: no p0x/p1x/lib/p_* file references source_credit_layout or `CREDIT:`. The helper exists (build/tools/lib/source_credit_layout.mjs); its users are S-era only (audit_layout.mjs, register_credited_excerpt.mjs, validate_credited_excerpts.mjs, lib/clip_credit_binding.mjs, lib/registered_youtube_excerpt.mjs).
- W426 A5 writes `credit:{text:"CREDIT: <provider>",position:"bottom-left"}` into clip-use records (metadata + credits doc) only. Source-audio strip exists as a decision (`use-muted`, `sourceAudioRetained:false`) but is not verified at render.
- Fix scope - proposed W429 (after W426; disjoint from W427): `build/tools/p10_lock_compile.mjs` adds one credit overlay per selected third-party excerpt (lower-left, semi-transparent, excerpt window, text from checked source/rights) into RenderGraphV2 / PChapterInputV1 (+ both schemas); `build/tools/lib/p_render_adapters.mjs` draws it via source_credit_layout.mjs and mutes source audio; `build/tools/lib/p_chapter_audit.mjs` adds checks "every excerpt window has a credit overlay" and "source audio muted"; new test build/tools/test_p10_p11_credit_overlay.mjs. p_chapter_audit.mjs is W426-owned -> sequence after W426. CandidateV2 lacks creator/title (W426 report finding 3): credit text = provider + rights.statement until a schema order adds `creator`.

### B6. Other residues near the merged path
- build/tools/generate_image_codex.mjs:26 defaults to the global `codex` launcher, not the pinned CLI (W426 report finding 4); P12 thumbnails would run unpinned. Fix: pass the resolvePinnedCodexLauncher result (small order).
- plan/tools/lane.sh:2-8,100-140,209-237 routes non-Luna tiers to Agent.Space and falls back to it after Codex quota ("Agent.Space for every tier") - DEC: Agent.Space empty, never top up. Fix: codex-a then codex-b, else stop with PAUSE; no Agent.Space branch. Same residue in plan/tools/ask_astra.mjs, lane_build.sh, lane_cycle.sh, lane_resume.sh, luna_from_spec.sh, spec_amend.sh, diagnose_fix.sh, test_lane_build_one_shot.mjs.
- build/tools/generate_image_agentspace.mjs, lib/agent_space_client.mjs, lib/generated_image_route_policy.mjs, prepare_gpt_image_prompt.mjs, package_thumbnails.mjs (agent-space generation): superseded image route (DEC Generated images). W426 C4 imports only `resolveThumbnailLook` from package_thumbnails.mjs - keep that export; strip Agent.Space generation with W430.
- build/tools/ec2_render.mjs, build/tools/aws/, cloud_render_scheduler.mjs, lib/render_providers/modal.mjs, plan/tools/modal_probe.mjs: paid cloud render (DEC Spend zero); not on any P path (ec2_render does pass --gpu, line 144). DELETE candidates once their gate_manifest/affected_tests rows go (Part C).

## Part C - repo stale inventory

### C0. Constraints that decide what one Luna lane may delete
- **Protected tier.** `build/tools/lib/gate_integrity.mjs` GATE_FILES_HARDCODED/AUTO (lines 47-988, 711 paths) and `build/config/rule_registry.json` (itself HARDCODED; `sourcesAudited` lists every docs/*.md and AGENTS/CLAUDE/PRODUCTION_MASTER/SCRIPT_RESEARCH_CONTRACT; also plan/design and SCHEMATICS/W309,W363). Removing or editing any listed file is gate drift ("deletion is itself drift", gate_integrity.mjs:84-89) and needs the canonical protected re-pin, which AGENTS.md forbids as a side effect. gate_integrity.mjs is W425-owned. => Every protected item below is **phase 2** (needs one protected re-pin order after W425 merges, with user approval).
- **Other pinned readers:** validate_architecture.mjs:16-18 `required` list (CREDENTIALS.md, STORYBOARD_WORKFLOW.md, RUN_FAILURE_PLAYBOOK.md, LESSONS.md, PIPELINE_STATE.md...), preflight.mjs:230-239 (PIPELINE_STATE.md, SUITE_LESSONS.md), sync_suite.mjs:77-81 (MIGRATION_ROADMAP.md, RESOURCES.md, AWS_GUIDE.md, SESSION_START_PROMPT.md), state.mjs:28-29,168 and briefing.mjs:173 (LESSONS.md, SUITE_LESSONS.md), s15_s30_release_qualification.json, test_timeouts.mjs, engine_release_policy.json, affected_tests.json - all in GATE_FILES. Files they read stay until phase 2.
- **Live P path still imports S-era engine:** p_stage_runtime.mjs:22, p_readiness.mjs:28 and stage_runner.mjs:11 import lib/engine_gate.mjs, which statically imports `engine/runtime/engine_pipeline.mjs` (engine_gate.mjs:4) and with it engine/registry + engine/stages/S01-S30. For P stages stage_runner returns before the engine gate (stage_runner.mjs:268-271), so the S engine is dead weight loaded on every P run - old and new mixed at import level. engine/ cannot be deleted until engine_gate.mjs is decoupled (split `readEngineGateMode` into its own module, drop the engine_pipeline import from the P path).
- **Guard test.** `build/tools/test_no_legacy_references.mjs` does not exist (nor any `*no_legacy*` file in git); memory "Replace, don't edit" claims one - it was never created or was removed. Not run. Proposed in the deletion package as plan/tools/test_no_stale_docs.mjs (plan/ is outside the protected engine set and engine never imports plan/).

### C1. Root-level docs and files
| Path | Live references (non-history) | Class | Action / references to fix at the same time |
|---|---|---|---|
| AGENTS.md | entry doc; HARDCODED | REWRITE (phase 2) | :17 "In Build-1, Astra is primary" -> MANDATE roles (Opus/Sol/Astra equal architects); :24 "Agent.Space may serve any tier" -> remove (DEC Luna transport); :32 "gpt-image-2.5-flare or gpt-image-2" -> "gpt-image via Codex, latest available"; :35 "Paid provider spend requires ... episode ceiling" -> "zero paid spend"; :49-50 S12-S18 rules -> P04-P08 wording; :15 reading order -> add DECISIONS.md first; add Thumbnails/Credits/Media-review rows or a pointer to DECISIONS.md. |
| CLAUDE.md | HARDCODED | KEEP-CURRENT | already points at DECISIONS.md (d9624fd); include DECISIONS in the phase-2 re-pin. |
| CONTINUE_HERE.md | not protected | REWRITE (in package) | :5 drop "Older log: plan/OVERNIGHT_20260927.md" and "plan/HANDOFF_CLAUDE.md is the 2026-10-07 state snapshot"; :6 stale release record (317cc2f..., 2026-09) -> "see `git log --grep='^release: engine'`"; :11 reading order -> DECISIONS.md, MANDATE.md, STATUS.md first. |
| PRODUCTION_MASTER.md | HARDCODED; rule_registry | REWRITE (phase 2) | :13 "committed order is Astra, Sol, then Opus" -> equal options (DEC row Production models); :15 Agent.Space admission paragraph -> delete; :19-38 "2026-07-16 UNIFIED MEDIA-FIRST CONTRACT" S12-S27 rules -> restate as P04-P12 or delete; add CREDIT label, thumbnails, media-review routing. |
| PRODUCTION_EXECUTION_BLUEPRINT.md | rule_registry | KEEP-CURRENT | P00-P13 matrix only (no S/phase hits). |
| API_PROVIDER_CONTRACTS.md | not protected (validate_architecture requires it to exist) | REWRITE (in package) | :10 "Script critique: Agent.Space / gpt-6-astra" -> "Opus writes; Astra review optional via Codex"; :12 "Agent.Space GPT Image 2.5 Flare, then GPT Image 2; Codex fallback" -> "Codex in-house gpt-image (generate_image_codex.mjs), latest available; <=5% generated"; :11 add "Gemma strips/images, Flash Lite video, never 20-RPD Flash in bulk". |
| CAPABILITIES.md | sync_suite list | REWRITE (in package; file stays) | :7 "S01-S30 stage graph" and :15 "real S01-S30 episode NOT_YET_PROVEN" -> P00-P13. |
| SCRIPT_RESEARCH_CONTRACT.md | HARDCODED; rule_registry | REWRITE (phase 2) | whole doc is "S06 package"; restate as P01 retained script input + Opus authoring. |
| REPAIR_LEDGER.md | none | REWRITE-or-DELETE (in package: add a header "historical S-era ledger, not policy") | rows are S14-S18 repairs. |
| PIPELINE_STATE.md | runtime (state.mjs, preflight, audit_all, render_chapter, p_pipeline_migration.mjs:80, engine_tree_policy.json:83, engine S01 mapper) | KEEP-CURRENT | neutral "idle" stub; required by P migration. |
| BRIEF.md, frame.md, CAPABILITIES_FOR_CLAUDE.md | HARDCODED | KEEP (frame.md REWRITE phase 2: "evidence-card style" contradicts DEC Visual fill "no repetitive cards / evidence-card fills superseded") | - |
| SESSION_START_PROMPT.md, RUN_FAILURE_PLAYBOOK.md, STORYBOARD_WORKFLOW.md | HARDCODED + gate_manifest.files + validate_architecture/sync_suite | DELETE (phase 2) | remove from gate_integrity.mjs:90-95, validate_architecture.mjs:18, sync_suite.mjs:81, skill_routing.json, re-pin. STORYBOARD_WORKFLOW stub points to "PRODUCTION_EXECUTION_BLUEPRINT.md phases 7-9" (superseded phase architecture). |
| CREDENTIALS.md, LESSONS.md, SUITE_LESSONS.md, AWS_GUIDE.md, MIGRATION_ROADMAP.md, RESOURCES.md | validate_architecture / preflight / state / briefing / sync_suite (all GATE_FILES) | DELETE (phase 2) | remove readers' entries (validate_architecture.mjs:18, preflight.mjs:239,330, state.mjs:29,168-171, briefing.mjs:173, sync_suite.mjs:77-81), re-pin. Archived originals stay in archive/docs/2026-09-27/ (test_production_readiness_registry.mjs:73-79 reads them there). |
| AFTER_AUTONOMY_V1.md, ARCHITECTURE_AUDIT_CONTEXT.md, CODEX_HANDOVER_S15_S30.md, CODEX_MAIN_INTEGRATION.md, CROSS_AGENT_HANDOFF.md, DELEGATED_TASK_ACCEPTANCE.md, HANDOVER_README.md, HANDOVER_README_S15_S30_APPENDIX.md, INTEGRATION_NOTES.md, PORTABILITY_BOUNDARY.md, S15_S30_RELEASE_QUALIFICATION.md, S15_S30_VERIFICATION.md, STRUCTURE_INTELLIGENCE.md, TEST_RESULTS.md, TOOLING_DECISIONS.md | only comments/strings (render_input.mjs:12, script_shape.mjs:1,259, structure_envelope.mjs:1, measure_script_shape.mjs:2, plan_structure.mjs:2, gen.mjs:1684, test_architecture_regressions.mjs:570 = message text), build/audit/*.md prose, and legacy/test_current_production_docs.mjs:18 (tolerates absence: `if (fs.existsSync(...))`) | DELETE (in package) | none required; optional comment touch-ups are out of scope (some are gate files). Archive originals remain. |
| W284.report.md, W284.suites2.txt | none (plan/tools/wave_run.sh:10 mentions the ID only) | DELETE (in package) | - |
| run_generated_residuals.mjs (root wrapper) | none (the gate-pinned one is build/tools/run_generated_residuals.mjs) | DELETE (in package) | - |
| WORKSTATION_ACCEPTANCE_S15_S30.ps1 | accept_s15_s30_workstation.mjs, test_workstation_acceptance_s15_s30.mjs; failure_policy.json and s15_s30_release_qualification.json (GATE_FILES) | DELETE (phase 2) | with accept_s15_s30_workstation.mjs, qualify_s15_s30_release_candidate.mjs, test_workstation_acceptance_s15_s30.mjs, s15_s30_release_qualification.json, failure_policy.json row. |

### C2. docs/*.md (all listed in rule_registry.json `sourcesAudited`, HARDCODED)
| Doc | Class |
|---|---|
| ADAPTIVE_CONTRACT, CHANNELS, CHANNEL_LAUNCH_PLAYBOOK, NICHE_PRESETS, PARALLAX_CONTRACT, SOT_CONTRACT (also GATE_FILES) | KEEP-CURRENT; CHANNELS (1 hit), PARALLAX (3), SOT (2) contain S-stage wording -> REWRITE phase 2 |
| CONTROL_PACKET_RUNTIME (read by control_packet.mjs, packet_sync.mjs), PROVIDER_API_NOTES, ARCHIVE_API_NOTES, RETENTION_FEEDBACK, omniroute_free_lane_quota_research_2026-08-24 | KEEP-CURRENT |
| CHECK_EXPECTATION_INVENTORY (40 S-hits), DEFECT_LEDGER (117), W156_RESUME_ANYTIME (4), W187_VIDEO1_QUERY_PREVIEW (2) | DELETE (phase 2): drop from rule_registry.json:13,17,23,24 and affected_tests.json, re-pin |

### C3. Directories
| Path | Live references | Class | Notes |
|---|---|---|---|
| archive/docs (34) | test_production_readiness_registry.mjs:73-79, test_hardening_harness.mjs:94 | KEEP | historical originals; ignored by architecture scan (test_architecture_regressions.mjs:867). |
| archive/candidate-backup-20261008 (3, incl. 2438-line patch + tar) | plan/HANDOFF_CODEX_20261004.md text | KEEP until EP001 delivered | safety backup from today. |
| archive/prototype-2026-09-27 (4), archive/w115-prototype-history (40), archive/w115-retired-provider-specs (2) | none | DELETE (in package) | git history keeps them. archive/worktree-patches-*, archive/untracked-leftovers-* exist on disk but are untracked - outside git rm; leave (MANDATE safe-deletion). |
| engine-tests-archive/w06 (3) | affected_tests.json:1566 glob (GATE_FILES), legacy/test_engine_release_train.mjs:367 (W424) | DELETE (phase 2) | - |
| build/tools/legacy/ (33 tests; hardening_test_catalog.mjs:75 and affected_tests.mjs:393 skip this dir, so none run) | see C4 | DELETE 24 in package; 9 phase 2/after W424 | - |
| engine/tests/legacy (3) | test_pipeline_e2e_fixture <- engine_release_policy.json (GATE_FILES) | DELETE 2 in package (test_history_sourcing_invalidation, test_s15_review_resume); 1 phase 2 | not in `test:engine` glob (engine/tests/*.mjs). |
| engine/ S01-S30 stages, registry, runtime, adapters/mappers, cli (186) | engine_gate.mjs:4 (P path import), package.json `engine:run`, `test:engine`, gate_integrity.mjs:297, rule_registry, affected_tests | KEEP now; REWRITE then DELETE after decoupling | decouple order: engine_gate.mjs split + drop `engine:run`/`test:engine` scripts + engine-tests/ (2) + adapters/mappers; keep engine/adapters/p_pipeline_evidence.mjs if still used (GATE_FILES:297). |
| S-era build/tools (state.mjs, preflight.mjs, render_chapter.mjs non-P mode, slice_episode, reset_episode, briefing, audit_all, storyboard.mjs, run_episode.mjs, shadow_s15.mjs, sync_suite.mjs, lambda_render, ec2_render.mjs, cloud_render_scheduler, render_providers/modal, generate_image_pollinations.mjs, generate_image_ai33.mjs, generate_image_agentspace.mjs, prepare_gpt_image_prompt.mjs) | GATE_FILES and/or autopilot.mjs, ship_release.sh, p_pipeline_migration.mjs | REWRITE/DELETE phase 2+ | most are gate-pinned; pollinations/ai33/agentspace image routes and ec2/modal are superseded by DEC (Generated images, Spend) - delete in the phase-2 re-pin order. |
| package.json scripts | `engine:run`, `test:engine`, `state`, `verify:pipeline`, `lint:architecture`, `test:flow`, `test:editorial`, `test:render-bridge`, `test:item-structure`, `resume`, `cursor:refresh` drive S-era tools | REWRITE (phase 2) | p00-p13, autopilot, mode, engine:release, channel:* are current. |
| plan/tools/shadow_run.mjs, shadow_stage_run.mjs (+tests), build/tools/shadow_s15.mjs | W424 Files; affected_tests/failure_policy | DELETE after W424 merges | W424 is repairing them (A2). |
| plan/tools/lane.sh and lane family (Agent.Space fallback, B6) | live dev tooling | REWRITE (separate small order) | - |

### C4. build/tools/legacy/ reference census
- No live reference (DELETE in package, 24): test_all_treatment_qualification, test_catalog_adopted_qualification, test_channel_doctor, test_common_error, test_expectation_provenance, test_language_portability, test_maintenance_daily, test_media_preflight_freshness, test_opencode_bridge_sidecar, test_resume_anytime_w156, test_s06_authoring, test_s14_batch_integrity, test_shared_rename_retry, test_sot_voice_isolation, test_staleness_reconciliation, test_subject_tracking, test_supervisor_probe_candidate, test_treatment_qualification, test_w23_cv, test_w260_integration, test_w29_vis, test_w82_leases, test_startup_reconcile, test_work_orders (the last two appear in gate_manifest.json only under their pre-legacy paths build/tools/test_*.mjs in approval history, not this path).
- Keep for now: test_autopilot_supervisor_s_stage (gate_integrity.mjs:191, W425), test_engine_release_train (W424 Files), test_creative_routing / test_gemini_live_client / test_llm_cost (test_architecture_regressions.mjs, W427 Files), test_wassupdoc_autonomous (wassupdoc_autonomous.mjs, GATE_FILES), test_current_production_docs / test_semantic_frame_cache_entrypoint (s15_s30_release_qualification.json, GATE_FILES), test_treatment_fixture_render (lib/test_timeouts.mjs, GATE_FILES).

### C5. plan/ material agents would read
| Path | Refs | Class |
|---|---|---|
| plan/ONE_SHOT_BUILD/{DECISIONS,MANDATE,STATUS,REPORT,PACKAGES}.md | CLAUDE.md | KEEP-CURRENT; STATUS/REPORT/PACKAGES REWRITE per Part A |
| plan/ONE_SHOT_BUILD/{BASELINE,INSPECTION_PLAN}.md, inspect/I1-I6 | - | KEEP (evidence for REPORT) |
| plan/HANDOFF_CODEX_20261004.md | CLAUDE.md, CONTINUE_HERE.md | KEEP-CURRENT (latest UPDATE only); earlier UPDATEs contain superseded rules - reading order says "last UPDATE only" |
| plan/HANDOFF_CLAUDE.md (2026-10-07 snapshot) | CONTINUE_HERE.md:5, inspect/I2,I5 text | DELETE (in package) + CONTINUE_HERE.md:5 edit |
| plan/OVERNIGHT_20260926/0927/0928/0930/20261002.md, plan/LANE_TOOLKIT.md, plan/ROADMAP_BUILD1_OPUS.md, plan/TREATMENT_CAPABILITY_SPEC.md, plan/READINESS_20261002.md | CONTINUE_HERE.md:5 (0927 only); I6.md text (READINESS) | DELETE (in package) |
| plan/POST_VIDEO1_BACKLOG.md | test_w360_committed_provider_eligibility.mjs:18 (comment) | KEEP; REWRITE header "deferred until after EP001; DECISIONS.md wins" |
| plan/REQUIREMENTS_LEDGER.md | plan/tools/requirements_check.mjs | KEEP |
| plan/design/*.md (7) | rule_registry.json (HARDCODED) | phase 2 |
| plan/orders/W270/SCHEMATICS/OS-P1..OS-P8.astra.md and plan/orders/OS-P1..OS-P6, OS-DESIGN, OS-AMEND | none in code (REPORT.md:71, PACKAGES.md:3 text; W420:28 cites OS-P3.draft.patch, W420 already merged) | DELETE (in package) + REPORT.md:71 / PACKAGES.md:3 edits |
| plan/orders/W270/SCHEMATICS/W422.astra.md | PACKAGES.md:11 | KEEP file, add SUPERSEDED header line (in package) |
| plan/orders/W422/W422.draft.patch | W426.astra.md:38 (director applies it before W426 dispatch) | DELETE after W426 merges (not now) |
| other plan/orders/* (2466 files) | rule_registry (W309, W363), lane tooling | KEEP (audit trail); never in reading order |
| Memory index (~/.claude/projects/.../MEMORY.md) | outside repo | entries "Phase architecture", "Overnight ...", "Production = Opus 5.5 + Luna only", "Agent.Space lanes", "Opus quota budget" are superseded by DECISIONS.md - user/director should prune (not a repo change). |

## (1) Deletion package - one Luna lane (proposed W431, "stale purge, unprotected tier")

Rule: only paths outside GATE_FILES, rule_registry, and the W424/W425/W426/W427 Files blocks. `git rm` only (history keeps
everything); no recursive filesystem delete; no `git checkout`. Base: HEAD after W424 merge is fine (no shared file).

**git rm (143 tracked paths):**
- Root (18): AFTER_AUTONOMY_V1.md, ARCHITECTURE_AUDIT_CONTEXT.md, CODEX_HANDOVER_S15_S30.md, CODEX_MAIN_INTEGRATION.md, CROSS_AGENT_HANDOFF.md, DELEGATED_TASK_ACCEPTANCE.md, HANDOVER_README.md, HANDOVER_README_S15_S30_APPENDIX.md, INTEGRATION_NOTES.md, PORTABILITY_BOUNDARY.md, S15_S30_RELEASE_QUALIFICATION.md, S15_S30_VERIFICATION.md, STRUCTURE_INTELLIGENCE.md, TEST_RESULTS.md, TOOLING_DECISIONS.md, W284.report.md, W284.suites2.txt, run_generated_residuals.mjs.
- build/tools/legacy (24): the C4 "no live reference" list.
- engine/tests/legacy (2): test_history_sourcing_invalidation.mjs, test_s15_review_resume.mjs.
- archive (46 tracked): archive/prototype-2026-09-27/**, archive/w115-prototype-history/**, archive/w115-retired-provider-specs/**.
- plan top level (10): plan/HANDOFF_CLAUDE.md, plan/OVERNIGHT_20260926.md, plan/OVERNIGHT_20260927.md, plan/OVERNIGHT_20260928.md, plan/OVERNIGHT_20260930.md, plan/OVERNIGHT_20261002.md, plan/LANE_TOOLKIT.md, plan/ROADMAP_BUILD1_OPUS.md, plan/TREATMENT_CAPABILITY_SPEC.md, plan/READINESS_20261002.md.
- Superseded orders (43 tracked): plan/orders/W270/SCHEMATICS/OS-P1..OS-P8.astra.md, plan/orders/OS-P1..OS-P6/**, plan/orders/OS-DESIGN/**, plan/orders/OS-AMEND/**.
(Exact count = 18 + 24 + 2 + 46 + 10 + 8 + 31 + 4 = 143 paths; the lane prints `git rm --dry-run` first and reports the count.)

**Reference edits in the same lane (all unprotected):**
- CONTINUE_HERE.md:5-6,11 (Part C1 row).
- API_PROVIDER_CONTRACTS.md:10-12 and CAPABILITIES.md:7,15 (Part C1 rows).
- REPAIR_LEDGER.md: add first-line header "Historical S-era repair ledger; not current policy - see plan/ONE_SHOT_BUILD/DECISIONS.md".
- plan/POST_VIDEO1_BACKLOG.md: same header.
- plan/ONE_SHOT_BUILD/STATUS.md:9-18, REPORT.md:25,33,62,71,104, PACKAGES.md:3,13-14 (+W426/W427 rows): Part A corrections.
- plan/orders/W270/SCHEMATICS/W422.astra.md: insert line 2 "SUPERSEDED by W426.astra.md (thumbnails A7/C4, supplier A, services B); do not implement from this file."
- Create plan/tools/test_no_stale_docs.mjs (node:test): (a) none of the deleted paths exists; (b) CONTINUE_HERE.md, CLAUDE.md, AGENTS.md, plan/ONE_SHOT_BUILD/{STATUS,REPORT,PACKAGES}.md and every SCHEMATICS/W42[6-9]*.astra.md contain no `NanoBanana`/`nanobanana` outside a line containing "superseded"/"SUPERSEDED"/"CORRECTED"; (c) no SCHEMATICS file newer than W425 tells a lane to hand thumbnails to the user; (d) DECISIONS.md is the first file named in CONTINUE_HERE.md's reading order. Register nothing in gate_integrity (W425 owns it).

**Acceptance (run before and after; "after" must not add a failure absent "before"):**
`node plan/tools/test_no_stale_docs.mjs`; `node build/tools/validate_architecture.mjs`; `node build/tools/test_production_readiness_registry.mjs`;
`node build/tools/test_hardening_harness.mjs`; `node build/tools/test_rule_registry.mjs`; `node build/tools/test_architecture_regressions.mjs`;
`node build/tools/audit_gate_security.mjs` (gate drift set unchanged); `npm.cmd run test:engine`; `node build/tools/affected_tests.mjs --dry-run` if supported.

**Overlap check:** none of these paths is in W424 (plan/tools ship/shadow/stale + listed libs + legacy/test_engine_release_train),
W425, W426 or W427 Files. Soft overlaps to watch: REPORT/PACKAGES/STATUS are director docs the director also edits - lane must
apply only the Part A line edits; build/tools/legacy/test_engine_release_train.mjs (W424) is deliberately excluded.

**Not in this lane (need separate orders, in order):** W428 delivery_integrity alignment (B4); W429 on-screen CREDIT overlay (B5);
W430 Agent.Space removal + media-review model routing (B2, B3) after W427; W432 protected re-pin purge (all "phase 2" rows: AGENTS.md,
PRODUCTION_MASTER.md, SCRIPT_RESEARCH_CONTRACT.md, frame.md rewrites; SESSION_START_PROMPT/RUN_FAILURE_PLAYBOOK/STORYBOARD_WORKFLOW/
CREDENTIALS/LESSONS/SUITE_LESSONS/AWS_GUIDE/MIGRATION_ROADMAP/RESOURCES deletion with their reader edits; docs CHECK_EXPECTATION_INVENTORY/
DEFECT_LEDGER/W156/W187; s15_s30 qualification set; engine-tests-archive; remaining legacy tests; superseded image/cloud-render tools)
- needs explicit user approval for the re-pin; W433 decouple engine_gate.mjs from engine/ then delete engine/ S stages, engine-tests/,
S package scripts; then delete plan/orders/W422/W422.draft.patch after W426 merge and shadow tools after W424 merge.

## (2) Agent reading order (current docs only)

1. plan/ONE_SHOT_BUILD/DECISIONS.md - supersession register; anything conflicting is stale.
2. plan/ONE_SHOT_BUILD/MANDATE.md - workflow, roles, hard limits, safe deletion, thumbnails, real readiness.
3. plan/ONE_SHOT_BUILD/STATUS.md - current phase; then the LAST numbered UPDATE only in plan/HANDOFF_CODEX_20261004.md.
4. plan/ONE_SHOT_BUILD/STALE_AUDIT.md (this file) - known stale sources not yet removed; never follow them.
5. For design work: plan/ONE_SHOT_BUILD/REPORT.md s10 (stage contracts) + PACKAGES.md + the live schematics W424-W427 (W418-W423 are merged history; W422 superseded by W426; OS-P* superseded).
6. production/EXECUTION_MAP.json and PRODUCTION_EXECUTION_BLUEPRINT.md (P00-P13), build/config/llm_routing.json (routes).
7. AGENTS.md "HARD RULE" lines and runbook only - its routing paragraph (:17, :24), image rule (:32), spend rule (:35) and S12-S18 rules (:49-50) are stale until W432.
Do not read: root "Archived document" stubs, archive/, engine-tests-archive/, build/tools/legacy/, engine/stages/, plan/OVERNIGHT_*.md,
plan/HANDOFF_CLAUDE.md, older HANDOFF UPDATEs, plan/orders/** other than the active order, docs/DEFECT_LEDGER.md,
docs/CHECK_EXPECTATION_INVENTORY.md, PRODUCTION_MASTER.md sections below "W363 editorial model options", SCRIPT_RESEARCH_CONTRACT.md (S06).



