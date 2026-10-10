# W460 — local operator dashboard design

Design only. Baseline: `6f384b290b7c36d5b7abffdd6013ad0cad61a8fb`, inspected 2026-10-10. Implementation owner: Luna, through separately dispatched `plan/tools/lane.sh` orders. This document authorizes no production operation, release, provider call, gate change, or commit. The W460 deliverable is this new file only.

## 1. Decision and scope

Build a local, read-only operator dashboard for one explicitly selected channel directory. Use Node ESM and its standard library, static HTML/CSS/browser JavaScript, and HTTP polling. Add no dependency, package script, build step, database, runtime projection, durable cache, background watcher, or telemetry. The server has no production process-launch capability. Its only writes are HTTP responses and a short startup/shutdown message to its owning terminal.

V1 answers: which episode/job is active; what each P00–P13 stage has recorded; which attempt failed and why; elapsed/completed durations; recorded reuse hits and misses; configured provider/route qualification and latest health observations; observed quota and cooldowns; lease ownership/freshness; recorded release/sync/adoption progress; recorded spend and its coverage limits.

V2 is a separate design and authorization: resume, retry, and gate approval via existing CLI boundaries only. No action buttons, action endpoints, command execution, or latent write mode ship in v1. Publication and upload are outside both versions.

### Existing work to retain

The premise that there is no UI is not literally true at this HEAD: `build/tools/board/board_server.mjs`, `board_state.mjs`, and `build/board_ui/` implement an episode/media board on port 4317. Retain them unchanged. Their state reader imports P runtime/recovery functions and serves referenced media; it is not the operator contract specified here. Do not import it, expand it, or replace it in these orders. The operator dashboard uses port 4318 and new `operator_ui` paths. A later consolidation would require its own order.

`plan/HANDOFF_CODEX_20261004.md`, last numbered update 209 at this baseline, explains why attempt errors matter. It is design context, not a dashboard status source. Engine code must not import or parse `plan/`. Markdown handoffs, `PIPELINE_STATE.md`, and `build/STAGE_STATUS.md` never override current machine records.

### Screen behavior

- Header: channel name/slug, selected episode, current run short ID, last successful observation time, refresh state, and an explicit “Read only” label. Episode selector includes active and completed jobs; never embeds an episode ID in code.
- Main table: fourteen ordered rows with stage name, observed status, attempt, duration, reuse observation, and error code/summary. Expand a row for attempt history, recorded gate/hash references, source paths, and timing provenance. Do not use a completion percentage that implies gate validity.
- Jobs panel: manifest status, current recorded boundary, defer eligibility, owner PID/instance, heartbeat age, and released/stale/unknown lease state. A stale heartbeat is an observation, not permission to take ownership.
- Routes panel: task → provider/model/transport, configured options, recorded qualification/expiry, last failure/cooldown, and quota scope. Configuration, qualification, availability, and remaining quota are separate columns.
- Release panel: adopted release, recorded release validation steps, channel sync observations, ship marker observation, and restart evidence if present. Keep “released”, “synced”, “adopted”, and “watcher activity observed” separate.
- Cost panel: episode-wide recorded LLM USD, unpriced usage, configured LLM ceiling, token totals and cache components, and a clear coverage label. Do not present it as an all-provider invoice.
- Diagnostics drawer: bounded, redacted stdout/stderr tail and source warnings. Log prose never decides stage completion or job ownership.

Use semantic tables, keyboard-operable native controls, visible focus, text with every status color, an accessible refresh indicator, and a responsive single-column layout below 800 px. Preserve row expansion and selection during refresh; no moving focus, noisy live announcements, or animation. Display dates in local time with UTC available in details; durations carry explicit units.

## 2. Ownership, roots, and read-only boundary

Launch from the installed engine or channel code with:

```text
node build/tools/operator_ui/server.mjs --root <channel-directory> --port 4318
```

`--root` defaults to cwd; `build/channel_project.json` must identify a channel. A neutral engine root returns a helpful startup error, not a fabricated channel. `--port 0` is supported for tests. There is no host flag: bind only `127.0.0.1`.

Optional `--engine-root <directory>` supplies a second, explicitly selected, read-only root for the small release-source allowlist below. Match its canonical path to `channel_project.engineRoot`; never follow that field automatically. Without this flag, engine ship/sync activity is unavailable, while channel adoption remains visible. This is a future startup option, not permission for W460 to read or write other checkouts.

All data reads belong to **one module**, `build/tools/lib/operator_ui_snapshot.mjs`. The server reads only its static assets and calls this aggregator. Browser code reads only the aggregator's HTTP DTO. All other source modules named below document existing contracts; they are not an invitation to import runtime orchestration.

The aggregator may import `schema_check.mjs` for pure schema validation and `validateReuseLedgerRow` from `reuse_ledger.mjs` for pure row validation after import-side-effect review. It must not call their writers. Otherwise use Node built-ins and small private parsing/projection helpers inside the aggregator. In particular, never call `resolvePRecovery`, `readStageJournal`, a gate, stage runner, provider admission/qualification probe, quota reservation, cursor refresh, `resume`, supervisor constructor, or status CLI. No imports from `plan/`, the board, `p_*.mjs`, `llm_client.mjs`, or release tooling.

Some apparently observational helpers are unsafe here: `releaseMarkerStatus()` can stop an orphaned process and remove a marker; timing recovery can append ledger rows; default spend readers take locks; quota readers may migrate/prune state. Read their declared files directly. No locks, lease updates, mkdir, repairs, state migration, or file cleanup on read. An immutable in-memory projection is not new durable state.

## 3. Source inventory and schemas

Paths are relative to the selected channel unless prefixed `engine:`. `<EP>` comes from validated manifest/pointer identities; `<run>` and `<attempt>` are directory identifiers validated against the enclosed record. These are bounded enumerations, not recursive glob searches. “Writer contract” means there is no standalone schema; validate the stated fields and version locally without inventing a new disk schema. Unrecognized versions are `unsupported`, not silently coerced.

### Identity, stages, attempts, and timing

| Source file | Existing schema / required projection | Interpretation |
| --- | --- | --- |
| `build/channel_project.json` | Numeric v1; `slug`, `name`, `engineRoot`; optional `profileId`, strategy/format IDs. Writer: `channel_init.mjs`. | Channel label and root cross-check; never expose the absolute engine path through HTTP. |
| `production/EXECUTION_MAP.json` | `ExecutionMapV4.schema.json`, numeric v4, `pipelineId=p00-p13-v1`, fourteen `stages` with IDs/names/dependencies. | Stage labels and order. Malformed/missing map makes the timeline unavailable; no fabricated fallback graph. |
| `build/production_mode.json` | Writer contract: `production_mode.mjs`; recorded mode/episode. | Selection hint only; cannot override a manifest/pointer conflict. |
| `production/jobs/<directory>/job.json`, `production/completed/<directory>/job.json` | Manifest `jobId`, `episode`, `pipelineId`, `state`; `state.schemaVersion=1`. Historical absent/zero state version may be labeled legacy using `job_state.mjs` semantics in memory. Project `status`, `pipelineStage`, timestamps, `failure`, `failureDisposition`, deferred eligibility where present. | Resolve by manifest identity, not directory basename: real jobId and folder can differ. Duplicate claimants are a conflict. Legacy S jobs are labeled migration-required, not converted to P progress. |
| `production/reservations/<EP>/reservation.json` | Writer contract in `autopilot_supervisor.mjs`: episode reservation carrying `jobId`. | Ownership cross-check. A reservation is not a running stage. |
| `build/runtime/pipeline/<EP>/current.json` | `PipelinePointerV1.schema.json`: `episodeId`, `jobId`, `runId`, `runConfigPath`, `runConfigHash`. | Authoritative current-run pointer; do not choose a run by directory time/name. |
| Pointer's `runConfigPath` | `RunConfigV1.schema.json`: `runId`, `episodeId`, `channelId`, `engineCommit`, `adoptedEngineTreeHash`, profile/policy/capability/delivery hashes, provider/input hashes, effort. | Must stay inside that episode's `runs/<run>/` subtree; verify exact-byte `runConfigHash` and identity. Expose hashes/IDs only. Do not chase frozen media or narration inputs. |
| `build/runtime/pipeline/<EP>/receipts/P00.json` … `P13.json` | `PipelineStageReceiptV1.schema.json`: episode/job/run/stage/stageRun identities, `producerVersion`, `inputHashes`, `dependencies[]`, `outputs[]`, `workUnits[]`, `gate`, `completedAt`, optional `modelCalls[]`. | Completion evidence as recorded. Receipt contains neither numeric attempt nor start time. Allowlist model/provider/task/transport metadata; omit account/session/request identifiers from the UI unless necessary to diagnose an identity mismatch. |
| `build/runtime/pipeline/<EP>/runs/<run>/stages/<P>/receipt.json` | Same receipt schema. | Current run's immutable counterpart; exact-byte mismatch with the convenience receipt is a conflict. Other runs are history only. |
| `build/runtime/pipeline/<EP>/runs/<run>/stages/<P>/attempts/<attempt>/result.json` | `PipelineStageResultV1.schema.json`: identities; `status=COMPLETE|DEFERRED|BACKOFF|BLOCKED`; nullable receipt path/hash, `error:CommonErrorV1`, `nextEligibleAt`; optional input/health hashes and invocation. | Exact attempt outcome, including failure code/action/retryable. A COMPLETE result alone cannot replace its receipt. |
| Same attempt directory's `error_detail.json` | Writer contract in `p_stage_runtime.mjs`: numeric v1, `stageId`, `chain[]` (up to four): `message`, `code`, `errorClass`, `admissionReason`, `reason`, `stack`. | Summarize the deepest usable cause plus classified outer code. Return at most four bounded sanitized summaries; never return stack, raw objects, or absolute paths. Absence is normal for success and older failures. |
| `build/runtime/pipeline/<EP>/runs/pre-run/stages/<P>/attempts/<attempt>/result.json` | `PipelineStageResultV1`; `runId=null`; optional `inputIdentityHash`, `routeHealthHash`, `invocation.jobPath`. Writer: `p_pre_run_result.mjs`. | Context/admission failure before a run attempt. Show separately and join to a job only by matching episode/job and recorded invocation. Never pretend it belongs to current.runId. |
| `build/runtime/pipeline/stage_retries.json` | String version `StageRetryStoreV1`; `stages`, `workUnits`. Stage rows: `episodeId`, `stageId`, `inputIdentityHash`, positive `attempt`, `firstSeenAt`, `lastAttemptAt`, `lastClassification`, nullable `nextEligibleAt`, `routeHealthHash`. | Attempt count is input-identity-scoped, not run-total. Use only for an exactly matching result input hash; otherwise show attempt ID and observed attempt count, not a guessed attempt number. |
| `build/stage_journal.json` | Numeric v1; `episode`, `updatedAt`, `active`, `terminalIndex`, `history`, `lastCompleted`. Rows carry stage, episode, `runId`, `startedAt`, `updatedAt`, event/status and details. | This `runId` is the stage invocation ID, joined to receipt/result `stageRunId`, not pipeline `runId`. Read raw projection only; do not hydrate or repair sidecars. |
| `build/runtime/stage_timing/<EP>.jsonl` | Unversioned timing events from `stage_timing.mjs`: `event`, `eventId`, `episode`, `stage`, `runId`, `tool`, `status`; optional start/end/recorded times, duration/actual/budget milliseconds, attempt, cause. | Same invocation-ID join. Ignore `reasoning-observation` subspans when totaling stage wall time. Deduplicate by eventId; conflicting duplicates are diagnostics. |
| `build/config/duration_budgets.json` | Numeric v1; `stages[id].budgetMs`, `releaseSteps[step].budgetMs`, ledger bounds. | Observational budget comparison, not timeout policy or gate failure. |
| `build/episode_cursor.json` | Numeric v2; `generatedAt`, `episode`, `stage`, `recovery`, optional `activeStages`, `nextAction`. | Display-only “last cursor projection” with timestamp. Never execute `exactCommand`, refresh it, or use it to overturn receipts. |

Read the named schema JSON files as static inputs from the installed code's `build/schemas/` directory. Validate complete pointer, run-config, receipt, and result records before projecting fields. Missing optional sources produce explicit unknowns; missing required identity evidence prevents attribution.

### Reuse, jobs, health, quota, and cost

| Source file | Existing schema / required projection | Interpretation |
| --- | --- | --- |
| `build/runtime/pipeline/<EP>/reuse_ledger.jsonl` | `validateReuseLedgerRow` contract: exactly `step`, `unitId`, bare SHA-256 `identitySha256`, `outcome=hit|miss|ran|refused`, nullable `missReason`, `componentDigests` of bare hashes. | Stage rows use `step=p-stage-receipt`, `unitId=Pxx`. Preserve append ordinal. No timestamp, runId or attempt exists here: latest observation and counts are episode-ledger scope, never current-attempt proof. `ran` is not a cache miss. |
| Resolved job directory's `.supervisor-lease/owner.json` | Unversioned writer contract in `autopilot_supervisor.mjs`: `instanceId`, integer `pid`, `heartbeatAt`; optional `reclaimed`, `released`, `release`. Valid release binds matching instance/PID, reason and `releasedAt`. | Show “heartbeat fresh/stale”, “release recorded”, “malformed”, or “missing”; never assert process liveness from PID or heartbeat alone. |
| `production/SUPERVISOR_POLICY.json` | Numeric v1; `leaseTimeoutSeconds`, polling and configured roots, cost policy pointer. | Lease age threshold from policy. Missing/invalid threshold means unknown freshness, not a hardcoded ownership verdict. |
| `build/config/llm_routing.json` | Numeric v2; `tasks`, named routes, `productionLunaTransport`, `editorialModelOptions`, `pActualMediaReview`, `qualificationEvidencePath`, `ceilings.perEpisodeUsd`. | Project provider/model/transport/options and configured LLM ceiling. No credential/env-field values. Configured route does not imply qualified or available. |
| `build/config/provider_registry.json`, `build/config/worker_orchestration.json` | Existing repository configuration shapes: registered provider IDs/enabled capabilities; worker route declarations. | Identify rows and configured eligibility, preserve disabled state. Do not infer authorization from route presence. |
| `build/audit/provider_qualification_release.json` | Numeric v2/v3/v4 projection; current file is v4. `target`, `generation`, `predecessor`, inventory/source/policy/validator hashes, `issuedAt`, `rows[]`. Qualified row: provider/status, contract/receipt/docs/request/response hashes, `observedAt`, `expiresAt`, version-specific protected-context/credential fingerprint. Negative row: provider/status/contract hash/reason. | Report recorded qualification and time expiry. Check target and adoption generation/hash fields where directly available. Full protected lineage/credential validity is **not revalidated** by the UI; expose that limitation. Fingerprints are not credentials, but need not be sent to the browser. |
| `build/runtime/provider_use/<providerId>.json` | `ProviderUseQualificationV1`: provider/identity/digest, PASS with `qualifiedAt`, `validUntil`, evidence; FAIL with `checkedAt`, `errorCode`. | Last recorded use qualification; only project verdict, dates, code and identity digest. Do not read/requalify credentials. |
| `build/qualification/gemini_actual_media_v1.json` | Numeric v1, artifact-discriminated qualification: `status`, `source`, `model`, `adapterId`, `implementationHashes`, `manifestRef`, `capabilities`, `cases`, `createdAt`, `expiresAt`, `evidenceHash`. | Recorded actual-media route qualification. No replay of image/audio fixtures or response bodies. |
| Configured local `qualificationEvidencePath` / `pActualMediaReview.qualificationPath` under `build/qualification/` | Use explicit artifact adapters for observed v1 shapes. `gemini_25min_workload_v1.json` has `status`, `generatedAt`, scenario/policy/lanes/measured/unresolved and no expiry. Other types remain unsupported until a fixture-backed adapter is added. | Do not recursively interpret every JSON or `_live/*.response.json` as a health record; benchmark/workload evidence is not an online health ping. Absence of expiresAt is “expiry not recorded”. |
| `build/config/provider_rate_limits.json` | Numeric v2; documented/effective limits, staleness, providers, `geminiAdmission.stateDir`. | Limits and observation expiry policy, not measured remaining allowance. |
| `build/runtime/provider_rate_limit_state.json` | Numeric v1 writer contract in `provider_rate_limits.mjs`: `observations` and `reservations`, optional dispatch state. Observation: provider/model/scope/scopeId, observed time, `dimensions[]` with kind/limit/remaining/window/reset, eligibility/cooldown metadata. | Return recorded dimensions and source age. Expired observations have unknown current remaining. Do not reap reservations or compute subscription balance from these counts. |
| `build/runtime/gemini_admission/state.json` and sibling `journal.jsonl` (or configured **contained** stateDir) | Snapshot numeric v1: `updatedAt`, `laDate`, `scopes`, `reservations`, `leases`, `dedupe`, `journalOffset`, `events`; journal rows `{schemaVersion:1,offset,state}`. Scope includes model, daily/rolling request-token counters, cooldown and session fields. | Project recorded usage/cooldown only. In memory, inspect complete journal states by offset as documented in `gemini_admission.mjs`; conflicting offsets/partial journal make quota unavailable. No rollover/pruning/reconciliation. Label snapshot usage as observed, not guaranteed headroom. Absolute/outside stateDir is unavailable in v1. |
| `build/analytics/llm_spend.json`, `build/analytics/llm_spend.jsonl` | Legacy object with `entries[]` plus append-only unversioned rows from `llm_client.mjs`: `at`, `episode`, task/provider/model, outcome, `costUsd`, `priced`, prompt/completion/cached/cacheWrite tokens when recorded; creative reservation/release rows carry flags and reservation IDs. | Concatenate legacy and journal in writer order. Do not dedupe equal call rows: legitimate calls may be identical. Exclude reservation/release rows from billed-call totals. Filter episode; run attribution is only available when explicitly recorded. |
| `build/runtime/autopilot_watch.stdout.log`, `build/runtime/autopilot_watch.stderr.log` | Plain text, no structured schema; paths confirmed in `ship_release.sh`. | Tail only, redact and truncate. Show byte-window/source metadata, not fabricated event timestamps. Never read command-line secrets or arbitrary logs. |

Quota coverage decision: the canonical LLM quota tracker can store shared data under LocalAppData (`llm_rate_tracker.mjs`), outside the channel. V1 does not automatically read it, environment overrides, `.env`, home directories, account usage pages, or provider endpoints. Display “shared/account quota unavailable in this view” where channel observations do not cover it. A configured monthly allowance or number of keys is never reported as remaining subscription quota. This is truthful v1 quota coverage, not a request to build a second scheduler.

Spend semantics: sum finite nonnegative recorded USD only; preserve genuine zero. Any priced=false/unknown call with observed token usage is unpriced, so show “at least $X recorded; N calls unpriced”. Missing both ledgers is unavailable, not $0. Malformed/partial/over-limit spend input invalidates the total; do not silently omit a bad row. `cachedTokens` and `cacheWriteTokens` are components already included in normalized `promptTokens` by the Claude client—do not add them again. Show absent token measures as null, not zero. No repricing, savings estimates, or assumed paid charge for subscription usage. The displayed ceiling is the recorded LLM configuration, not all-provider spend authorization. Non-LLM media/generation charges remain “not covered by this ledger”; add no guessed total for AI33 or image/render providers.

### Release and ship observations

| Source file | Existing schema / required projection | Interpretation |
| --- | --- | --- |
| `build/runtime/engine_release_adoption.json` | Current numeric v2 from `production_mode.mjs`: `engineTreeHash`, `sourceCommit`, `releaseIdentityHash`, `releaseFile`, `episode`, `adoptedAt`, `qualificationBinding`, highest accepted qualification generation/digest/anchor. | Adopted identity as recorded. Unexpected versions are unsupported. Does not prove a running watcher or successful episode. |
| Adoption's `releaseFile`, restricted to `build/releases/*.json`; optionally same path under explicit engine root | Existing release evidence from `engine_release.mjs`; retain version plus source/tree/release identity and validation summary. | Match identities to adoption; missing release evidence remains visible. Do not run Git or validation suites to reconstruct it. |
| `build/runtime/stage_timing/release.jsonl`, plus release events in `<EP>.jsonl` | Timing contract above; `stage=RELEASE`, `event=release-step`, step/releaseId/attempt/status and duration/budget. | Report recorded preship/affected/critical/all/stress/sync/adopt timing. Cross-file eventId duplicates count once. |
| `engine:build/runtime/engine_release_ledger.jsonl` | Unversioned append events from `engine_release.mjs`: timestamp `at`, tool, step, optional status/sourceCommit/engineTreeHash/evidence path/reuse identity. | Group only where explicit release identity or an unambiguous bounded release:start sequence supplies attribution; otherwise show unattributed history. |
| `engine:build/runtime/channel_sync_ledger.jsonl` | Unversioned `{at,tool:'channel_sync',step,...fields}`; slug, engineHead/channelHead/status where present. | Filter exact channel slug. A successful overlay or registry update alone is not adoption. |
| `engine:build/runtime/stage_timing/release.jsonl` | Release timing contract above. | Engine step history if explicitly configured; source root remains distinct. |
| `engine:.tmp/ship_release.active` | Plain positive PID written by `ship_release.sh`, not JSON and without heartbeat. | “Ship marker present; liveness unknown”, with mtime age. Never claim running or remove it. |

Do not read the shared Git release marker, resolve `.git`/commondir, import `release_marker.mjs`, or parse `plan/orders/*/ship*.out`. These would expand roots or couple the engine to planning files. No engine root means ship activity is unknown. A release record cannot prove latest engine HEAD or publication. Logs/leases may show watcher activity after adoption, but v1 cannot certify a restart.

## 4. Aggregator API and DTO

Export only the following public API; keep individual source adapters private:

```js
export async function readOperatorSnapshot({
  root, engineRoot = null, episodeId = null, nowMs = Date.now(),
  includeLogs = false, limits = DEFAULT_LIMITS
}) { /* returns OperatorSnapshotV1, performs no writes */ }
```

`limits`/`nowMs` exist for deterministic tests and embedding, not HTTP query overrides. Root paths are startup-only inputs. The HTTP client can select only a discovered episode ID and whether bounded logs are included. No request-supplied path, glob, command, provider, root, or module import.

The new `OperatorSnapshotV1.schema.json` defines this response, with closed object shapes and nullable unavailable measurements. It is a transport contract, never a pipeline artifact:

```text
schemaVersion: "OperatorSnapshotV1"
observedAt: ISO timestamp
channel: {slug, name}
selection: {episodeId|null, jobId|null, runId|null, reason}
episodes[]: {episodeId, jobId|null, manifestStatus|null, location, sourceRefs[]}
stages[]: StageObservation (fourteen when the execution map is valid)
jobs[]: {jobId, episodeId, status, recordedStage|null, nextEligibleAt|null,
         lease:{state,pid|null,instanceId|null,heartbeatAt|null,ageMs|null}, sourceRefs[]}
routes[]: {task, provider, model|null, transport|null, configured,
           qualification:{status,observedAt|null,expiresAt|null,validationScope},
           health:{status,code|null,observedAt|null,nextEligibleAt|null},
           quotaDimensions[], sourceRefs[]}
release: {adopted|null, releaseEvidence|null, shipMarker|null,
          syncObservations[], steps[], sourceRefs[]}
spend: {scope:"episode-llm-recorded", episodeId|null, totalUsd|null,
        completeness:"recorded|lower-bound|unavailable", unpricedCalls|null,
        ceilingUsd|null, tokens:{prompt|null,completion|null,cached|null,cacheWrite|null},
        nonLlmCoverage:"unavailable", sourceRefs[]}
logs: null | {stdout:{lines[],truncated,sourceRef},stderr:{lines[],truncated,sourceRef}}
sources[]: {id,root:"channel|engine|code",path,quality,observedAt,
            mtime|null,sha256|null,bytesRead,truncated}
diagnostics[]: {code,sourceRef|null,episodeId|null,stageId|null,summary}
```

`sourceRefs` are IDs into `sources`, not browser-loadable paths. `quality` is `ok|missing|invalid|unsupported|inconsistent|denied|limited`. Hash exact bytes already read; for tails use null hash and explicit truncated scope. No absolute paths or raw source payloads. Distinguish “file observed now” from the time a provider or stage made its observation.

`StageObservation` contains `stageId`, `name`, `status`, `rawStatus|null`, current `runId|null`, `stageRunId|null`, `receiptCompletedAt|null`, `recordedGateStatus|null`, `verificationScope:'record-shape-and-binding-only'`, attempt summaries, duration, reuse, error summary, and sourceRefs. Attempt summary contains ID, nullable numeric attempt and its `input-identity` scope, observed file count, outcome, start/end time, and source references. Duration is `{ms:null|integer,kind:'completed|elapsed|unknown',basis:null|'timing-ledger'|'stage-journal'}`. Reuse is `{latestOutcome:null|'hit'|'miss'|'ran'|'refused',scope:'episode-ledger',ordinal:null|integer,counts,missReason:null|string}`.

Status is `recorded-complete|running-observed|deferred|backoff|blocked|interrupted-observed|not-observed|unknown|conflict`. It intentionally has no `PASS`/`valid` status: this process does not re-run gates, inspect all artifact bytes, or grant reuse. UI labels expand `recorded-complete` to “Complete (recorded)” and expose validation scope in details.

Selection: honor an explicitly requested discovered episode; otherwise select the sole active P job, then a valid mode/pointer hint. Ambiguous active jobs require selection; do not choose a random/latest one. Completed jobs remain selectable. Missing pointer permits pre-run/job observations but no current-run assertion. Invalid pointer or owner conflict marks affected stages unknown/conflict.

For a current run, receipt shape and episode/job/run/stage binding are necessary for recorded completion. Verify its current/run receipt copies, result receiptHash if present, and predecessor metadata. Compare dependency contentIdentity using the exact canonical `{stageId,outputs:[{role,sha256}]}` sorted-role algorithm documented by `pStageReceiptContentIdentity`; older receipts require exact predecessor receiptHash, and P13 requires that exact hash even with content identity. This is metadata consistency only, not artifact/gate validation. Contradictory or absent predecessors cannot produce a green row. P13 tombstones/purged media do not make recorded completion fail merely because media bytes no longer exist; v1 does not walk outputs.

Within a stage, an active journal invocation is running-observed only when its ID binds the current attempt, its heartbeat is fresh, and no terminal evidence for that invocation conflicts. Terminal receipt/result wins over a stale active projection for the same invocation. A newer explicitly ordered attempt/reopen is shown instead of hiding it behind an older receipt. Order by joined journal timestamps or bound retry timestamps; do not use lexical UUID ordering or mtime as semantic chronology. If observations cannot be ordered safely, show conflict/unknown and both records. Pre-run failures remain in a separate attempt group; same-stage failures from an older run cannot overwrite the selected run.

Duration joins timing.runId/journal.runId to stageRunId. Prefer a complete terminal timing span; fallback to a matching raw journal interval. Use `nowMs-startedAt` only for fresh active evidence, labeled elapsed. Never estimate from directory mtime or receipt completion alone. One invocation contributes one stage span; do not add start and terminal events or nested reasoning durations. Future/negative timestamps invalidate the measure.

## 5. Bounded reads and transport

Use async `fs` operations with a bounded read queue (four concurrent reads). Resolve the configured roots once. Every source is allowlisted, opened read-only, and checked using path components, lstat/realpath and descriptor metadata. Deny traversal, absolute paths in artifacts, drive/UNC paths, Windows alternate streams, symlink/junction escapes, and paths whose checked identity changes during reading. Treat IDs as IDs, never paths; reject slashes, dot segments and prototype keys. Never follow links into media, `.git`, credentials, or another channel.

Before/after stat each file; reread at most once on replacement or size/mtime change. Reread selected `current.json` after gathering dependent sources; changed pointer discards that projection and retries once. Repeated changes return `inconsistent`; retain no falsely coherent success. Each source has its own quality, so a malformed optional quota file does not blank a valid timeline. Failed refresh leaves the browser's last good view visibly stale with its original observation time.

Defaults: 4 MiB per JSON; 8 MiB/25,000 complete rows per JSONL; 128 KiB per log tail (last 200 lines); 32 MiB total read bytes per snapshot; 100 jobs/episodes, 100 attempts per selected stage, 128 qualification records; 2 MiB response ceiling; five-second read deadline. Bound enumerations before reading. Return `limited` diagnostics and a partial listing/count warning when capped; no truncation may be called a complete cost/reuse total. Do not increase bounds silently. Only the selected episode gets attempt detail. Parse complete JSONL lines; a partial final line yields inconsistent/incomplete metrics until the next poll, never discarded silently. Logs can have a partial last line, labeled as such.

Poll every five seconds when visible, thirty seconds when hidden, with no overlapping browser requests. Server coalesces concurrent requests and caches a bounded number of sanitized snapshots in memory for at most two seconds (at most eight episode entries, eight MiB total); no on-disk cache or recursive fs.watch. No expensive tree hashes, media decoding, provider probes, or external network traffic.

HTTP endpoints:

- `GET /`, `/app.js`, `/style.css`: only three exact static files, loaded relative to server module location, not cwd.
- `GET /api/snapshot?episode=<discovered-id>&logs=0|1`: one DTO. Empty channel is HTTP 200 with empty lists and diagnostics. Bad query is 400; unknown episode 404; invalid channel config 503; bounded data issues are returned as explicit source qualities.
- `HEAD` mirrors GET status/headers without body. All other methods return 405 with `Allow: GET, HEAD`. Unknown paths return 404. No generic file, media, command, or action endpoint.

Validate Host against localhost/127.0.0.1 and the actual bound port; reject foreign Origin and cross-site fetch metadata, omit CORS, and reject WebSocket upgrades. Responses set no-store, nosniff, no-referrer, frame-ancestors none, and a same-origin CSP with no inline/eval scripts and no external connections. Browser renders untrusted values using textContent only; no innerHTML or Markdown rendering. No CDN, fonts, images, analytics, or service worker.

Redaction occurs before DTO creation, caching, or HTTP serialization. Use positive field projection; drop stacks, headers, prompts, response bodies, URLs/query strings, credential names/values, account identifiers and arbitrary metadata. Sanitize retained free text for bearer/API tokens, key-value credentials, email addresses and absolute paths, cap summary strings at 300 characters and chains at four entries; suppress content that cannot be safely projected. Do not import the existing secret redactor in its default mode because it loads `.env`. Test synthetic canaries in every free-text surface and error path. Server exceptions return stable diagnostic codes, never exception stacks/source content. Logs have the same redaction boundary and are opt-in in the UI.

## 6. Exact new files and Luna split

All files below must be absent before implementation. If a path exists at dispatch time, report the collision to the director; do not overwrite it. All orders exclude existing files, `build/tools/lib/p_*.mjs`, the board, production/channel inputs and state, package/lock files, protected manifests, provider/route policy, release artifacts, and all EP001 runtime paths. New fixture files contain only sanitized test data, never production evidence. This namespace is disjoint from the inspected EP001 code; the director must check active orders again before dispatch.

### W460A — snapshot contract, readers, and fixtures

New files only:

```text
build/tools/lib/operator_ui_snapshot.mjs
build/schemas/OperatorSnapshotV1.schema.json
build/tools/fixtures/operator_ui/source_records.fixture.json
build/tools/fixtures/operator_ui/README.md
build/tools/test_operator_ui_snapshot.mjs
```

Implement sections 2–5's data contract. The fixture bundle maps root-relative source paths to their exact JSON/text shapes and includes source provenance (source writer/schema or sanitized captured file, capture revision, redactions and fixture-byte hash). Use copied actual receipt/result/pointer/run-config shapes, including the nested outputs, dependencies, gate and optional fields—never a invented `{status:'PASS'}` fixture. Use a retained record already available in the checkout or a director-provided sanitized copy; producer-generated records from existing P tests are acceptable shape fixtures when marked synthetic provenance. Do not read a live channel outside the lane or run a P stage to obtain fixtures. At least one success chain, typed attempt failure, and pre-run refusal must validate against the existing production schemas before the aggregator tests consume them. Fixture success is not EP001 proof.

Tests materialize copies only under a unique, verified `.tmp/operator_ui-tests/<test-id>` directory inside the lane. Production-shaped fixture trees are input-only during reads. Cleanup only the test-owned directory, rejecting reparse points. Hash all input bytes and directory inventories before/after to prove reads do not create locks, journals, cache, repairs, or other files. Add an isolated read-only filesystem test as well; tests may prepare fixtures, the aggregator may not.

Acceptance: `node --check build/tools/lib/operator_ui_snapshot.mjs`

Acceptance: `node --test build/tools/test_operator_ui_snapshot.mjs`

Required cases: all fourteen stages; success plus failed attempt; pre-run refusal without pointer; nonmatching/archived run; jobId/folder mismatch; duplicate claimants; dependency content identity and legacy exact hash behavior; missing/corrupt/unsupported records; unknown source versions; purged-media P13 metadata; timing join/deduplication; absent start and retry count; reuse hit/miss/ran/refused with no run attribution; partial/rotated JSONL; malformed spend prevents totals; true zero versus unavailable spend; cache tokens not double counted; expired quota and missing shared quota; malformed/released/stale leases; release/adoption mismatch; bounded enumeration and path/junction attacks; repeated reads leave fixture inputs unchanged.

### W460B — localhost server and operator instructions

Depends on reviewed W460A API. New files only:

```text
build/tools/operator_ui/server.mjs
build/tools/test_operator_ui_server.mjs
docs/OPERATOR_UI.md
```

Implement fixed assets/API, CLI root/port options, optional explicit engine root, coalescing, shutdown, and HTTP protections. Export `createOperatorServer({root,engineRoot,port,readSnapshot})` returning `{url,close}` for tests; CLI guard uses module URL so importing it does not listen. ReadSnapshot injection is tests-only, never a flag. Server tests use an injected fixture DTO and ephemeral port, so they need not wait for frontend asset creation; real asset availability is W460C acceptance. On Ctrl+C close only this server and its timers/sockets; do not signal producer processes. Docs describe launch/stop, source scopes, unknowns, costs, troubleshooting, and the absence of actions.

Acceptance: `node --check build/tools/operator_ui/server.mjs`

Acceptance: `node --test build/tools/test_operator_ui_server.mjs`

Required cases: loopback binding; spaces in root; port conflict; invalid neutral root; unknown/query traversal paths; GET/HEAD semantics; all mutation methods refused; foreign Host/Origin and upgrade refused; CSP/no CORS; schema-valid DTO; sanitized errors/log canaries; concurrent polls coalesce; controlled close; no disk writes or subprocess/network-provider calls. No package.json edit; launch with Node directly.

### W460C — static dashboard and integrated verification

Depends on reviewed W460A/B. New files only:

```text
build/tools/operator_ui/public/index.html
build/tools/operator_ui/public/app.js
build/tools/operator_ui/public/style.css
build/tools/test_operator_ui_integration.mjs
```

Implement screen behavior and refresh from sections 1/5. Fetch only same-origin snapshot API. Preserve selection, expansion and focus. No hidden action controls. The integration test imports the real aggregator/server, uses fixture copies, requests the real static files and API, validates the DTO/schema and checks before/after input inventories. It must not invoke production, resume, release, CLI provider clients, or mutate the real checkout's runtime paths.

Acceptance: `node --check build/tools/operator_ui/public/app.js`

Acceptance: `node --test build/tools/test_operator_ui_integration.mjs`

Acceptance: `node --test build/tools/test_operator_ui_snapshot.mjs build/tools/test_operator_ui_server.mjs build/tools/test_operator_ui_integration.mjs`

Acceptance: visual/manual browser check against fixture server at desktop and narrow width: fourteen stages, long error summary, blocked/pre-run attempt, stale refresh banner, unknown quota/cost, completed episode, keyboard table expansion, preserved focus, no unredacted canary strings. This is a UI check, not a production gate. Use existing browser tooling if available; no browser dependency added. Report missing browser verification explicitly rather than claiming visual acceptance.

Each implementation lane runs applicable affected tests under the normal lane harness after its own acceptance, on a fixed dispatch base. No test-registration/policy edits are included here. If release tooling requires registration of new files in an existing manifest, that is a separately reviewed integration write set; do not bypass a registry or expand these orders. The director reviews all three outputs before release. No lane commits unless its separately issued order explicitly permits them.

## 7. V2 boundary — separately designed safe actions

V2 retains the same observation API. An action request must bind channel, episode, job, run, stage/attempt, observed hashes, current authority/delegation, and lease owner; re-read immediately before dispatch and reject stale requests. The existing supervisor remains the single mutator. CLI stdout/error evidence must be redacted and surfaced, with no optimistic success. Explicit per-action operator confirmation, local session/CSRF protection, bounded idempotent dispatch and current authorization are part of that later design; the v1 server never silently upgrades into it.

Existing routes to assess (not to run or promise as generic buttons):

- `npm.cmd run resume` refreshes/reports the cursor; it is not production resumption. Normal production remains `npm.cmd run autopilot -- --watch`, with duplicate-owner checks in the owning supervisor workflow.
- There is no generic safe “retry stage” UI contract established here. A future retry must use the existing authorized recovery/supervisor CLI path for the typed failure, not directly run `npm run pNN`, kill a child, delete a receipt, or edit job state. If no suitable CLI entrypoint exists for a case, the UI action stays unavailable pending a separate engine order.
- Gate approval requires the actual gate-specific CLI and fresh independent review evidence. `production_mode.mjs --adopt-release` and `--reapprove-gates` are protected release/gate operations, not universal acceptance buttons. V2 must not synthesize approval records, re-pin gates as a side effect, or conflate a click with authority.

No v2 implementation files or execution authorization are included in W460A–C. The acceptance boundary for v1 is a useful, source-attributed, locally served observation view that leaves every input file and producer process untouched.
