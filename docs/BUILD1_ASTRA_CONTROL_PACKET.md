# Build-1 Astra Control Packet

This is the durable operating addendum for the active Build-1 goal. It is a control record, not a completion claim.

## Authority and exact state

- Authority: Agent.Space Astra (`gpt-6-astra`); latest successful repair decisions include `gen-1789175178-ltlI6dUFd5PNBkRWrNfN` (S12 refresh/S14 strips) and `resp_06a19f544f116693016aa4a487315487d0be6a9b7a7e0d1681` (S11 draft/verify).
- Canonical branch: `Build-1`; current protected-source head is `c713ddc1c867e92c544b425c85fdb718a4385193` (the qualification-workspace capability propagation fix, descended from protected engine baseline `2c0ded6f9c2e7f4f53a6ad3247a2d153502e910f`). This packet may receive docs-only successors without changing that protected-source identity.
- Protected validation and delegated re-pin at current exact head `3d633e9654eb06d700b3dc4c7203733301f53597`: critical `61/61`, all `171/171` (one policy-skipped live case), stress `85/85`; all 438 protected digests match and `build/runtime/protected_validation_evidence.json` is hash-bound to this SHA with `pinnedBy=agent` under the active delegated build authority. The preceding `f2c404b...` evidence is historical only.
- The authorized source-only `AGENTS.md` alignment commit `2c0ded6...` remains the protected baseline. The later protected-source fix `c713ddc...` has a fresh Astra max decision and focused/architecture regressions passing; its exact-head protected validation and delegated re-pin remain pending after the first attempt exceeded its bounded wall-clock window and was stopped.
- Synthetic qualification: the latest EP901 campaign completed S01-S14, S16 and S18, then stopped fail-closed at S15 with three semantic absence-evidence gaps, one temporal-cache provenance gap, and two conflict-directed pairs materialized across two generations (three unresolved beats/six typed quality gaps). S17 and S19-S30 are not proven. The retained receipt is immutable and the cleaned worktree is not resumable.
- EP901 repair: Astra-authorized isolated boundary `D:\WassupDoc-Build1-qualification\EP901-repair-001` completed S10-S14 with current EP901 plan/candidate/shortlist/preflight bindings and 15 materialized strips. Its cleaned job/frontier/dispatch state is not resumable by current S15 tooling, so it is an evidence snapshot rather than a live S15 job. The original failure receipt remains immutable and all repair outputs are external to the canonical checkout; a fresh Astra-authorized exact-head S15 workspace is required.
- EP902 qualification fixture: the canonical S03 preflight has current `COMPLETED_VALID` evidence, but no current qualification seed is accepted; `build/intake/EP902.json` must not be fabricated.
- Real EP002: no current S01-S30 completion exists. A real intake requires explicit operator audio and script paths before `prepare:episode` can run.
- EP902 S04 diagnosis (Astra-verified): the recorded intake command omitted required `--audio` and `--script` flags; no `build/intake/EP902.json` or `current_input_binding.json` exists, and `scripts/EP902` has no accepted script file. This is an input-contract hold, not a provider retry condition. Do not replay S04 until a genuine script and authorized matching audio are available and hash-bound through normal intake machinery.
- Latest Astra completion forecast (Agent.Space response `resp_08fdea1210d2f16f016aa50bab1db487d0be796c2b01bb4bfb`, request `246fa264-f35d-409c-bde6-2772e447109d`, 2026-09-12): measured from valid intake availability, best case `12-20 hours` (low confidence), likely `24-48 hours` (low-moderate confidence), risk-adjusted `48-96 hours` (low confidence). Add any input-wait time; re-estimate after accepted intake and the first fresh S15 dispatch.
- Astra effort verification (Agent.Space live probes, 2026-09-12): model discovery reports `gpt-6-astra` with the `openai.responses` protocol. An explicit `reasoning.effort=xhigh` request returned HTTP 200 with response metadata `effort=xhigh`; `reasoning.effort=max` also returned HTTP 200 with `effort=max`; `reasoning.effort=ultra` returned HTTP 400 as unsupported. Therefore `max` is the highest supported Astra effort. The earlier direct consultations that omitted `reasoning` defaulted to `medium`; they remain valid advisory evidence but must not be represented as max-effort decisions. All future consequential Astra architecture calls must pass an explicit `reasoning` override (use `max`); routine bounded work stays deterministic or uses the cheapest qualified worker.
- Fresh deterministic gate reconciliation before `c713ddc` (2026-09-12): `build1_goal_completion_gate.mjs` was `INCOMPLETE` at exact HEAD `3d633e9...`; `protected-engine-current` was true and the first unmet row was `ep901-ep905-restart-fault-concurrency`. Re-run after the pending re-pin; remaining rows are evidence gaps (phase1/five-context, hosted, real EP002, UI/host-start, Archive Atlas, CTR-AVD), not permission to weaken validators or replay unchanged failures.
- Agent.Space secondary model catalog (live `/v1/models`, 2026-09-12): `claude-fable-5` (`anthropic.messages`, text), `claude-fable-5-1` (`anthropic.messages`, text+image), `claude-opus-5` (`anthropic.messages`, text), `claude-sonnet-5` (`anthropic.messages`, text), `kimi-k3` (`anthropic.messages` and `openai.responses`, text), and `grok-4.6` (`anthropic.messages` and `openai.responses`, text) are visible catalog entries. They are secondary/advisory routes only until an exact capability/transport/qualification record exists; Astra remains the sole architecture authority. Any protected allowlist change requires a separate Astra `max` decision, source-only commit, exact-head validation, and delegated re-pin.

## Agent.Space integration truth and operating pattern

- Official Agent.Space guidance (verified 2026-09-12) is: keep a dedicated server-side key, discover the live `/v1/models` catalog, select an exact model whose `protocols` entry matches the client, send one small verification request, then reconcile Request History and funding before sustained traffic. The OpenAI Responses shape uses `https://api.agent.space/v1`; the Anthropic Messages shape uses `https://api.agent.space`; SDK retries should be disabled (`maxRetries: 0`). A catalog row is availability evidence only, not qualification or authority.
- Live route proof for this build: `/v1/models` returned `gpt-6-astra` with `openai.responses` (HTTP 200, request `d4840103-6117-4fbc-8567-f41b83aeb20c`); a current high-effort sentinel returned HTTP 200 in 4.6 seconds (request `d2068471-e83a-45cf-907d-78350bb87acf`, exact `ASTRA_SMALL_OK`). A 23,260-byte bounded repository-context consultation at `high` returned HTTP 200 in 61.8 seconds (request `0964cc97-1399-45e7-b665-a045b1804851`). A separate 25,964-byte `max` consultation hit its explicit 180-second deadline without headers; this is a latency/defer signal, not evidence of model unavailability. The canonical environment name is `AGENT_SPACE_API_KEY`; the existing loader must never print or commit the secret. The prior workspace alias `AGENT.SPACE_KEY` is accepted only as a local migration input when constructing an authority record, not as a committed credential.
- Agent.Space separates the model from the execution harness. Astra supplies reasoning; the local Codex supervisor/workspace supplies filesystem, process, lease, and verification authority. Therefore Astra is the Build-1 decision maker, while local execution is expected and is not an accidental second architect. No direct Astra filesystem/tool bridge is currently demonstrated by the API calls made for this build.
- The minimum truthful bridge is an exact-head work-order envelope: objective and bounded purpose; repository/worktree identity and base SHA/tree hash; exact input hashes; allowed writable paths and prohibited paths; acceptance checks; stop/expiry conditions; active user delegation ID; selected Astra model/effort; route/protocol; request/response IDs and complete telemetry. The executor validates the envelope before dispatching a Luna/Luna-xhigh lane, records the result and changed-file/evidence hashes, and returns those records to Astra. A lane cannot merge, widen scope, re-pin gates, or authorize another worker.
- Large bounded prompts are supported by the catalog capacity (Astra advertises a 1.05M context window and 128K maximum output), but this does not mean one giant request is the fastest or safest integration. Astra's current operating recommendation is a 2,000-4,000-token target, an 8,000-token or 48-KiB admission ceiling (whichever binds), at most 1,200 words of visible decision output, one deadline covering dispatch through parse, and no automatic replay after timeout. Persist `DEFERRED_DEADLINE` with remote outcome `UNKNOWN`, reconcile late output/request history, and split independent questions into checkpointed work orders. The current high probe supports this pattern; the max probe shows why max belongs on rare consequential decisions rather than the critical path.
- Astra’s high-value use is architecture, cross-file diagnosis, prioritization, and final evidence decisions. Deterministic checks and repetitive bounded work stay local/model-free; secondary Fable/Claude/Kimi/Grok routes are used only for a distinct, Astra-bounded advisory or worker purpose after protocol/health/qualification evidence. Do not add a second orchestrator or route around the exact-head single-writer boundary.
- Astra cleanup decision (Agent.Space request `9954273a-d8bb-4d0e-9cf2-a590d97b745c`, 2026-09-12): retain all branches, detached snapshots, qualification outputs, runtime receipts, leases and referenced worktrees by default. Only stale worktree-registration metadata may be pruned after the directory is conclusively absent, no runtime/recovery reference exists, no active owner can use it, and a serialized per-item inventory plus canonical-writer approval exists. No branch deletion, reflog/object cleanup, detached-snapshot deletion, or qualification-directory deletion is currently justified. The two disposable validation roots created by stopped attempts were removed and are not part of retained evidence.
- Read-only call-path verification against the protected engine baseline passed `test_build1_sol_authority.mjs`, `test_worker_orchestration.mjs`, `test_architecture_regressions.mjs`, and `test_autopilot_supervisor.mjs`; the new capability-propagation unit suite also passes at `c713ddc`. Build-1 task construction stamps Astra authority, execution-only mode, `localSolForbidden`, and Luna/Luna-xhigh allowlists; the generic OpenCode director remains a non-Build-1 policy path. One stale diagnostic string in protected `autopilot_supervisor.mjs` still says “Sol”; Astra directed that it be corrected only as part of a separately justified protected-source change followed by exact-head validation and re-pin.

## Astra critical path

1. Obtain a genuine, authorized EP902 audio/script pair and run the supported S04 intake command; do not replay the missing-input invocation or fabricate a seed.
2. Advance EP902 through S05-S14, then obtain a fresh exact-head S15 workspace/frontier/materialization/dispatch; do not launch against the EP901 D: snapshot because it is not resumable.
3. Prove the five-context qualification matrix on the accepted pinned head and preserve exact revision evidence.
4. Prepare the real EP002 intake only after explicit audio/script inputs exist, then continue one canonical stage at a time through S30.
5. Keep UI/host-start, release, and other preparation lanes isolated and non-blocking; integrate only evidence-backed source/test changes.

## Astra wall-clock findings and controls

- Avoidable loss: replaying a command with missing required inputs, retrying unchanged failures, and treating stale or snapshot-only evidence as a resumable live frontier. Control: validate input contracts and evidence identity before one bounded retry; circuit unchanged failures.
- Avoidable loss: serializing independent preparation behind the critical episode. Control: keep intake diagnosis, downstream contract mapping, qualification-fixture preparation, UI/release audits, and isolated source investigations in separate path-owned worktrees while the canonical writer handles state transitions.
- Avoidable loss: rework caused by revision drift. Control: pin every result to an exact SHA, keep one canonical integration writer, and rerun protected validation after any protected-source commit.
- Current hard dependency: EP902 needs a genuine authorized script/audio pair; no accepted seed may be inferred from `beats.json`. Current engineering dependency: the committed `c713ddc` protected-source fix must complete exact-head validation and delegated re-pin before its new qualification evidence can be trusted.
- Current non-work state: no live job owner/lease is confirmed, so no episode execution is advancing. The project remains fail-closed rather than spending time on blind downstream retries.
- Time controls: Astra uses a 60-90 minute diagnostic window, stage checkpoints, D: for large disposable outputs, and a fresh forecast after accepted intake plus the first S15 dispatch. The post-input forecast is 12-20 hours best case, 24-48 hours likely, and 48-96 hours risk-adjusted.

## Active work orders

| Order | Owner | Bound | Required result |
|---|---|---:|---|
| EP901 isolated repair | Isolated Luna-xhigh qualification lane on D: | S10-S14 complete; snapshot only; fresh S15 workspace pending Astra | Current plan/candidate/shortlist/preflight bindings and 15 strips; no canonical writes |
| EP902 qualification seed | Astra-gated lane (hold pending genuine inputs) | bounded | Accepted audio/script provenance, then normal intake records and exact hashes; no fabricated seed or canonical writes |
| EP902 provenance/head audit | Isolated read-only lane | bounded | Fixture provenance and canonical-head/gate stability evidence |
| Five-context qualification | Isolated Luna-xhigh qualification lane | bounded | Five independent context records and aggregate pass/fail matrix |
| Real EP002 S01-S30 | One canonical writer after explicit intake | 30 min per stage maximum | Exact predecessor/successor hashes and complete S30 manifest |
| EP901-S15 | Existing recovery lane | 90 min | Gap-by-gap disposition, zero unresolved exact gaps/beats, reviewer evidence |
| EP903/904/905 | Isolated semantic/degradation lanes | 30 min checkpoints | Source/test commits only, isolation and artifact evidence |

## Non-negotiable execution rules

- Deterministic work first; no over-engineering or speculative framework changes.
- Luna/Luna-xhigh execute bounded work orders; Astra owns architecture, prioritization, integration, and evidence sufficiency.
- Parallel work must be path-owned and isolated. Canonical integration and protected validation are single-writer operations.
- Preserve immutable predecessors; use only contract-defined bounded retries. Circuit unchanged failures.
- Never hand-edit cursors, stage journals, gate evidence, candidate batches, or completion markers.
- Never bypass, reorder, or manually promote a stage. Never invoke local/native Sol.
- On missing/conflicting evidence, hash mismatch, writer contention, isolation loss, or a second unchanged failure: preserve artifacts, type the stop, and escalate to Astra.
- Storage: monitor `C:\TEMP` and keep disposable output bounded; use `D:\` for large qualification/overflow work only after verifying it is mounted. The expected external `WD My Passport 259F` / `Extra Xtra` volume is now mounted and healthy at `D:\` with about 335 GiB free; `D:\WassupDoc-Build1-qualification` is accessible. Preserve Chrome/Google data, Recycle Bin contents, games, CapCut projects, and Wassup Doc/TQP artifacts. No broad Temp deletion is authorized while active owners/references remain unresolved.
- Current external-route note: two earlier Astra S15-order requests returned Agent.Space `reconciliation_required` without a usable request ID and must not be replayed. A fresh, distinct Astra reconciliation succeeded at Agent.Space (`gpt-6-astra`, request `resp_0346caef3a465e4c016aa50214ade087d094aecbf42042b5f2`, HTTP 200): canonical candidate is this `Build-1` integrator, but the immediate work order is **none** until a fresh complete EP902 intake/materialization/frontier/dispatch record and exact-head validation exist. Workspace A (`codex/astra`) is non-integrable until its dirty/runtime state and AUTO drift are explicitly reconciled. Do not launch S15 autonomously.

## Reconciliation checklist

- [x] Astra Agent.Space route live and identified.
- [x] Exact-head protected suites passed and 438-file gate re-pinned.
- [x] Authority/handoff/operations/history documentation refreshed.
- [x] EP902 S03 preflight recovered with current hash-bound evidence.
- [x] EP901 repair boundary created on D: at exact canonical head; fixture-local preflight, plan, library review, candidates, shortlist and strips are complete through S14.
- [ ] Genuine EP902 audio/script pair supplied and corrected S04 intake accepted through normal hash-bound machinery.
- [ ] Fresh exact-head live S15 job/frontier/dispatch state created and independently reviewed; D: S10-S14 snapshot alone is not resumable.
- [ ] EP902 qualification seed and current S0-S30 evidence accepted.
- [ ] Real EP002 explicit intake and complete current S01-S30 chain.
- [ ] Five-context S0-S30 qualification accepted.
- [ ] EP901 S15 exact gaps and unresolved beats cleared.
- [ ] EP002 complete current S01-S30 chain and terminal S30 manifest.
- [ ] Hosted exact-head acceptance and final adversarial audit.
- [ ] Production-readiness registry legitimately promoted; no assertion-based promotion.

The checklist must be re-read after compaction or restart. A green protected suite is necessary but is not a real-episode completion claim.
