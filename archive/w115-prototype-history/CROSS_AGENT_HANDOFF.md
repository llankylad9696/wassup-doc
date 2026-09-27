# CURRENT CROSS-AGENT HANDOFF

This file owns only the volatile current handoff. It is intentionally short. Stable doctrine belongs to the canonical files listed below; historical engineering provenance belongs in Git history, `PIPELINE_STATE.md`'s dated log, `LESSONS.md`, and audit documents.

## CURRENT RELEASE-CANDIDATE STATE

- Repository: `llankylad9696/wassup-doc`
- Hardening branch: `openai/full-project-hardening-20260819`
- Base `main` before integration: `eb7275dd4e2afe99bcb67d26197615ddc51fea64`
- The branch contains the full-project hardening/portability release plus final documentation reconciliation. Before integration, always read the branch's live HEAD and require a successful hardening workflow for that exact SHA; never copy a stale SHA from chat or an older handoff.
- `build/audit/production_readiness_registry.json` is the truthfulness boundary: the complete S01-S30 engine is offline-tested, but `fullEpisodeProductionState` remains `NOT_YET_PROVEN` until real production/repeatability evidence satisfies that registry.

## CURRENT ASTRA CONTROL

- Agent.Space `gpt-6-astra` is the Build-1 principal architect, coordinator, and final decision-maker. The durable decision record is `docs/ASTRA_DECISION_DEC-ASTRA-001.md`.
- Codex is the execution/integration host. Luna/Luna-xhigh workers receive bounded, path-owned work orders; canonical integration, protected validation, and release evidence remain single-writer.
- At each lane close, reconcile the exact result/revision, owners, leases, and worktrees, close the finished worker, and dispatch the next distinct safe lane when meaningful work remains. Never duplicate active ownership or create busywork.
- CapCut MCP and ChatCut are deferred and non-blocking; neither is an S01-S30 dependency. See DEC-ASTRA-001 for the rationale and source links.

## EP002 COMMITTED POSITION

## LIVE WORKSTATION POSITION — 2026-09-14

- Exact source head: `634129064a5b86ad8f9e196abe67bce7561442d6` (`codex/astra`).
- Canonical resume currently resolves EP002 to **S12 `COMPLETED_STALE`** because the journal binding for `assets/history/_review/candidates.json` is not the current exact evidence identity; the resolver correctly refuses to infer S13/S14 from the stale record.
- The persistent supervisor's exact current S15 restored-residual continuation is provider-free and idempotent, with **12 units** pending (10 image-semantic, 2 temporal-video), `providerCalls=0`, `networkRequests=0`, and `transmissionOpened=false`. It remains parked until an explicitly qualified current review route is available.
- A bounded S12 media preflight refresh passed (15/17 routes; two explicitly degraded and non-essential). No candidate/review state was hand-edited.
- At this head, deterministic gate, architecture, recovery, workflow, worker-orchestration, portability, zero-touch, render-input/bridge, episode-flow, scene-router, item-structure, timestamp, and S15 proof tests pass. Pipeline-contract verification remains intentionally blocked because EP002 has not legitimately crossed S12/S15 into generated chapters/render QA.
- The bounded downstream qualification lane re-ran the S16-S30 contracts, restart/watchdog, portability, lease/PID, media-toolchain, performance, hardening, and handover suites successfully. `test_phase35_closure.mjs` was interrupted after an environmental PowerShell-controller hang (>20s) to avoid an unbounded stall; it produced no source/runtime changes.
- OmniRoute v3.8.49 was started once to refresh its local catalog (1473 models, exact Sol catalog entry present), but its server required a long warm-up and consumed excessive memory; live review qualification still returned `UNQUALIFIED` because provider project/key-bucket telemetry and benchmark evidence were absent. The daemon was stopped; do not treat catalog presence as qualification.
- Fresh bounded gateway probes on this workstation are also recorded: AgentRouter returned `401 Unauthorized` for `/v1/models` (invalid token); BluesMinds discovery succeeded and `meta/llama-3.2-11b-vision-instruct` returned stable text JSON, but its endpoint rejected the two-image probe (`At most 1 image(s) may be provided`) and the single-image response was not strict JSON; OrcaRouter discovery succeeded but the first text probe returned `402 insufficient_user_quota`. None is authoritative for S15.
- A follow-up BluesMinds probe of `google/gemini-2.5-flash` was rejected because that model is not in the current BluesMinds key catalog; no new review capability was established.
- Two catalog-listed BluesMinds vision candidates were probed in parallel; the service returned `503 ResourceExhausted: Worker local total request limit reached (16/16)`, so neither route was qualified. Respect the provider cooldown and do not retry unchanged until eligibility changes.
- Follow-up single-candidate probes confirmed the catalog is stale: `nvidia/llama-3.1-nemotron-nano-vl-8b-v1` returns `410 Gone` (end-of-life 2026-08-26), while `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` still returns the provider's `503` worker-capacity limit. No BluesMinds multimodal route is qualified.
- A fresh AgentRouter catalog probe still returns `401 Unauthorized` (`invalid token`); no AgentRouter route is currently eligible.
- Safe next action: obtain a materially different, explicitly benchmark-qualified S15 review route (or repair OmniRoute's server telemetry/qualification) and then rerun the canonical supervisor once. Until that evidence exists, continue only independent deterministic work and do not replay S12/S13/S14, widen S15, or launch S16-S30.

The committed pre-integration project state is EP002 at the S15 terminal-quality boundary.

- Candidate batch: `9ac4ac530d34476f82445664436e3047f9d34f022dc18eb29ec8d2769a0d9b45`.
- Preserved provisional selections: **151**.
- Typed residuals: **43** total:
  - 32 semantic gaps;
  - 9 global-assignment conflicts;
  - 2 action-window/review-not-completed video rows.
- Provider coverage, provider defer, transport, and ledger-miss residuals are zero in the committed state.
- The committed terminal resolver found no legitimately eligible illustrative/designed image residuals for the remaining proof/context gaps.
- S16 must not apply provisional selections.
- S17 must not fabricate factual/product proof media merely to close the episode.
- No generic S12/S13/S14 replay or ordinary adaptive S15 widening is authorized from this committed boundary.

**Important:** the real workstation may contain newer uncommitted runtime evidence. After branch integration, the canonical local resolver/job/cursor/stage journal outrank the committed counts above. Never overwrite live local runtime truth with this document.

## NEXT EXACT WORK AFTER WORKSTATION INTEGRATION

1. Integrate the reviewed hardening branch coherently using `CODEX_MAIN_INTEGRATION.md`.
2. Run all required workstation verification and canonical protected-baseline re-pin under the user's active delegated build authority if that durable authority is still valid.
3. Revoke build delegation before ordinary/final production.
4. Push/verify `main`.
5. Run the canonical resume/cursor resolver; read every `contextFiles.requiredNow` entry.
6. Resume only the exact live EP002 residual frontier.
7. Resolve assignment residuals by deterministic conflict-core analysis first:
   - already-reviewed alternatives -> solver-only reassignment;
   - materialized unreviewed alternatives -> minimum exact review;
   - current candidates needing artifacts -> exact S14 materialization/review only;
   - sparse acquisition only when a true current resource deficit is proven.
8. Keep action-window residuals explicitly temporal/video-scoped; do not collapse them into generic semantic widening.
9. Classify each semantic residual by actual evidence. Product/factual proof remains source/evidence work unless the current contracts explicitly classify the residual as generation-eligible.
10. S15 completes only when the current independent attestation supports a globally valid final assignment.
11. Then run the canonical supervisor through S16-S30 without reopening upstream engineering unless a real engine defect blocks progress.

## NON-NEGOTIABLE RECOVERY RULES

- Never hand-edit job state, episode cursor, stage journal, lease, preflight stamps, candidate batch, selections, review attestations, terminal attestations, or delivery evidence to manufacture progress.
- `PROVISIONAL_SELECTED` is not `FINAL_SELECTED`.
- Current explicit typed recovery manifests outrank stale historical markers.
- Sparse output scope must remain within authorized input scope.
- Provider transport/cooldown is not semantic failure.
- A consumed bounded recovery route may not silently fall through to ordinary adaptive widening.
- If bounded recovery has no explicit next frontier, reconcile or stop.
- Repeated identical failure without new evidence is a circuit/typed stop, not permission to retry forever.
- Validators/gates are repaired at their producer/source; never weakened to pass existing output.

## PRODUCTION-PROOF REQUIREMENT

Do not call the entire engine `PRODUCTION_PROVEN` merely because EP002 closes once. The readiness registry requires three complete real episodes across at least two contexts with:

- zero manual state edits;
- zero normal source edits;
- zero unbounded retries;
- zero false completion.

At least one subsequent canary should exercise a genuinely different context/domain strategy without universal-engine source edits.

## EXTERNAL REVIEW GATEWAYS

BluesMinds, AgentRouter, and OrcaRouter adapters/qualification infrastructure exist, but they remain `UNQUALIFIED` until live workstation qualification and benchmark evidence pass `build/config/review_gateway_policy.json`. Do not treat key presence, catalog presence, or credit balance as review authority.

## CANONICAL FILES TO READ

Read in this order on a new agent/session:

1. `CONTINUE_HERE.md`
2. `AGENTS.md`
3. `CLAUDE.md`
4. current schema-v3 section at the top of `PRODUCTION_MASTER.md`
5. `PRODUCTION_EXECUTION_BLUEPRINT.md`
6. `production/EXECUTION_MAP.json`
7. `PIPELINE_STATE.md`
8. `build/STAGE_STATUS.md` when present
9. `build/episode_cursor.json` after canonical refresh
10. every path listed in `contextFiles.requiredNow`
11. `build/audit/production_readiness_registry.json`
12. `CODEX_MAIN_INTEGRATION.md` when integrating this release

## AUTHORITY PRECEDENCE

Executable gate/schema and live machine state > `production/EXECUTION_MAP.json` > current master override > `PRODUCTION_EXECUTION_BLUEPRINT.md` > this handoff > historical prose/chat.

If any of those disagree, diagnose and correct the drift. Do not choose whichever version makes the run easiest.
