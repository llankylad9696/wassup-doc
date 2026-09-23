# Grocery Verdict — entry point

The one-page entry point for Claude and Codex, for both a new episode and a resume.
Claude and Codex use the same EP-numbered commands, gates, evidence, and resume state.
No agent-specific production branch exists.

Substitute the real episode id for `<EPxxx>` throughout. Never copy a literal episode
number out of this file — `build/tools/CLAUDE.md` bans hardcoded episode ids, and
`test_execution_blueprint.mjs` scans for them.

## Normal production entry

Normal new-job intake and resume are owned by the persistent supervisor. Jobs enter through the production inbox; the supervisor claims them, allocates the episode, prepares inputs, establishes the configured mode, runs preflight, and drives the recorded lifecycle through S30.

```powershell
npm.cmd run autopilot -- --watch
```

`--once` and `--dry-run` are diagnostic/testing modes. The manual commands in the legacy section below are engineering/recovery diagnostics, not normal per-project lifecycle instructions.

## Agent.Space Astra project authority

For Build-1, Agent.Space `gpt-6-astra` is the primary architect, coordinator, and final
decision-maker. If Astra is unavailable under the typed fallback conditions in `AGENTS.md`,
authenticated Claude subscription `claude-opus-5-5` may become the active fallback authority with the same
Build-1 authority capabilities and full-overhaul scope. Astra and Opus are never concurrent authorities. The active authority
mode and scope are durable evidence, not chat state.

The local Codex execution host is configured separately through the existing `codex-router`
provider as `gpt-5.6-luna` with `xhigh` effort. A fresh Codex session must load and verify those
defaults; an already-running session must not be assumed to have adopted an edited config. This
When Astra is available, it remains the decision-maker through its verified Agent.Space Responses
route. Opus fallback requires a typed Astra-unavailable record and an attested Claude Code subscription
response before it can authorize work. Direct route probes accept high, xhigh and max reasoning effort;
ultra is rejected. max is the highest currently accepted effort: use it for consequential
architecture decisions and xhigh for bounded latency-sensitive decisions. The catalog still
omits an effort enumeration, so each Astra call must log requested/returned effort, response id,
status and reasoning-token telemetry and must not silently downgrade.

Codex is the execution and integration host: it performs work orders from the currently active
attested authority, preserves
exact revision/evidence, and keeps canonical integration, protected validation, and release
operations single-writer. Luna/Luna-xhigh lanes are bounded, path-owned workers in isolated
scope; they may investigate, implement, test, or audit, but they do not replace the active
judgment or concurrently write the canonical checkout.

Hard routing invariant: Agent.Space authority calls may use `gpt-6-astra` Responses only. Authenticated
Claude Code subscription calls may use `claude-opus-5-5` only in the typed Opus-fallback mode. Luna and
Luna-xhigh execution are local Codex work only, pinned to the loopback `codex-router` adapter; an
Agent.Space Luna record is a rejected routing-policy violation, not valid worker evidence. The
checked-in routing contract and local adapter guard must be reloaded after compaction, restart,
handoff, or agent switching.

### Compaction continuity contract

Conversation history is disposable and host compaction cannot be disabled by repository code.
Before any work after compaction, restart, handoff or lane reassignment, read .codex/control-packet.json
and this entry point, verify current_revision_sha equals live git rev-parse HEAD, and reconcile
the Astra next action, worker checkpoints, owners, leases and evidence. Every lane start message
must include the packet path, bounded work-order id, exact revision and evidence paths. Every lane
must checkpoint changed files, tests/results, unresolved failures and next permitted action before
close or compaction; missing or conflicting records mean continuity is unknown and work must stop
for Astra direction. This preserves recoverable project context but cannot recover uncheckpointed chat.

When a lane closes, record its exact result, revision, and evidence; close/interrupt the finished
worker; reconcile owners, leases, and worktrees; then dispatch the next distinct safe lane when
meaningful work remains. Do not duplicate active ownership or create busywork. Provider/model
discovery is not authority or episode transmission approval; each work order still requires the
applicable qualification, capability, and scoped authorization checks.

CapCut MCP and ChatCut are deferred, non-blocking optional post-export integrations, not S01-S30
dependencies; see `docs/ASTRA_DECISION_DEC-ASTRA-001.md` for the decision and source links.

## Legacy manual diagnostic/recovery routes

1. Read `AGENTS.md`, `PRODUCTION_MASTER.md`, `PIPELINE_STATE.md`, then
   `build/STAGE_STATUS.md` when present.
2. Put the final narration MP3 and the final, placeholder-free script anywhere accessible
   to this machine.
3. Stage both inputs:

   ```powershell
   npm.cmd run prepare:episode -- <EPxxx> --audio "C:\path\voice.mp3" --script "C:\path\script.md"
   ```

4. In the user's interactive terminal, declare the selected mode. For the shared
   Claude/Codex path:

   ```powershell
   # Human-only diagnostic example; agents must use their real acting identity.
   $env:PRODUCTION_AGENT='human-operator'; npm.cmd run mode -- claude+codex --episode <EPxxx>
   ```

5. Run `npm.cmd run preflight`, then continue the media-first pipeline from its next
   recorded stage. Every meaningful stage writes durable state.
6. The outer supervisor launches guarded assembly only through:

   ```powershell
   npm.cmd run run:episode -- <EPxxx>
   ```

## Simple interface, strict internals

The user supplies two files. The agent handles AssemblyAI transcription, script-package
completion, evidence-first media planning, owned-library and provider search, independent
visual review, storyboard revision and lock, HyperFrames authoring, audits, and delivery
preparation.

Ordinary review stages are autonomous. The intentional user boundaries are enumerated in
`build/audit/DOCTRINE_CONFLICTS.md` §B — do not restate a count here, because every prose
copy of that count has drifted at least once.

Never put credentials in Markdown, prompts, manifests, or committed JSON.

## Resuming — mandatory startup sequence

1. Set `PRODUCTION_AGENT` to the current agent name.
2. Read, in order:
   - `AGENTS.md`
   - `CLAUDE.md`
   - the current schema-v3 section at the top of `PRODUCTION_MASTER.md`
   - `PRODUCTION_EXECUTION_BLUEPRINT.md`
   - `production/EXECUTION_MAP.json`
   - `PIPELINE_STATE.md`
   - `build/STAGE_STATUS.md`
3. Run:

   ```powershell
   npm.cmd run resume
   node build/tools/refresh_episode_cursor.mjs
   ```

4. Read `build/episode_cursor.json`.
5. Read every file listed in its `contextFiles.requiredNow` array.
6. Read `.codex/control-packet.json` when present and reconcile its exact HEAD,
   branch/dirty state, Astra decisions, work-order statuses, worker checkpoints,
   evidence references, and `next_action` with live state.
7. If its stage has a fresh heartbeat, do not duplicate it. Monitor its item cursor.
8. If interrupted, resume the exact command in `stage.exactCommand` using the smallest
   incomplete item scope.
9. If no stage is active, execute only the first incomplete stage identified by the cursor and
   `PIPELINE_STATE.md`.
10. Refresh the cursor before and after every stage.
11. Update and commit `PIPELINE_STATE.md` at verified milestones so the other agent needs no
   private chat context.

Before compaction, handoff, restart, or lane closure, write a bounded result/checkpoint to
`.codex/control-packet.json` (or the current durable handoff record): work-order id and owner,
status, exact revision, changed paths, evidence ids/paths, unresolved failure, and next action.
After compaction, reload that packet and re-reconcile; conversational history alone is never
worker context or completion evidence.

### Compaction and worker-context durability

Before the main host or any bounded worker acts after startup, compaction, restart, handoff, or
lane reassignment, reload the control packet and the applicable Astra order, then acknowledge the
recorded scope by reconciling branch/HEAD, owners, leases, and referenced live evidence. At each
bounded milestone and before a planned handoff or lane closure, checkpoint only evidenced task
bounds, completed work, pending work, artifact paths, unresolved failures, and the next permitted
action. Unexpected compaction resumes from the last durable checkpoint; missing or conflicting
records require a stop and Astra decision. A worker may not self-authorize continuation beyond its
recorded bounds. This preserves recoverable project context; it cannot disable host compaction or
recover information that was never checkpointed.

Never infer completion from chat, filenames, or an old final. Evidence hashes, stage records,
review attestations, and the current execution-map transition decide what is complete.

## Build-1 authority and next-step amendment

GPT Astra remains the primary Build-1 architecture, engineering, orchestration, policy, and consequential-decision authority. When the typed Opus-fallback mode is active, authenticated Claude subscription Opus 5.5 has the same Build-1 authority capabilities and full user-authorized overhaul scope until Astra returns; Astra and Opus are never concurrent authorities. Codex is only the execution/integration host; local Luna-xhigh lanes execute bounded orders from the active authority and make no architecture or policy decisions. This boundary must be reloaded and preserved after compaction, handoff, restart, or agent switching. Legacy Sol authority language is superseded only for current role attribution; all existing production rules and approval prerequisites remain in force.

Opus fallback activates only after a fresh typed Astra-unavailable record (for example a returned-model mismatch, terminal transport failure, or reconciled provider outage) binds the repository root, branch, exact HEAD, delegation ID and failed-request telemetry. The fallback response must attest `claude-opus-5-5` through the authenticated Claude Code subscription, declare `authorityMode=opus-fallback`, satisfy the strict-JSON/output-ceiling contract, and stop when an attested Astra response returns. An attested fallback response is a full peer authority for Build-1, not audit-only; only missing-mode, mismatched, truncated, incomplete or ceiling-exhausted Opus output is audit-only.

Live route state on 2026-09-22: the fresh Astra probe requested `gpt-6-astra` but returned
`gpt-5.6-luna` and is therefore non-authoritative; evidence is recorded in
`.codex/overhaul-prep/ASTRA_ROUTE_PROBE_FRESH_20260922_resp_0c05037de327c5ee016ab2586aa54487d1aeb7a80789066b75.json`.
The attested Fable fallback response remains `msg_011CfJHWNfr41HVhHpM5pgND` with
`authorityMode=fable-fallback` at the same exact HEAD, so the updated parity contract is eligible
for fallback use. This does not authorize acceptance-episode, production, deployment, provider egress beyond
the authority call, or bypass of the canonical writer.

Policy-04 is accepted only as a scoped source repair on the supplied L2/L3 PASS evidence. Full CLI persistence, provider, and recovery qualification is not proven. rebuildSafe remains disabled.

The current live cursor remains the acceptance episode at S12 COMPLETED_STALE. Its recorded next operational action remains S12 stale journal binding for assets/history/_review/candidates.json; recording that action does not authorize its execution.

After governance integration, the next authorized work is read-only preparation of an offline qualification plan for CLI persistence and stale-binding behavior. Recovery, providers, operational CLI execution, and production-state mutation require a separate Astra decision.

## Current Astra continuation order (2026-09-16)

The current bounded Astra order supersedes the historical offline-preparation note above while
preserving its safety holds. From candidate `cf54ec9`, run three independent isolated lanes:

## C0 control-plane foundation

Before any further Build-1 lane starts, reload `.codex/control-packet.json`,
verify its current revision against live `git rev-parse HEAD`, and inspect the
schema-v2 authority record plus `.codex/worker-checkpoints/C0.json`. The C0
writer enforces exact paths, preimages, branch/revision binding and exclusive
ownership. If `.codex/worker-checkpoints/C0.pending.json` exists, or the
checkpoint/proof/authority binding is inconsistent, stop and escalate to Astra;
do not replay or repair from conversation context. C0 authority remains
foundation-only and cannot authorize acceptance-episode, provider, production, cleanup or
gate actions.

1. Assemble rooted-reader commit `ec8669ed3b249b896d3df934920a364f0fa38b3e` followed by hygiene
   commit `afa2d0769b52731d5c53179dcded31a550cd5471`; restore locked dependencies and run the
   dependency-complete qualification matrix.
2. Repair the dry-run active-orphan `undefined` result in a separate worktree so it returns the
   typed waiting/repair-required outcome with a missing-job reason, then rerun immutability tests.
3. Compare S18 `COMPLETED_STALE` and `COMPLETED_VALID` against unchanged baseline and candidate
   provenance without forcing a classification.

These lanes are authorized by Astra response `resp_0843140e6c0750fa016aaa6a0d99548197b42768493c8cc5c0`
and recorded in `.codex/control-packet.json` as `ASTRA-AF-ASSEMBLY-20260916`,
`ASTRA-DRYRUN-ORPHAN-20260916`, and `ASTRA-S18-CLASSIFICATION-20260916`. Do not run acceptance-episode or
state-touching resume/reclaim/dry-run commands; canonical `codex/astra` remains the single-writer
frozen checkout. Only Astra may decide candidate promotion after complete evidence and independent
security review.

The latest independent security review found downstream pathname-reopen risks and Astra response
`resp_0051f3fbb0cd7c5b016aaa740e392481959d07d23f873a0e8` authorized three isolated remediation
lanes from reviewed candidate `69c1d1dfd50c7caa1878be07f9f606b57090df75`: manifest hashing without
pathname reopen, race-safe lambda rooted writes plus staged-HTML rooted reads, and reject-only
Windows drive-relative/ADS namespace hardening. Promotion remains held; every lane must checkpoint
exact SHAs/evidence and never run acceptance-episode or mutate canonical `codex/astra`.

Lane H's orphan repair candidate is now `6c084368065e291939233d1fccda7526eae71b78` from
dry-run candidate `24c2da1d`; Astra response `resp_010fe582a44fbc00016aaa6c7d22a08196a8d55af285614d87`
holds acceptance pending combined A->F lineage/digest verification and the full matrix. The
active-orphan result must remain typed `repair-required` with an explicit missing-job reason; do
not accept `undefined`, initialize state in dry-run, or release the acceptance-episode/gate-drift holds.

J, K and L remediation candidates are now complete and conditionally held for final combined review:
manifest immutable-buffer hashing (`1b96af5`), rooted lambda I/O (`2f76b1d`) and Windows namespace
rejection (`9c350416`). Lane M completed the isolated composition at exact HEAD
`c4cd819abdd54e88f72f2ff7dad89cb0a4d38bbd` (tree
`48166c7e69a65af99e34a1e9e4e992a4791b832b`, checkpoint SHA
`B970AD48CC874CA39F5F9FB8B9A988463234158D11B08ABBDAA96031143694E2`) with 31 focused/expanded
tests passing and no dependency drift. Astra decision `ASTRA-M-c4cd819abdd5-01` holds promotion only
for one targeted actual Windows file-symlink creation regression and focused-suite rerun; the missing
test is a validation gap, not a demonstrated defect. A new isolated local Luna-xhigh lane owns that
bounded order. No canonical or acceptance-episode action is authorized.

Lane N completed the bounded symlink regression from M candidate `c4cd819` at commit
`7f7357050b1812b29dd01bd330742581266574e2` (tree `4fb6135e98b77f92157a1aaa1b70313e69641eb4`,
checkpoint SHA `C96B225941C51AF929BD6328F29C071FCBE49A99B413BD3B47382B2752EC32A3`). The Windows host
returned `EPERM`; the test records typed unsupported evidence with assertions rather than skipping, and
the focused rooted-reader/Lambda/architecture/syntax/diff/offline-install checks pass. Astra final
decision `ASTRA-B1-JKL-MN-HOLD-001` says this closes the genuine-attempt/fail-closed check but not the
successful symlink path. The next order is to run the pinned M and N objects unchanged on a Windows
runner permitting file-symlink creation. No canonical or acceptance-episode action is authorized while that capability
is unavailable.

Lane O's read-only capability audit found one disposable `fs.symlink` probe failing with `EPERM`/`-4048`.
The current process is Medium Mandatory and non-admin, has no `SeCreateSymbolicLinkPrivilege`, and the
Developer Mode registry value is absent; `SymlinkEvaluation` settings do not grant creation. The minimum
runner condition is elevated Administrator/`SeCreateSymbolicLinkPrivilege` or Developer Mode plus a fresh
session. No project-side change can supply that capability; keep M+N held until such a runner exists.

A subsequent bounded Astra request asking for a platform-independent fast path returned
`reconciliation_required` (request `9002ddd8-38bf-42a6-9b82-0951d364c396`). It was not resubmitted and
no decision was inferred; the prior Astra hold remains authoritative.

Astra's continuity review (`resp_00e32fc65861eea0016aaa82c97b288195974facc060bfcd95`) confirms that
packet v2/live-HEAD equality and bounded checkpoints are causing normal continuation rather than replay
after compaction. The earlier effort message was caused by `/v1/models` omitting effort enumeration, not
by unsupported Astra effort: direct probes accepted high/xhigh/max and rejected ultra; this review used
`gpt-6-astra` at xhigh with telemetry. Wall-clock waste remains unquantified but is concentrated in
serial rediscovery, the hidden dry-run side effect, missing isolated dependencies and compaction
rediscovery. The next exact action is the symlink-permitting Windows runner for pinned M+N; no ETA,
production-readiness claim or acceptance-episode S30 proof is allowed until that and final review pass.

Lane O completed the bounded read-only audit of the current Windows host's symlink capability and minimum
runner requirement. No registry, permission, source, runtime, provider or network mutation occurred. The
pinned M+N test remains held until a runner that permits actual file-symlink creation is available.

## Permanent Astra overhaul and worker output rules

The user has granted Astra, or the attested Fable fallback when Astra is unavailable, full Build-1 authority to
overhaul architecture, gates, validators, AGENTS.md, CLAUDE.md, docs, folders, setup and mechanisms wherever
required for the finished engine. Luna-xhigh workers remain bounded executors and may not make architecture
decisions or expand scope. The active authority performs the complete
read-only diagnosis before dispatch; independent lanes may run in parallel and workers return one compact
completion or typed-blocker report without serial "go read" chatter.

Every Astra/Luna order must declare `max_output_tokens`, reserve at least 35% response headroom, and require
strict compact JSON with model/effort/request/response/usage telemetry, exact paths/tests/evidence, blockers and
next action. A token-count overage is checked before quarantine: a normally terminated, non-empty, strict-JSON/schema-valid
response with complete telemetry is recorded as `complete_with_usage_overage` with requested-versus-returned counts and
sent to the active authority for disposition. Usage overage alone never triggers quarantine. Actual truncation/ceiling
termination, incomplete/empty/no-text output, malformed/schema-invalid output, missing termination, payload-ceiling
breach, or unverifiable evidence remains non-authoritative and is quarantined. These rules survive compaction through
this file, the control packet and worker checkpoints.

