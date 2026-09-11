# CURRENT CROSS-AGENT HANDOFF

This file owns only the volatile current handoff. It is intentionally short. Stable doctrine belongs to the canonical files listed below; historical engineering provenance belongs in Git history, `PIPELINE_STATE.md`'s dated log, `LESSONS.md`, and audit documents.

## CURRENT BUILD-1 AUTHORITY (2026-09-11)

- Agent.Space Astra (`gpt-6-astra`) is the sole Build-1 architecture and important-decision authority through `https://api.agent.space/v1` with `AGENT_SPACE_API_KEY`.
- Native/local Sol, external Sol routes and legacy Sol-signed Build-1 orders are forbidden unless the user explicitly changes this rule.
- Luna/Luna-xhigh are execution-only workers. They may run deterministic or bounded state-bound orders in isolated worktrees; they cannot change architecture authority, protected policy or release state.
- Each Astra decision/work order must retain its exact response/model/route telemetry, input scope, repository/base SHA, user-delegation ID and expiry. The key authenticates model calls; it does not spawn subagents.
- Safe independent preparation may run concurrently in path-owned worktrees. Canonical integration, protected validation/re-pin and release acceptance remain single-writer and serialized. Reconcile live owners, leases, checkpoints and exact-head evidence after restart or context compaction.

The sections below are **historical snapshots** retained for provenance. They must not be treated as the current branch, runtime position or next command; live state and the canonical files decide those.

## HISTORICAL RELEASE-CANDIDATE STATE (pre-Build-1 integration)

- Repository: `llankylad9696/wassup-doc`
- Hardening branch: `openai/full-project-hardening-20260819`
- Base `main` before integration: `eb7275dd4e2afe99bcb67d26197615ddc51fea64`
- The branch contains the full-project hardening/portability release plus final documentation reconciliation. Before integration, always read the branch's live HEAD and require a successful hardening workflow for that exact SHA; never copy a stale SHA from chat or an older handoff.
- `build/audit/production_readiness_registry.json` is the truthfulness boundary: the complete S01-S30 engine is offline-tested, but `fullEpisodeProductionState` remains `NOT_YET_PROVEN` until real production/repeatability evidence satisfies that registry.

## HISTORICAL EP002 COMMITTED POSITION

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

## CURRENT NEXT-WORK RULE

1. Query the live canonical branch/HEAD, gate manifest, cursor, leases and stage journal; never
   copy a branch name, SHA or stage from the historical snapshot below.
2. Run the mandatory resume/cursor reconciliation and read every current
   `contextFiles.requiredNow` entry before dispatching work.
3. Keep independent, path-owned deterministic/Luna preparation and qualification lanes moving in
   isolated worktrees. Integrate only reviewed source changes through the canonical single writer.
4. Run protected validation/re-pin only for the exact committed head and only through the valid
   delegated change-control route. Do not hand-edit runtime evidence or weaken a gate.
5. Resume the smallest current EP002 frontier and continue S16-S30 only from current hash-bound
   evidence. Provider defers pause only dependent work; circuit unchanged failures and reconcile
   when no explicit frontier remains.

## HISTORICAL NEXT EXACT WORK AFTER WORKSTATION INTEGRATION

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

**Current user override (2026-09-03): Grocery Verdict / EP002 is the only real production lane for Build-1 final acceptance.** The final real row requires a complete prospective Grocery Verdict EP002 proof on the exact current protected engine with:

- zero manual state edits;
- zero normal source edits;
- zero unbounded retries;
- zero false completion.

Do not require, seek, or count another real episode/channel/context for final Build-1 acceptance. Generic channel-to-channel and multi-context portability remains a qualification-only obligation exercised through EP901-EP905 synthetic/fixture campaigns and generic ProfilePack/cross-context mechanism tests. Those fixtures never become real production proof.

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
