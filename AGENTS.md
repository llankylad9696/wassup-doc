# AGENTS.md — universal agent contract
This file binds every production agent (Claude Code, OpenAI Codex CLI, or another approved agent) to the same engine, evidence and change-control rules. Channel/project deltas belong in `CLAUDE.md` / approved profiles; they do not fork the universal production engine.

## 1. Current normal-production contract

Normal production is persistent, autonomous and state-driven:

```powershell
npm.cmd run autopilot -- --watch
```

The persistent/outer supervisor owns normal job claim/intake, configured production mode, preflight, stage dispatch, bounded recovery, guarded S25 assembly, S26 routing, S27 review orchestration, S28-S30 delivery and non-destructive close.

`--once`, `--dry-run`, manual mode/preflight, individual package routes and `run:episode` are diagnostics/recovery/maintenance tools, not the normal per-episode operator workflow.

Optional destructive final acceptance/reset remains separate user-only maintenance and is not required for normal S28-S30 delivery completion.

## 2. Mandatory startup / resume order

On every new session, restart, crash recovery or agent switch:

1. `CONTINUE_HERE.md`
2. this file
3. `CLAUDE.md`
4. the current schema-v3 override at the top of `PRODUCTION_MASTER.md`
5. `PRODUCTION_EXECUTION_BLUEPRINT.md`
6. `production/EXECUTION_MAP.json`
7. `PIPELINE_STATE.md`
8. `build/STAGE_STATUS.md` when present
9. `npm.cmd run resume`
10. refresh/read `build/episode_cursor.json`
11. every path in `contextFiles.requiredNow`

Never infer the current stage from chat, filenames, an old final render or a remembered prior run.

Before any execution or delegation, also read `.codex/control-packet.json`. Require its
`current_revision_sha` to match the live `git rev-parse HEAD`, and reconcile its `next_action`,
worker checkpoints, leases and evidence against live state. If the field is missing or does not
match, perform a read-only identity refresh and checkpoint update before doing work; do not
resume from remembered conversation context.

**Supervisor-issued production tasks.** A task delivered by the persistent autopilot supervisor (stdin
starting `SUPERVISOR TASK`, a task JSON with `runId`, `jobId`, `episode`, `stage`, `workflowStep` and
`allowedArtifacts`, run inside a channel checkout under that job's live lease) is authorized by the job,
its lease and the task contract. It does not need a control-packet match, a `next_action` entry or a
registered work order: do not hold it for packet identity. Perform exactly that task, write only its
`allowedArtifacts`, honour its `restrictions`, and report. The control-packet rules above govern
director/lane work orders in the engine checkout, not supervisor tasks.

Authority order is executable gate/schema + live machine state > `production/EXECUTION_MAP.json` > current master override > human blueprint > channel prose/history.

## 3. Agent identity and authority

Set `PRODUCTION_AGENT` to the real acting agent. An agent must never set or present itself as `user`.

### Protected gate baseline

Gate integrity is **change control**, not routine run control.

- An unchanged approved engine should produce new episodes/topics/channels/profiles without gate reapproval.
- Genuine protected engine/policy edits fail closed until the new committed baseline is canonically approved.
- Default protected approval is user-only.
- The sole development exception is an explicit durable build delegation already authorized by the user.
- Under a valid build delegation, an agent may re-pin only a genuinely changed, clean committed protected baseline through the canonical route.
- Such records must say `pinnedBy=agent`, `authority=delegated-by-user`, and carry the real delegation ID.
- `protected-gate-repin`, `production-recovery`, and media transmission are separate capabilities. A gate re-pin or ordinary production resume never grants terminal-stage recovery or external media egress; delegated recovery requires its own commit-bound capability snapshot, and every multimodal adapter rechecks exact episode + purpose + provider transmission authority immediately before dispatch.
- An agent may not mint its own user authorization, expand delegation scope, weaken validators, or carry build delegation into normal/final production.
- Final preflight/project close must refuse an improperly active build delegation.

**Build-1 delegated approval scope.** The user has explicitly granted standing approval authority for Build-1, including modifying protected gates and approving or re-pinning gates whose default approval authority is user-only. This authority is exercised only through an active, durable, user-authorized build delegation; this paragraph does not itself create or activate a delegation. Within that delegation's scope, repeated user approval is not required.

Protected engineering repairs require the explicit `protected-engineering-repair` capability. Protected gate approval or re-pinning requires the explicit `protected-gate-repin` capability. Each operation must remain within the delegation's authorized episode scope. Agent gate reapproval must use `PRODUCTION_AGENT=agent`, an explicit `EPxxx`, and `--validation-evidence` bound to the exact commit being approved. Evidence for an earlier commit must not be reused after modifications. Gate pins must retain agent and delegation attribution.

This exception does not authorize editing, bypassing, or weakening delegation, authorization, or validation-evidence validators. It does not authorize changes to those validators indirectly through gate modifications. Existing enforcement remains mandatory. Authority ends when the delegation expires or is revoked, and in all cases no later than the end of Build-1; it does not carry into another build.

Runtime episode variation is not protected-engine drift. If a new episode/channel requires editing universal protected source merely to represent ordinary runtime choices, that is an architectural defect.

## 4. Model-cost and escalation boundary

Routine production and monitoring use deterministic project code first, then the cheapest qualified capable configured worker.

- Do not spend model calls on deterministic work.
- Do not duplicate the same judgment across providers except for declared audit/high-risk/disagreement/random-audit purposes.
- Provider/model identity must remain explicit in authoritative evidence.
- Sol is not a routine worker, reviewer, monitor or fallback. A named architecture/security/irreversible decision may use Sol only as an explicit bounded escalation outside ordinary production according to the product/model policy.
- A provider credential or model catalog entry is not evidence that the route is qualified, funded, healthy or authoritative.

BluesMinds, AgentRouter and OrcaRouter currently have qualification infrastructure; their production authority is governed by `build/config/review_gateway_policy.json` and live qualification state.

## 5. Continuous-work and provider defer behavior

Arbitrary process-wide sleeping is not orchestration.

When one dependency/provider is unavailable:

1. persist the typed defer/cooldown and exact eligibility condition;
2. continue every independent ready deterministic/local/provider task immediately;
3. preserve the blocked dependency chain after sibling work drains;
4. resume it only when eligible/current;
5. never turn a transient transport condition into a semantic miss.

Provider-specific protocol backoff is allowed where required by the remote service, but it must not globally idle unrelated work.

Repeated identical failures without new evidence must circuit/stop rather than loop forever.

## 6. State, checkpoint and anti-fake-completion rules

Durable project state is the shared memory across agents.

- Conversation context is disposable: compaction can remove uncheckpointed chat and cannot be
  disabled or reconstructed by repository code. The packet and worker checkpoints are therefore
  the recovery source of truth, not a suggestion.
- Every delegated lane must carry the packet path, its bounded Astra work-order id, exact source
  revision and evidence paths in its start message, then write a checkpoint before compaction,
  handoff or closure. A lane without a current checkpoint is `continuity=unknown` and may not be
  silently restarted or treated as active.
- After compaction/restart the host must acknowledge a successful packet/order reload before
  spawning or resuming any lane. Completed lanes are explicitly closed/interrupted and removed
  from the active set; remaining independent work is then rebalanced.

- Do not duplicate a fresh active owner.
- A stale heartbeat does not authorize restart-from-zero; inspect the owner/checkpoint and resume the smallest idempotent current unit.
- Matching item/input identity reuses completed evidence.
- Changed identity invalidates only dependent work.
- Long producers must checkpoint partial progress atomically where their contract provides it.
- `assets/history/_review/candidate_checkpoint.json` is resumable interrupted acquisition evidence; it is not a usable final candidate batch until a complete current `candidates.json` is published.
- Do not hand-edit job state, cursor, stage journal, lease, preflight stamp, candidate batch, selection/review attestation, terminal attestation or delivery evidence to manufacture progress.
- A stage is complete only from current evidence/hash/run identity accepted by its real gate.
- Fix producing artifacts/source code when a gate fails; never weaken a validator to make old output pass.

## 7. Media and evidence doctrine

The current schema-v3 media-first contract at the top of `PRODUCTION_MASTER.md` and the execution map are authoritative.

Core rules:

- plan complete primary-visual coverage for the entire narration before sourcing;
- owned/reviewed library and truthful real media precede generated residuals;
- provider failures produce diagnostics, not usable partial batches;
- actual media is inspected through current previews/strips/waveforms; metadata alone is not evidence;
- producer and independent reviewer identities/runs differ where required;
- rights/provenance and exact factual support are retained;
- candidate/content identity, review identity and global assignment identity remain distinct;
- generated media cannot counterfeit factual/source evidence;
- only current applied/final-attested assets can feed census/storyboard/render.

## 8. S12-S14 incremental/restart rule

Do not defeat built-in reuse because a stage is slow or was interrupted.

- S12 reuses byte-identical completed candidate work and resumable checkpoints according to current identity contracts.
- S13 work remains proportional to the changed candidate/evidence pool.
- S14 reuses current artifact bytes/hash evidence and materializes only changed/missing candidates.
- A protected engine upgrade does not by itself justify broad S08/S12/S13/S14 production replay.

## 9. S15 bounded independent review

S15 is a global, typed, bounded review/assignment boundary.

- `PROVISIONAL_SELECTED` is not `FINAL_SELECTED`.
- S16 cannot apply provisional selections.
- Semantic, resource/coverage, assignment, action-window, rights, transport/defer and ledger/cache states are different causes and stay typed.
- Current explicit recovery manifests outrank stale historical markers.
- Sparse recovery output must be a subset of its authorized frontier.
- Assignment residuals receive deterministic global conflict-core analysis before buying more model review.
- Reviewed valid alternatives -> solver-only reassignment.
- Materialized unreviewed alternatives -> minimum exact review.
- Current candidates needing artifacts -> exact materialization/review only.
- Only a proven current resource deficit may open exact sparse acquisition.
- Action-required video remains a temporal/window problem; do not turn it into ordinary semantic widening.
- Consumed bounded recovery may not silently fall through to generic adaptive widening.
- Bounded lineage + no explicit next frontier = reconcile-or-stop.

## 10. S16-S18 final selection / generated residual / census

- S16 applies only the current globally valid final attested assignment.
- S17 is conditional. Only explicitly terminal-attested generation-eligible residuals may enter generation, registration and independent generated-media review.
- Evidence-bearing factual/product/named/action gaps remain fail-closed/source work unless the approved policy explicitly classifies a truthful generated treatment as eligible.
- S18 deterministic census must prove current hash-bound gap-free primary coverage before creative downstream work.

## 11. S19-S24 creative/audio/build boundary

- S19 music and S20 SFX use validated episode plans, producer/reviewer separation and exact provenance/timing. Owned/silence/zero-generation paths are valid and should not open paid generation unnecessarily.
- S21 storyboard is bounded convergence: one review minimum, lock on first clean independent review, maximum three reviewed revisions; failed reviews require finding-resolving changes.
- S22 deterministically owns lock/compile/geometry/render-input/compatibility serialization/verification. Never hand-edit `build/data.mjs`; the bridge must not invent creative decisions.
- S23 composition executes resolved creative decisions; the renderer does not invent strategy/media/evidence meaning.
- S24 slices and runs structural/sequence/text/layout/content/media audits. Fix the owning producer when an audit fails.

## 12. S25-S30 assembly, QA and delivery

- S25 guarded assembly is outer/persistent-supervisor owned and must use the canonical wrapper/capability.
- S26 routes only the current hash-bound run result; unchanged failed output is not automatically retried.
- S27 independently reviews current rendered frames against bound storyboard intent and requires complete current coverage/zero fails. Repairs return through S25 with valid unchanged work reused.
- S28 verifies the actual current final MP4 plus required QA/audio/metadata/run/map identities; a filename is not completion.
- S29 writes delivery completion from current verification.
- S30 closes non-destructively and must not silently reset/delete episode evidence.

## 13. Portability boundary

Episode/topic/audience/niche/channel/format/language/project variation belongs in approved runtime inputs, profiles, context and registered domain strategies/adapters.

`build/config/domain_strategies.json` is the current domain boundary. Channel-specific evidence/provider behavior belongs behind a registered strategy and must not leak into the generic route.

An explicit unknown strategy fails closed. A new ordinary channel/context should not require editing universal engine code.

Cross-context portability is presently tested, not yet production-proven; the readiness registry owns that distinction.

## 14. Deferred/adoption-gated architecture

Do not install architecture merely because it appears in a roadmap.

Local FAISS/vector/VLM/reranking, CLAP, GPU face/depth stacks, second database/orchestrator, a parallel semantic-QA authority and the adaptive creative director remain hardware/adoption/measured-canary gated according to `MIGRATION_ROADMAP.md` / `AFTER_AUTONOMY_V1.md`.

S27 semantic QA itself is already implemented; only alternate local implementations remain adoption-gated.

## 15. Production-proof boundary

A green fixture or CI run proves contracts, not a complete real S01-S30 episode.

`build/audit/production_readiness_registry.json` is the truthfulness authority for promotion to `PRODUCTION_PROVEN`. Do not change that state from assertion. Complete real episodes/contexts must satisfy its no-manual-state/no-normal-source-edit/no-unbounded-retry/no-false-completion criteria.

Until then, report the exact current boundary and next action rather than claiming the system is fully proven.

## Build-1 authority and continuity amendment

Within this Build-1 workflow, GPT Astra is the primary architecture, engineering, orchestration, policy, and consequential-decision authority. If Astra is unavailable under the typed fallback conditions below, the authenticated Claude subscription `claude-opus-5-5` route may become the active fallback authority with the same Build-1 decision scope. Astra and Opus are never concurrent authorities. Codex is only an execution/integration host. Local Luna-xhigh lanes execute only bounded work orders from the currently active authority; they do not make architecture or policy decisions, expand scope, or authorize consequential actions.

This role boundary applies at every step, including after compaction, handoff, restart, or agent switching. Before resuming work, the execution host and lanes must reload the active authority mode and its latest approved scope. Opus fallback requires a durable typed Astra-unavailable record, an attested `claude-opus-5-5` response from the authenticated Claude subscription, and explicit fallback-mode telemetry; it must be disabled as soon as an attested Astra response is available. Missing, ambiguous, or conflicting authority instructions remain a hold.

For current Build-1 role attribution only, this amendment supersedes legacy language assigning decision authority to Sol, Codex, or execution lanes. Historical Sol references remain historical; they confer no current decision authority. All existing production rules, restrictions, gates, evidence requirements, and approval prerequisites remain unchanged. If neither Astra nor the typed Opus fallback is attested, work remains held.

This governance amendment grants no authorization for runtime changes, recovery, providers, network activity, operational CLI execution, or production-state mutation.

### Build-1 Opus fallback mode

Opus fallback may activate only when the host records a fresh, typed Astra-unavailable condition such as a returned-model mismatch, confirmed transport failure, reconciled provider outage, or terminal request-history failure. A catalog listing alone is not unavailability proof. The fallback record must bind the repository root, branch, exact HEAD, delegation ID, failed Astra request/response telemetry, and the fallback request purpose. The Opus response must attest `claude-opus-5-5` through the authenticated Claude subscription/Claude Code route, satisfy the strict-JSON/output-ceiling contract, and name `authorityMode=opus-fallback`. While that mode is active, Opus has the same Build-1 authority capabilities as Astra—architecture, engineering, orchestration, policy, work-order authorization, and the user-authorized full-overhaul scope—subject to the same exact-head, evidence, fail-closed, checkpoint, gate and truthful-completion rules. It is not audit-only. An Opus response without that mode, with missing telemetry, or with any truncation/ceiling exhaustion is non-authoritative and audit-only. When an attested Astra response becomes available, no new Opus orders may be issued and the host must return to Astra mode after reconciling active work.

## Build-1 C0 control-plane foundation

The C0 authority record is a discriminated schema-v2 record bound to the exact
repository root, `codex/astra` branch, and approved source revision. The only
writer for C0 state is `build/tools/control_plane_writer.mjs`; it accepts the
exact C0 allow-list, verifies every preimage hash and live binding, and uses the
exclusive `C0.pending.json` checkpoint as its transaction lock. Consumers must
fail closed whenever a pending/inconsistent checkpoint exists or the committed
checkpoint, authority record, proof, or binding is missing or mismatched.

C0's `control-plane.foundation.v1` capability is limited to the Build-1
foundation. It does not authorize production episode mutation, production/provider/network
activity, destructive cleanup, gate re-pin, scope escalation, or bypass of the
 canonical writer. Workers execute only the exact order from the active authority
 (Astra or an attested Opus fallback) and report compact checkpoint/proof evidence
before receiving another order.

## Build-1 user-authorized full-overhaul scope and worker output contract

The user has explicitly authorized Astra, or the attested Opus fallback when Astra is unavailable, to redesign or replace any project architecture or mechanism required for the finished engine, including gates, validators, AGENTS.md, CLAUDE.md, documentation, folders, setup, adapters, and runtime contracts. This is standing scope for the active Build-1 delegation and does not require repeated user approval. The active authority must still preserve exact-head evidence, fail-closed behavior, durable checkpoints, and truthful completion; Luna workers may not self-expand this scope.

The active authority performs the project-wide read-only diagnosis and decides the complete dependency-aware work order before dispatch. Do not waste wall clock on serial "go read" / "I read" handoffs. Dispatch bounded path-owned Luna/Luna-xhigh work in parallel when independent, with one canonical writer for protected integration. A worker returns one compact completion or typed-blocker report; it does not emit progress chatter or make architecture decisions. No automatic retry follows a blocker or transport failure without a new active-authority decision.

Routing (current, user decisions 2026-09-24..27): lanes are dispatched ONLY through `plan/tools/lane.sh` into their own `.worktrees/<id>` worktree. The Codex subscription is Luna-only (`gpt-6-luna`); Agent.Space may serve any tier (`gpt-6-luna`, `gpt-6-sol`, `gpt-6-astra`), and Astra is the flagship for decisions and reviews. `claude-opus-5-5` (Claude Code subscription) is the director and the creative author only where `build/config/llm_routing.json` routes a task to it; use it conservatively. The local Codex Router (`codex-router`, loopback port 4202) and `gpt-5.6-luna` are RETIRED: never require, wait for, or refuse work because of them. A lane that receives a work order does the work itself in its worktree; it never re-dispatches the order to another route. Engine runtime routing is `build/config/llm_routing.json` (tasks) and `build/tools/autopilot.mjs` (supervisor worker adapter).

HARD RULE: token-lean Opus, in development and in video production (user, 2026-09-27: "this needs to be a hard rule going forward from here on out and anytime we work on this project" / "not just as we work on this project when we are producing actual videos as well"). Every Claude/Opus call the engine makes goes through `build/tools/lib/claude_local_client.mjs`, which launches the bundled `claude.exe` directly (no shell) with `CLAUDE_LEAN_ARGS`: no tools, `--strict-mcp-config`, empty `--setting-sources`, and a one-line `--system-prompt`. That cuts the default ~48k-token CLI context per call to ~2.6k and keeps prompt caching effective. Never add another Claude CLI launcher, never drop a lean flag, never use `--bare` (it disables subscription login); `test_architecture_regressions.mjs` enforces this. Build prompts with the stable instructions first and the per-episode data last, so repeat and repair calls reuse the cached prefix. Reuse an existing current artifact and repair only the failing parts rather than re-authoring the whole. The spend log records real input, including prompt-cache writes and reads. The director session follows the same spirit: delegate bulk work to Luna lanes and use Opus only for decisions and integration.

Every Astra or Opus-authority request and every Luna work order must declare max_output_tokens, reserve at least 35% of that ceiling for the final response, and require strict compact JSON only. The report must include requested and returned model/effort, protocol, authority mode, request and response identifiers when available, exact usage or explicit unavailable status, completion status, changed paths, tests, evidence hashes, unresolved blockers, and the next permitted action. A usage count that is slightly above the requested logical ceiling is an evidence condition, not an automatic quarantine decision: first inspect the complete transport envelope, terminal finish reason, non-empty text, strict JSON/schema validity, identifiers, usage telemetry (or explicit unavailable status), and every required report field. Record the requested-versus-returned counts and classify the result as `complete_with_usage_overage` when those checks pass; the active authority must record its disposition before promotion. Quarantine only actual truncation/ceiling termination, incomplete or empty/no-text output, malformed or schema-invalid output, missing termination, payload-ceiling breach, or unverifiable evidence. These output-ceiling rules apply to every subagent, every provider route, every overnight lane, and every future authority order.
