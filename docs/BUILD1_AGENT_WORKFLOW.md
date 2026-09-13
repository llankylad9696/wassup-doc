# Build-1 agent workflow overlay

This document is the durable Build-1 overlay for generic HyperFrames skills and
agent role files. It does not replace the executable gates or schemas. When a
generic skill says to dispatch a worker, wait, retry, or choose a provider, use
this overlay together with `AGENTS.md`, `CLAUDE.md`, and the current runtime
state.

## Authority and routing

- Agent.Space Astra (`gpt-6-astra`) is the sole Build-1 architecture and
  important-decision authority under the user's active delegation. Use the
  official Responses endpoint `https://api.agent.space/v1` with
  `AGENT_SPACE_API_KEY`; discover `/v1/models` before a new route is used.
- A non-deterministic Build-1 work order is valid only when it records Astra's
  current response identity and route telemetry, the exact repository/commit,
  exact inputs, the user delegation ID and expiry, a bounded purpose, and an
  allowlist of writable paths.
- Luna/Luna-xhigh are execution workers. They implement a current Astra order
  and return evidence; they do not redesign the architecture, change gates,
  widen scope, or authorize another worker.
- The production episode and Phase-3.5 bridges dispatch non-deterministic
  Build-1 worker orders through the client-native Agent.Space Responses lane.
  They perform live `/v1/models` discovery, require the exact returned model ID
  and `openai.responses`, issue one bounded request with retries disabled, and
  record redacted request/model/usage telemetry. `gpt-5.6-luna-xhigh` is not
  inferred when discovery does not advertise that exact ID.
- Native/local Sol, legacy Sol orders, and an unqualified external gateway are
  not Build-1 authorities. Claude, DeepSeek, GLM, Terra, or another discovered
  model may provide secondary advice only for a purpose explicitly bounded by
  Astra; advice never silently becomes authority.

## Work selection and wall-clock policy

1. Run deterministic/local checks and state reconciliation first. Do not spend
   a model call on work the repository can decide deterministically.
2. Keep every safe, independent ready lane moving: qualification contexts,
   downstream UI/host-start preparation, diagnostics, and isolated episode
   lanes may run concurrently when their evidence contracts do not depend on an
   unresolved boundary.
3. A provider defer, quota error, or transport failure pauses only its dependent
   work. Persist the typed condition and wake criterion, then continue the
   independent queue. Never add a process-wide sleep or repeat an unchanged
   request.
4. Measure productive work, provider wait, blocked time, and idle time. When a
   lane produces no new evidence, circuit it and choose the next independent
   action instead of entering an engineering loop.
5. Do not install roadmap architecture (for example, a second orchestrator,
   local vector/VLM stack, or adaptive director) without the measured canary and
   adoption gate named by the migration documents.

For fast non-mutating diagnosis, use `node build/tools/operator_control.mjs snapshot`
and the current cursor/`build/STAGE_STATUS.md`; these outrank stale journal prose.
An empty expected job directory is the typed `job-record-unreadable` condition and
must be reconciled before recovery. Do not rerun S04 while the admitted real EP002
script/audio pair and supervisor inputs are absent.

## Safe parallelism and the writer boundary

- Each independent source or episode lane gets its own branch/worktree, exact
  base SHA, input identity, output allowlist, and expiry. A lane must not write
  another lane's files, shared Git metadata, canonical runtime state, or
  protected manifests.
- Workers may write only their owned source/evidence packet. Generic frame-worker
  files that say “shared project” are interpreted as path ownership, not a
  license for concurrent writes to shared state.
- The canonical Build-1 checkout has one writer. Integration, protected
  validation/re-pin, acceptance, and release evidence are serialized at the
  current exact head. Review a lane's diff and tests before cherry-picking it;
  do not copy runtime evidence or hand-edit manifests to manufacture progress.
- Waiting means verifying the expected artifact and its current hash/run
  identity on disk. A child notification alone is not proof. If an artifact is
  missing, inspect the failure and current checkpoint first; do not blindly
  redispatch an unchanged order.

## Gates and evidence

- Preserve fail-closed semantics. A green fixture or CI result proves a
  contract, not a complete real S01-S30 episode. Promotion is determined by
  `build/audit/production_readiness_registry.json` and current exact-head
  evidence.
- Runtime state (`PIPELINE_STATE.md`, cursor, stage journal, leases, manifests,
  review attestations, and delivery evidence) outranks old notes, filenames,
  and chat summaries. Resume the smallest idempotent unit whose identity still
  matches after a restart or compaction.
- Fix the owning producer when a gate fails. Do not weaken validators, turn a
  transport defer into a semantic miss, or claim completion from intent alone.
- Protected baseline re-pin is development change control only. It requires a
  genuinely changed, clean committed protected baseline and the user's durable
  delegation; it does not authorize terminal recovery, media egress, or normal
  production approval.

## Restart and compaction handoff

After a Codex restart, context compaction, or agent handoff, reconcile live
owners, checkpoints, leases, work orders, provider state, and exact Git HEAD in
the mandatory startup order before dispatching anything. Close finished lanes,
replace only missing/expired owners, and preserve valid evidence. “Work all
night” means the persistent supervisor and already-authorized lanes continue
while the host/process is alive; it does not justify an unbounded retry loop or
unsafe work after a required user-only gate.

## Scope of generic installed skills

`.agents/skills/` is a tool-managed installation and is intentionally ignored
by Git. Its generic workflow text remains useful for HyperFrames composition,
but this tracked overlay is the Build-1-specific authority for routing,
parallelism, evidence, and integration. Do not edit or force-track the whole
installed skill tree; update this overlay and the tracked project contracts
when Build-1 policy changes.
