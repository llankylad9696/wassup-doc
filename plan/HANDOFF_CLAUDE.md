# Claude handoff — Wassup Doc EP001

Captured 2026-10-07 18:33:40 Africa/Harare. This document records the repository state before its documentation-only handoff commit. Repository evidence is authoritative; recheck Git before acting.

## Mission

Finish readiness for Titanic Works EP001 (Titanic Works, Hoover Dam), then run the supervised P00–P13 path to a verified, delivered Video 1. This handoff is state packaging only. It does not authorize implementation, live providers, migration, release, or production.

## Repository checkpoint

Main checkout: `C:\Users\munya\Desktop\TQP hyper\Wassup Doc`; branch `codex/astra`; HEAD `759c57ef77e37a346c10dcde1856a8e4c3f31bac` (`docs: record lineage migration decision`, 2026-10-07 17:49:15 +0200). It tracks `origin/codex/astra` with 1,681 commits ahead. Tracked files are clean, index empty; main is dirty only from these preserved untracked artifacts:

```text
plan/orders/W383/W383.BLOCKED
plan/orders/W383/W383.draft.patch
plan/orders/W383/W383.log.retry
plan/orders/W383/W383.report.md
plan/orders/W383/W383.verify2.txt
plan/orders/W387/W387.BLOCKED
plan/orders/W387/W387.draft.patch
plan/orders/W387/W387.report.md
plan/orders/W387/W387.verify2.txt
plan/orders/W389/W389.report.md
plan/orders/W390/W390.BLOCKED
plan/orders/W390/W390.report.md
plan/orders/W390/W390.verify2.txt
```

These are historical lane diagnostics/reports/evidence, not accidental files. Preserve them; do not stage them with handoff docs.

Relevant task worktrees:

| Path | Branch / HEAD | State and classification |
|---|---|---|
| `.worktrees/EP001-readiness` | `codex/ep001-readiness-candidate`, `dd7b83b54f4bd451a523c85a7ed4e27514ee0a21` (`W392 integrate approved W383 engine qualification changes`) | Dirty candidate with 39 modified tracked files and 21 untracked implementation/test files listed below. This is intentional isolated integration work: it includes accepted W401/W402 offline work plus preceding W393–W400 changes. It is not one accepted/released tree. Preserve; do not merge, release, stage, or discard as part of handoff. No staged changes. |
| `.worktrees/W383` | detached `7a50cfb0bd87aa9078cbda3f4ebddd11b20915e2` (`test: isolate affected test cache fixture`) | One diagnostic-only W414 change, `build/tools/test_auto_repair_runner.mjs` (four insertions, one deletion). Preserve in this worktree; it only enriches assertion output and does not change production behavior. No untracked Git files. |

No separate `.worktrees/W401`, `W402`, or `W403` exists; their current work is represented in the candidate, main order documents, and handoff. The worktree registry also contains many older Wxxx checkouts; none was modified or cleaned in this handoff. Do not prune them without a separate storage audit and approved exact-path list.

Candidate modified files:

```text
build/config/llm_routing.json
build/config/standing_user_authorizations.json
build/schemas/PLunaRouteEvidenceV1.schema.json
build/schemas/PRecoveryLedgerV1.schema.json
build/schemas/PipelinePolicyV1.schema.json
build/tools/export_provider_qualification.mjs
build/tools/fixtures/p_luna_transport_fixture.mjs
build/tools/lib/candidate_normalizer.mjs
build/tools/lib/llm_client.mjs
build/tools/lib/p_delivery_packaging.mjs
build/tools/lib/p_editorial_session.mjs
build/tools/lib/p_gap_recovery.mjs
build/tools/lib/p_luna_routes.mjs
build/tools/lib/p_media_adapters.mjs
build/tools/lib/p_pipeline_migration.mjs
build/tools/lib/p_production_media_services.mjs
build/tools/lib/p_route_clients.mjs
build/tools/lib/p_stage_gates.mjs
build/tools/lib/provider_clients.mjs
build/tools/lib/provider_contracts.mjs
build/tools/lib/provider_frontier.mjs
build/tools/lib/provider_qualification_evidence.mjs
build/tools/lib/provider_qualification_release.mjs
build/tools/lib/query_builders/shared.mjs
build/tools/p06_inventory_gate.mjs
build/tools/p09_audio_plan.mjs
build/tools/test_p03_p06_pipeline.mjs
build/tools/test_p_editorial_session.mjs
build/tools/test_p_luna_routes.mjs
build/tools/test_p_pipeline_migration.mjs
build/tools/test_production_routing.mjs
build/tools/test_provider_contracts.mjs
build/tools/test_provider_qualification_release.mjs
build/tools/test_query_builder_limits.mjs
build/tools/test_w365_audio_render.mjs
build/tools/test_w365_producer_boundaries.mjs
plan/tools/ship_rehearsal.sh
plan/tools/ship_release.sh
plan/tools/test_ship_release.mjs
```

Candidate untracked files:

```text
build/schemas/GeminiPAudioAuditionV1.schema.json
build/schemas/PAudioAuditionV2.schema.json
build/schemas/PProtectedContextAssessmentV1.schema.json
build/schemas/PRecoveryDecisionV1.schema.json
build/tools/fixtures/gemini_p_audio_fixture.mjs
build/tools/fixtures/protected_context_benchmark_v1.json
build/tools/lib/gemini_p_audio_audition.mjs
build/tools/lib/gemini_p_audio_qualification.mjs
build/tools/lib/p_inventory_recovery.mjs
build/tools/lib/provider_contract_primitives.mjs
build/tools/lib/provider_protected_context.mjs
build/tools/qualify_gemini_p_audio.mjs
build/tools/qualify_provider_protected_context.mjs
build/tools/test_gemini_p_audio_audition.mjs
build/tools/test_gemini_p_audio_qualification.mjs
build/tools/test_p06_production_recovery.mjs
build/tools/test_p09_production_audio_binding.mjs
build/tools/test_provider_module_initialization.mjs
build/tools/test_provider_protected_context.mjs
plan/tools/test_ship_rehearsal.mjs
```

The full W392 path-filtered source order is `plan/orders/W392/W392.astra.md`. It says not to commit or ship from that integration order. Candidate files outside its scope arose from subsequent approved candidate work; inspect each applicable frozen order and report before any integration. Do not infer that “dirty” means disposable or that an individual passing order validates the complete candidate.

## What is actually proven

These are offline tests only:

- W401 protected-context offline acceptance passed 34/34 (handoff UPDATE 131). It does not qualify a live provider or grant installed production authority.
- W402 integrated offline acceptance passed 39/39 after W411–W413/W412 corrections (UPDATE 143). The log is `.worktrees/EP001-readiness/.tmp/w406-process-temp/w412-full-w402-acceptance.log`, SHA-256 `9498596BA68A7C459801288ED01E458FFF42477CDF14CAAECCE065B3FDA31ECF`. It contains `fatal: Needed a single revision` from an intentional negative adopted-lineage fixture; the negative test and suite passed. Do not interpret this expected fail-closed diagnostic as a passing production migration.
- W413 focused fixture pair passed 21/21: `.worktrees/EP001-readiness/.tmp/w406-process-temp/w413-focused-pair.log`, SHA-256 `F41B69951FCD649338F45FC4691A5DF6063A280FEF098A98F1E8BEBA533AB682`.
- W412 current-P05 receipt regression passed 1/1: `.worktrees/EP001-readiness/.tmp/w406-process-temp/w412-p05-regression.log`, SHA-256 `23C41FB608051EC38CF730E83A36DA0C20EE6A4D870F14A2CFCA0766D1DA2870`. Focused recovery pair passed 22/22: `w412-focused-pair.log`, SHA-256 `F16EF9B9BCA0344021C05B11B5F06E9B6C9CDF5DB2C7392A5E43DACF70E2784E`.
- W383's four director acceptance commands passed in its isolated worktree: release-train 1/1, qualification-release 10/10, qualification-lineage 7/7, auto-repair-runner 1/1. Logs under `.worktrees/W383/.tmp/director-test-runtime/`: `w383-release-train.log` SHA-256 `40B2C50A00A20C230132FF609CE8E06B1B6499AC2BFC9D604D2603BDB127444D`; `w383-provider-release.log` `AAFC8EED5A5B6C40F00B120D9C6A22DBAE69DD6DE2E117B04CCD54409A7BC25A`; `w383-provider-lineage.log` `8F52FF4323B100B6FE74A005FEB1CE76437E9BF0173CB7BCEB0565BC5D217B08`; `w383-auto-repair-short-temp.log` `9E37070E9D86773885226278798480004AB25EFA638361C9866D0155841D85DF`.
- The W383 auto-repair fixture first failed from a too-deep Windows temp path (`fatal: '$GIT_DIR' too big`). A single authorized run with process-only TEMP/TMP/TMPDIR under repository `.tmp/t` passed. The path issue was test-environment noise; no gate or production code was changed to address it.

Existing R13 intelligence and W403 preserve S-lane reuse and the current P12 hold. The architecture reuses `buildCaptionPackage`, `buildYouTubeChapters`, `buildEndScreenPlan`, rights/credits helpers, `buildYouTubeMetadata`, `packageThumbnails`, `auditFinalMedia`, `validateConcatAssetClosure`, `validateUploadMaster`, and final-watchthrough helpers. Preserve callable `auditFinalMedia`; final watchthrough must be extracted and authenticated before that audit. No S-stage receipt/orchestration can be treated as P completion.

## What is NOT proven

- W383 acceptance does not initialize or authenticate Titanic Works lineage. Its mutable cache and old single-digest tags are preserved inputs, not proof.
- No isolated Titanic-specific generation-zero migration proof, concrete manifest/projection digest, or target-specific approval exists.
- No current live W287 provider qualification, protected-context qualification, immutable adoption, or current route eligibility is established by these offline tests.
- W403/P12 remains HELD. Genuine measured packaging research with source provenance; exact field mappings for current-P standards inputs and current final-pass/mix/concat evidence; real current-final watchthrough samples; and a new authenticated sample-bound review remain unresolved. No complete P12 implementation order is frozen.
- No integrated full local suite, scratch canary through P07/P11/P13, release rehearsal, production release, or real EP001 run is proven in current evidence. No finished Video 1 exists from this path. P00 current exit state must be checked from live channel/job records under a later authorized order.
- Historical READINESS intelligence says W401/W402 are not implemented; that prose is stale. Later handoff entries and the verified W401/W402 log evidence above supersede that status. Its W403/P12 hold remains current.

## Current blockers, in dependency order

1. **Isolated lineage proof:** freeze exact migration implementation/test scope for a synthetic independent Git copy; prove genesis, exact replay, refusal, interruption recovery, and subsequent generation-one adoption while preserving legacy evidence and admitting zero providers/capabilities. No Titanic channel writes.
2. **Migration approval:** only after proof, present the exact Titanic target identity/HEAD, migration manifest digest, release identity, projection digest, and write set for separate explicit user approval. W287 snapshot approval is not this approval.
3. **P12/W403 contracts and genuine inputs:** Astra/Sol must freeze the unbound field-level producer/reviewer mappings before Luna implements anything. Research, thumbnail outputs, semantic/factual provenance, and actual watchthrough/review must be genuine and source-bound; keep existing validators.
4. **Live qualification/adoption and integrated candidate proof:** only after the exact current control packet/order authorizes it. Verify current route, no-cost policy, immutable evidence, channel state, and all identities; then finish the integrated local suite and exact-input scratch canary. Do not promote fixture evidence.
5. **Release and episode:** one authorized rehearsal, then the real release and supervised EP001 P00–P13 run, monitoring the current job to verified Video 1 and P13 completion. The earlier user intent to finish/run EP001 does not bypass the current packet, release gates, or separate migration approval.

## Exact next safe action

Ask Astra to freeze one exact, bounded **offline migration-proof order** against current source: named `Files:` and tests, independent synthetic Git-copy locations, exact manifest/write-set inputs, refusal/interruption matrix, and required output report. Do not delegate analysis/design to Luna. After Astra freezes it, Luna may only implement and execute that exact order in its isolated worktree. Stop before any Titanic production path write; then present the concrete proof manifest and request the target-specific approval. W403 research/mapping design can proceed independently only under its own frozen architecture order.

## Decision boundaries and approvals

- Sol/Astra owns diagnosis and architecture. Luna implements only exact frozen files, exact changes, and named tests; it does not inspect broadly, diagnose, choose designs, or widen scope.
- A one-time Titanic Works lineage migration still requires explicit approval naming the completed proof's exact manifest digest and target identities. Do not infer it from W287 option A.
- Any live provider call/qualification, spend, channel write, release, or production action must be covered by the effective control packet and a current exact order. Do not use Agent.Space or paid routes for this handoff. Do not edit `.env`, expose secrets, weaken gates, remove providers, fabricate evidence, or run blind retries.
- Keep narration numbers as words. Every HyperFrames render uses `--gpu`. Never run `git checkout` in main. Preserve worktrees and all listed diagnostics. No push/publish.

## Key files to read first

```text
CONTINUE_HERE.md
AGENTS.md
CLAUDE.md
plan/HANDOFF_CLAUDE.md
plan/HANDOFF_CODEX_20261004.md (latest UPDATE 148)
plan/orders/W392/W392.astra.md
plan/orders/W383/W383-ORDER.md
plan/orders/W383/W383.lineage-decision.md
plan/orders/W401/W401.astra.md
plan/orders/W402/W402.astra.md
plan/orders/W402/W402.route-registration.astra.md
plan/orders/W402/W402.assessment-contract.astra.md
plan/orders/W411/W411.sol.md
plan/orders/W412/W412.sol.md
plan/orders/W413/W413.sol.md
plan/orders/W414/W414.sol.md
plan/orders/W403/W403.astra.md
plan/orders/EP001-READINESS-SWEEP/intelligence.md (R13; older W401/W402 status is superseded)
.worktrees/EP001-readiness/.tmp/w406-process-temp/w412-full-w402-acceptance.log
.worktrees/W383/.tmp/director-test-runtime/w383-release-train.log
.worktrees/W383/.tmp/director-test-runtime/w383-provider-release.log
.worktrees/W383/.tmp/director-test-runtime/w383-provider-lineage.log
.worktrees/W383/.tmp/director-test-runtime/w383-auto-repair-short-temp.log
```

Primary candidate implementation is in `.worktrees/EP001-readiness/build/tools/` and `plan/tools/`; W383 source and W414 diagnostic live in `.worktrees/W383/`. Preserve the isolated boundaries.

## Verification commands

Run these read-only commands from the main repository before trusting this handoff. Use a per-command Git safe-directory option for the two isolated checkouts; never change global Git configuration just to inspect them.

```powershell
git status --short --branch
git rev-parse HEAD
git log -1 --format='%H %ci %s'
git worktree list --porcelain
git -c 'safe.directory=C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/EP001-readiness' -C .worktrees/EP001-readiness status --short --branch
git -c 'safe.directory=C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/EP001-readiness' -C .worktrees/EP001-readiness rev-parse HEAD
git -c 'safe.directory=C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W383' -C .worktrees/W383 status --short --branch
git -c 'safe.directory=C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W383' -C .worktrees/W383 rev-parse HEAD
```

Do not rerun tests just to confirm these preserved logs. Any new run needs an applicable current order and exact acceptance command.

## Resume protocol

First repeat the read-only Git checks above, compare every relevant worktree against this checkpoint, and inspect the current control packet and active order before any lane or production operation. Reconcile any changed HEAD/status with the human and repository evidence. Continue from the latest frozen order only if its base, files, acceptance command, and prerequisites still match exactly; otherwise ask Sol/Astra for a new explicit bounded decision/order. Do not convert this handoff into a production authorization. Stop after handoff preparation until this state is verified by the next agent.
