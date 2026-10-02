## 1. Decisions

- **Decision:** Implement one shared, file-backed Gemini admission authority in `build/tools/lib/gemini_admission.mjs`; every Gemini/Gemma review, embedding, qualification, Live, and temporal caller must use it. **Reason:** `SYSTEM_INVENTORY.md` records duplicate sourcing and no shared Gemini admission; local limiters cannot prevent cross-process oversubscription.
- **Decision:** Use atomic lock-directory acquisition, append-only journal records, `fsync`, and atomic snapshot replacement; fail closed on storage errors. **Reason:** provides transactional reservations, crash recovery, idempotency, and multi-process safety without adding an unverified dependency.
- **Decision:** Apply the current ceiling policy, not the superseded blanket `0.8` factor: RPM = 100% of published, TPM = 95%, RPD = 98%, with RPD reset by America/Los_Angeles calendar date. **Reason:** the later user ceiling policy explicitly replaces the order’s earlier safety-factor instruction.
- **Decision:** Keep `gemini-3.x-flash` final-watch-through capacity at the configured 16 RPD/key until evidence proves a higher safe configured ceiling; reserve the final request before other use. **Reason:** the order explicitly identifies 16 RPD/key as the configured ceiling and requires final-review preservation.
- **Decision:** Reject requests with unknown project scope, unknown quota scope, unknown context/media capacity, or unbounded input/output estimates. **Reason:** the scheduler must guarantee no locally admitted request exceeds known ceilings.
- **Decision:** Use deterministic least-pressure key selection: normalized maximum of RPM/TPM/RPD pressure, then in-flight count, then cooldown state, then stable key fingerprint. **Reason:** avoids arbitrary rotation and makes selection reproducible.
- **Decision:** A successful provider response may reconcile estimated tokens only when authoritative usage is present; timeout, cancellation, abandoned lease, and uncertain 429 calls retain their reservation until daily/window expiry. **Reason:** prevents premature refunds and double spending.
- **Decision:** Gemini/Gemma outputs always contain `mayAccept: false` and the verifier rejects any observation that omits or changes it. **Reason:** `CONSTRAINT_PRODUCTION_MODELS.md` makes Gemini an observer only; acceptance remains an Opus 5.5 decision.
- **Decision:** Production decision routes remain only `claude-local/claude-opus-5-5` and Luna Codex A/B; remove Astra/Sol production entries from `build/config/llm_routing.json` and `build/config/worker_orchestration.json`. **Reason:** current inventory identifies Astra violations in both files.
- **Decision:** Route stills/contact strips to qualified `gemma-4-31b-it` then `gemma-4-26b-a4b-it`; route clips to qualified `gemini-3.5-flash-lite` then `gemini-3.1-flash-lite`; route embeddings to qualified `gemini-embedding-2` then `gemini-embedding-1`. **Reason:** preserves the order’s tiering while requiring qualification.
- **Decision:** Enable Live as a first-class temporal lane only for models with evidence-backed independent capacity, verified session slots, and verified session-token budgets; otherwise keep Live at zero incremental capacity. **Reason:** the order forbids claiming throughput when Live/flash-lite quota coupling is unresolved.
- **Decision:** Qualification probes use every configured `GEMINI_API_KEY` and `GEMINI_API_KEY_1` through `_23`, tolerate absent labels, and persist only labels plus truncated secret-safe fingerprints. **Reason:** the order identifies 19 configured keys with gaps and forbids credential logging.
- **Decision:** Qualification uses tiny calls by default; RPM/TPM/session ramps require `--authorize-ramp`, are bounded to three ramp levels, and count against the same scheduler budgets. **Reason:** avoids blindly burning daily pools while still testing explicitly authorized boundaries.
- **Decision:** The 25-minute artifact reports both requested workload numbers and scheduler-computed ceilings, marking the order’s `364.8 RPM / 194,560 TPM / 175,104 RPD` values as legacy/inconsistent with the current published-limit policy. **Reason:** published per-key limits produce different totals and must not be silently presented as executable ceilings.
- **Decision:** No prior draft diff is supplied in the context; no unreviewed draft changes are retained. **Reason:** only the attached plan and inventory are available for review.
- **Risk decision:** Unknown quota scopes, media-token underestimation, Live coupling, storage outage, and duplicate dispatch block the affected lane rather than triggering fallback guesses. **Reason:** these are explicitly identified release risks in the order and `SYSTEM_INVENTORY.md`.

## 2. Files

- **Create `build/tools/lib/gemini_admission_errors.mjs`.**
  - Export `GeminiAdmissionError`, `AuthUnavailableError`, `UnavailableModelError`, `QuotaUnknownError`, `RpmExceededError`, `TpmExceededError`, `RpdExceededError`, `SessionLimitError`, `GeminiTimeoutError`, `StorageOutageError`.
  - Each error has `{ code, message, retryable, requestId, keyFingerprint, model, quotaScope, retryAt }`.

- **Create `build/tools/lib/gemini_key_loader.mjs`.**
  - Export `loadGeminiKeys({ env = process.env, config })`.
  - Return `{ label, value, fingerprint, projectId }[]`; inspect only `GEMINI_API_KEY` and `_1`…`_23`.
  - Fingerprint is `sha256("gemini-key-fingerprint-v1:" + value).slice(0, 16)`.
  - Never return key values from CLI output, logs, evidence, or errors.

- **Create `build/tools/lib/gemini_admission.mjs`.**
  - Export:
    - `createGeminiAdmission({ stateDir, config, clock = Date, lockTimeoutMs = 5000 })`
    - `reserve({ requestId, task, model, candidates, projectId, inputTokens, maxOutputTokens, mediaTokens = 0, sessionTokens = 0, priority = "normal", deadlineAt })`
    - `markDispatched({ reservationId, dispatchAt })`
    - `reconcile({ reservationId, outcome, actualInputTokens, actualOutputTokens, actualMediaTokens, providerRequestId, quotaEvidence })`
    - `record429({ reservationId, status, bodySanitized, quotaMetric, quotaScope, retryAfterMs, retryAfterRaw, providerRequestId })`
    - `recoverExpiredLeases()`
    - `getMetrics({ model, keyFingerprint } = {})`
  - Reservation fields: `{ reservationId, requestId, keyFingerprint, keyLabel, projectId, model, quotaScope, reservedInputTokens, reservedOutputTokens, reservedMediaTokens, reservedSessionTokens, reservedRpd, expiresAt, state }`.
  - State keys: `schemaVersion`, `updatedAt`, `laDate`, `scopes`, `reservations`, `leases`, `journalOffset`.
  - Scope fields: `{ keyFingerprint, projectId, model, quotaScope, publishedLimits, effectiveLimits, rollingRequests, rollingTokens, dailyUsed, dailyLimit, cooldownUntil, inFlight, liveSessions, verifiedSessionSlots, verifiedSessionTokenBudget }`.
  - Enforce rolling RPM/TPM events plus one-second buckets, RPD, cooldowns, leases, idempotent `requestId`, and LA-midnight reset.
  - Unknown scope, missing state, malformed journal, or lock failure throws `StorageOutageError` or `QuotaUnknownError`.

- **Create `build/tools/lib/gemini_review_scheduler.mjs`.**
  - Export `createGeminiReviewScheduler({ admission, observer, embedding, config, clock })`.
  - Export methods:
    - `submit(job)`
    - `submitStream(asyncIterable)`
    - `dedupe({ mediaHash, taskContractHash, modelVersion })`
    - `reserveFinalReview(job)`
    - `getQueueMetrics()`
  - Job schema: `{ jobId, mediaHash, mediaKind, taskContractHash, modelVersion, tier, inputParts, estimatedInputTokens, maxOutputTokens, deadlineAt, finalReview = false }`.
  - Stream jobs as P05 produces them; dedupe on `{ mediaHash, taskContractHash, modelVersion }`; enforce bounded queues, deadlines, final-review reservations, and pause-on-Opus-outage checkpoints.

- **Modify `build/tools/lib/llm_client.mjs`.**
  - Change the Gemini entry point to accept:
    ```js
    callGemini({
      model,
      contents,
      generationConfig,
      requestId,
      task,
      projectId,
      keyCandidates,
      mediaHashes = [],
      mayAccept = false
    })
    ```
  - Call `reserve()` before HTTP dispatch, `markDispatched()` immediately before fetch, and `reconcile()` after response.
  - Reject `mayAccept !== false`.
  - Capture `usageMetadata`, sanitized 429 details, provider request IDs, retry headers, and latency.
  - Never log the request URL or API key.

- **Modify `build/tools/lib/gemini_live_client.mjs`.**
  - Route session creation, media send, reconnect, and close accounting through `gemini_admission.mjs`.
  - Export or preserve:
    - `createQualifiedLiveSession({ model, requestId, projectId, mediaBudget, maxDurationMs })`
    - `sendLiveMedia({ sessionId, mediaHash, estimatedTokens })`
    - `reconnectLiveSession({ sessionId })`
    - `closeLiveSession({ sessionId, outcome })`
  - Require `gemini-live-media-review-v1` and `mayAccept: false`.

- **Modify `build/tools/lib/gemini_live_temporal.mjs` and `build/tools/lib/gemini_flash_temporal.mjs`.**
  - Use `createGeminiReviewScheduler()` and the shared admission authority.
  - Export/preserve `reviewTemporalJob({ requestId, model, clips, taskContract, projectId })`.
  - Reject unqualified models and unbounded clip/token requests.

- **Modify `build/tools/lib/llm_rate_tracker.mjs`, `build/tools/lib/host_rate_limiter.mjs`, and `build/tools/lib/provider_rate_limits.mjs`.**
  - Preserve existing exports.
  - Add `isGeminiModel(model)` and `getGeminiAdmission(config)`.
  - Delegate Gemini reservations to `gemini_admission.mjs`; do not maintain a second Gemini counter or apply another safety factor.
  - Keep non-Gemini behavior unchanged.

- **Create `build/tools/lib/gemini_qualification.mjs`.**
  - Export:
    - `buildQualificationMatrix({ config, keys })`
    - `runQualificationCell({ key, model, probe, admission, transport, clock })`
    - `runAuthorizedRamp({ key, model, admission, transport, ramp })`
    - `sanitizeProviderEvidence({ status, headers, body, requestUrl, key })`
    - `writeQualificationEvidence({ outputPath, artifact })`
  - `QualificationEvidenceV1` fields:
    `{ schemaVersion, generatedAt, engineCommit, keyCount, cells, capabilities, unresolvedQuestions, workloadReferences }`.
  - Cell fields:
    `{ keyLabel, keyFingerprint, projectId, model, capability, status, sources[], startedAt, completedAt, latencyMs, requestCount, usage, publishedLimits, verifiedLimits, quotaEvidence[], retryEvidence[], sessionEvidence, independence, mayAccept:false, unresolvedQuestions[] }`.
  - Sanitize 429 bodies, remove credentials and URLs, retain only allow-listed headers: `retry-after`, `x-request-id`, `x-goog-request-id`, quota metric/scope fields.

- **Create `build/tools/qualify_gemini_keys.mjs`.**
  - CLI signature:
    ```text
    node build/tools/qualify_gemini_keys.mjs
      --fixture <fixture.json>
      --output <evidence.json>
      [--authorize-ramp]
      [--max-ramp-requests <integer>]
    ```
  - Live mode requires `--output`; ramp mode additionally requires `--authorize-ramp`.
  - Print labels only: `GEMINI_API_KEY`, `GEMINI_API_KEY_N`.
  - Use the engine key loader and shared admission authority.
  - Probe every model in configured `geminiPerKeyModels`, excluding the explicit zero-quota denylist.
  - Write no credentials, raw media, request URLs, or raw response bodies.

- **Modify `build/tools/qualify_gemini_live.mjs` and `build/tools/qualify_gemini_flash_temporal.mjs`.**
  - Replace independent key loops with `runQualificationCell()`.
  - Add resumable matrix identity `{ keyFingerprint, projectId, model, probeVersion }`.
  - Live probes separately record session creation, duration, simultaneous sessions, token accounting, reconnect, Live/flash-lite coupling, and independent-capacity verdict.
  - Flash probes separately record text/video/audio call latency, token usage, 429 scope, and retry behavior.

- **Create `build/contracts/gemini_scheduler.schema.json`.**
  - Define `GeminiReservationV1`, `GeminiObservationV1`, `QualificationEvidenceV1`, `QualificationCellV1`, `QuotaEvidenceV1`, `GeminiWorkloadReportV1`, and `GeminiErrorV1`.
  - `GeminiObservationV1` must require `mayAccept` with `"const": false`.
  - Required observation fields:
    `{ schemaVersion, observationId, requestId, task, model, keyFingerprint, mediaHashes, observedAt, findings, confidence, usage, providerRequestId, mayAccept:false }`.

- **Create `build/reports/gemini_25m_workload_v1.json` and `build/reports/GEMINI_25M_THROUGHPUT.md`.**
  - JSON fields:
    `{ scenarioId, durationMinutes:25, frames:1500, gemmaRequests:300, framesPerRequest:5, clips:100, clipDurationSeconds:15, embeddings:100, finalWatchThroughRequests:1, extraCandidateTraffic, tokenAssumptions, requestedOrderCeilings, computedAdmissionCeilings, measuredQueueTimeMs, measuredLatencyMs, measuredMakespanMs, unresolvedRisks }`.
  - Include the legacy order figures separately from computed ceilings; do not label them as admission limits.
  - Include final-review reservation and Live zero-incremental-capacity baseline.

- **Modify `build/config/provider_rate_limits.json`.**
  - Add:
    ```json
    "geminiAdmission": {
      "dailyResetTimeZone": "America/Los_Angeles",
      "rpmFactor": 1,
      "tpmFactor": 0.95,
      "rpdFactor": 0.98,
      "reserveOutputTokens": true,
      "requireKnownProject": true,
      "requireKnownQuotaScope": true,
      "stateDir": "build/state/gemini_admission",
      "finalFlashRpdPerKey": 16
    }
    ```
  - Add `publishedLimits` exactly from the user’s 2026-10-02 table.
  - Add `geminiPerKeyModels` as a label-to-model list without secret values.
  - Add `zeroQuotaModels` for 2.x Pro, 3.1 Pro, image/Veo/Lyria/Omni, Gemini 2 Flash(-Lite), Computer Use.
  - Do not invent omitted session, context, or concurrency limits.

- **Modify `build/config/llm_routing.json`.**
  - Add `geminiObserverRoutes` with `mayAccept:false`, the still, temporal, embedding, Live, robotics, maps, search, and transcription capability routes.
  - Add `qualificationEvidencePath`, `requiredQualificationStatus:"QUALIFIED"`, and `finalReviewReservation:true`.
  - Remove Astra/Sol from all production route allowlists; preserve only Opus 5.5 and Luna production decision routes.
  - Keep Gemini out of creative acceptance, allocation, treatment, and final-verdict routes.

- **Modify `build/config/worker_orchestration.json`.**
  - Remove `astra` and `sol` production entries.
  - Add Gemini observer tasks only with `mayAccept:false`, `admissionAuthority:"shared-gemini"`, and typed outage handling.
  - Keep Opus outage behavior as checkpoint pause and Luna fallback order as Codex A, Codex B, Agent.Space Luna.

- **Modify `build/config/provider_contracts.json`.**
  - Add Gemini response/request fields for `usageMetadata`, request IDs, retry headers, 429 body sanitization, and quota metric/scope extraction.
  - Mark API-key query parameters as forbidden for Gemini requests; use `x-goog-api-key` only in memory.

- **Modify `package.json`.**
  - Add:
    ```json
    "qualify:gemini": "node build/tools/qualify_gemini_keys.mjs",
    "test:gemini-admission": "node build/tools/test_gemini_admission.mjs",
    "test:gemini-routing": "node build/tools/test_gemini_routing.mjs",
    "test:gemini-qualification": "node build/tools/test_gemini_qualification.mjs",
    "test:gemini-workload": "node build/tools/test_gemini_workload.mjs"
    ```

- **Create direct Node tests:** `build/tools/test_gemini_admission.mjs`, `build/tools/test_gemini_routing.mjs`, `build/tools/test_gemini_qualification.mjs`, `build/tools/test_gemini_workload.mjs`.
  - Use fixture transports, temporary state directories, fake clocks, and no credentials.

- **Create director-only integration tests:** `build/tools/test_gemini_admission_process.mjs`, `build/tools/test_p05_streaming_integration.mjs`, `build/tools/test_temporal_clients_integration.mjs`, `build/tools/test_live_contract_integration.mjs`, `build/tools/test_opus_checkpoint_integration.mjs`.
  - These may spawn child processes and must not be run inside a lane.

## 3. Steps

1. Freeze the current branch and record hashes for `build/config/llm_routing.json`, `build/config/provider_rate_limits.json`, `build/config/provider_contracts.json`, `build/tools/lib/llm_rate_tracker.mjs`, `host_rate_limiter.mjs`, `provider_rate_limits.mjs`, `gemini_live_client.mjs`, `gemini_live_temporal.mjs`, and `gemini_flash_temporal.mjs`.
2. Inspect existing exports and callers in the three limiter files and all Gemini clients; preserve non-Gemini signatures and behavior.
3. Add the typed errors, key loader, schema, and fixture helpers.
4. Add the atomic state store: acquire lock, read/replay journal, validate schema, compute LA date, reserve, append+fsync, atomically replace snapshot, release lock.
5. Implement idempotent reservations and leases. A repeated `requestId` returns the existing reservation; conflicting parameters fail with a typed error.
6. Implement rolling RPM/TPM checks, one-second buckets, RPD, cooldowns, session slots, session-token budgets, and deterministic key selection.
7. Implement dispatch marking and reconciliation. Refund only known unused reservation amounts from authoritative successful usage; retain uncertain usage.
8. Update existing limiter modules to delegate Gemini work to the shared authority and verify no second Gemini counter remains.
9. Add Gemini client admission around every `generateContent`, Live session, temporal, embedding, and qualification dispatch.
10. Add mandatory `mayAccept:false` output validation and remove any acceptance/verdict interpretation from Gemini result handling.
11. Add configuration keys and published limits. Effective limits must be computed at runtime from published limits and configured ceilings; no hard-coded 19-key total may be used.
12. Implement the resumable qualification matrix using fixture transport first, then live transport. Record all cells, including unavailable/auth/quota-unknown cells.
13. Add bounded authorized ramps and separate Live session/reconnect/coupling measurements. Do not infer limits from a successful tiny call.
14. Add routing selection: Gemma for stills, flash-lite for temporal, embeddings before duplicate review, Live only after qualified independent capacity, and reserved final flash review.
15. Add streaming scheduler submission, media-hash/task-contract/model-version dedupe, bounded queues, deadline backpressure, and final-review reservations.
16. Add the 25-minute workload artifact with both legacy requested numbers and computed current-policy ceilings.
17. Remove Astra/Sol production routes and add static route validation for Opus/Luna-only production decisions.
18. Run all direct tests in the lane with fixture transports.
19. Have the director run child-process integration tests outside the lane, then run the live qualification CLI with credentials.
20. Commit sanitized qualification evidence. Apply config qualification-status updates only in the follow-up mechanical step, using evidence cells and never inferred limits.
21. Generate the measured throughput report. Mark affected lanes blocked if quota scope, Live independence, context capacity, or token accounting remains unresolved.

## 4. Tests

- **`build/tools/test_gemini_admission.mjs`**
  - Atomic reservations: create two controllers on one state directory; concurrently reserve 100 requests against a 1-RPM fixture; assert exactly one succeeds and 99 throw `RpmExceededError`.
  - Idempotency: reserve the same `requestId` twice; assert identical `reservationId` and one journal reservation.
  - Crash recovery: inject an expired dispatched lease; call `recoverExpiredLeases()`; assert state is `UNCERTAIN`, daily usage is not refunded, and a new request cannot use the retained amount.
  - Pre-dispatch recovery: inject an expired undispatched lease; assert reservation is released exactly once.
  - 429 retry: record a 429 with `retry-after: 17`; assert cooldown is at least 17 seconds and the same project/model scope is not selected.
  - Missing retry header: assert bounded jittered cooldown is persisted.
  - RPM/TPM boundary: assert a request is rejected when either rolling window or one-second bucket would exceed its effective ceiling.
  - RPD: assert usage persists through process reload and resets on LA calendar-date change.
  - DST: with fake clock, assert reset occurs across `2026-03-08T09:59:59Z → 10:00:00Z` and `2026-11-01T08:59:59Z → 09:00:00Z`, with no 24-hour arithmetic assumption.
  - Reconciliation: successful authoritative usage refunds only the unused estimate; timeout and abandoned calls refund zero.
  - Storage outage: make state directory unwritable; assert `StorageOutageError` and zero provider dispatches.
  - Metrics: assert exported metrics include per-key/model requests, reserved/actual tokens, daily balance, cooldowns, latency, queue age, and Live sessions.

- **`build/tools/test_gemini_routing.mjs`**
  - Still tiering: assert only qualified Gemma models are returned.
  - Temporal tiering: assert only qualified flash-lite models are returned unless qualified Live capacity exists.
  - Live gating: assert unknown independence returns zero incremental Live capacity.
  - Final budget: consume all but one configured flash RPD slot; assert one final-review reservation remains available and ordinary work is rejected.
  - Dedupe: submit identical media hash, task contract, and model version twice; assert one dispatch.
  - Observation contract: assert every result has `mayAccept === false`; assert `mayAccept:true` is rejected.
  - Production route scan: assert no production task, allowlist, or orchestration entry names Astra, `gpt-6-astra`, Sol, or a Sol model.
  - Decision ownership: assert Gemini tasks cannot emit `accept`, `verdict`, `allocation`, `treatmentId`, or final-delivery approval fields.

- **`build/tools/test_gemini_qualification.mjs`**
  - Key discovery: fixture environment containing gaps through `_23`; assert all present labels are found and absent labels are omitted.
  - Secret safety: assert output, evidence, errors, and sanitized bodies contain no key value or request URL.
  - Matrix resume: run once with an injected failure, rerun, and assert completed `{keyFingerprint, model, probeVersion}` cells are not dispatched again.
  - Tiny probe: assert every configured non-zero-quota key/model cell is attempted.
  - Ramp authorization: assert ramp without `--authorize-ramp` is refused; authorized ramp never exceeds configured request/time bounds.
  - 429 evidence: assert sanitized body, quota metric, quota scope, retry-after, retry details, and request ID are recorded.
  - Unknown limits: assert a successful tiny call sets verified status to `unknown`, not a fabricated quota.
  - Live evidence: assert session creation, duration, concurrency, token accounting, reconnect, and independence fields are present.
  - Observation contract: assert all fixture observations have `mayAccept:false`.

- **`build/tools/test_gemini_workload.mjs`**
  - Assert exact scenario fields: 1,500 frames, 300 five-frame Gemma requests, 100 fifteen-second clips, 100 embeddings, one final watch-through.
  - Assert extra candidate traffic is declared separately.
  - Assert the report contains both `requestedOrderCeilings` and `computedAdmissionCeilings`.
  - Assert the final flash request is reserved before ordinary flash work.
  - Assert Live contributes zero incremental capacity until qualification evidence says otherwise.
  - Assert no completion promise is generated; queue time, latency, retry count, and makespan are nullable until measured.

- **`build/tools/test_gemini_admission_process.mjs` — director only**
  - Spawn multiple independent Node workers sharing one state directory; assert total reservations never exceed the fixture RPM/TPM/RPD ceilings.
  - Kill a worker after dispatch; resume and assert the reservation is uncertain and not double-dispatched.
  - Assert journal replay and atomic snapshot recovery after a torn snapshot.

- **`build/tools/test_p05_streaming_integration.mjs` — director only**
  - Stream candidates one at a time; assert review dispatch begins before the full episode batch exists.
  - Assert duplicate media/task/model jobs dispatch once.
  - Assert Opus outage pauses at a checkpoint rather than substituting Gemini or Luna.

- **`build/tools/test_temporal_clients_integration.mjs` — director only**
  - Assert flash temporal requests reserve estimated input plus maximum output before dispatch.
  - Assert unbounded media requests are rejected.
  - Assert usage metadata reconciles token reservations.

- **`build/tools/test_live_contract_integration.mjs` — director only**
  - Assert Live requires `gemini-live-media-review-v1`.
  - Assert qualified session slots and session-token budgets are reserved and replenished.
  - Assert reconnect does not duplicate media accounting.
  - Assert Live observations have `mayAccept:false`.

- **`build/tools/test_opus_checkpoint_integration.mjs` — director only**
  - Assert Opus owns final acceptance and final verdict fields.
  - Assert Opus outage pauses at the persisted checkpoint.
  - Assert Astra/Sol/Gemini cannot satisfy the Opus decision checkpoint.

## 5. Acceptance

The lane must pass these commands without credentials:

```bash
node --check build/tools/lib/gemini_admission_errors.mjs
node --check build/tools/lib/gemini_key_loader.mjs
node --check build/tools/lib/gemini_admission.mjs
node --check build/tools/lib/gemini_review_scheduler.mjs
node --check build/tools/lib/gemini_qualification.mjs
node --check build/tools/qualify_gemini_keys.mjs
node build/tools/test_gemini_admission.mjs
node build/tools/test_gemini_routing.mjs
node build/tools/test_gemini_qualification.mjs
node build/tools/test_gemini_workload.mjs
node build/tools/test_provider_rate_limits.mjs
node build/tools/test_provider_contracts.mjs
node build/tools/test_architecture_regressions.mjs
node build/tools/test_execution_blueprint.mjs
```

The director must additionally run, outside the lane because child-process suites fail with `spawn EPERM` inside lanes:

```bash
node build/tools/test_gemini_admission_process.mjs
node build/tools/test_p05_streaming_integration.mjs
node build/tools/test_temporal_clients_integration.mjs
node build/tools/test_live_contract_integration.mjs
node build/tools/test_opus_checkpoint_integration.mjs
node build/tools/qualify_gemini_keys.mjs \
  --authorize-ramp \
  --output build/qualification/gemini_evidence_v1.json
```

Acceptance requires:

- All direct and director integration tests pass.
- `build/qualification/gemini_evidence_v1.json` is sanitized and contains no credentials or raw sensitive media.
- Every routed Gemini model/capability is `QUALIFIED`; unresolved required quota scopes block that lane.
- `build/reports/GEMINI_25M_THROUGHPUT.md` contains measured queue time, latency, retry count, and makespan, or explicitly reports `unmeasured`.
- No production route names Astra, `gpt-6-astra`, Sol, or a Sol model.
- No Gemini observation has `mayAccept:true`.
- No request dispatch occurs without a committed shared reservation.
- The final report ends with exactly:
  ```text
  WNNN-READY-TO-SHIP: yes|no
  ```

## 6. Out of scope

- Running live probes or handling production credentials inside the Luna lane; the director runs the qualification CLI and commits evidence.
- Qualification of non-Gemini media providers, provider contract migration outside Gemini, or the broader P00–P13 sourcing architecture.
- Enabling `object-3d`, treatment qualification, channel-profile construction, or the phoneme-alignment blocker from `STAGE_PLAN.astra.md` and `ADDENDUM.astra.md`.
- Replacing Opus final decisions, Luna bounded work, existing AssemblyAI transcription, ffmpeg/ffprobe delivery checks, or HyperFrames rendering.
- Increasing any quota above published/configured ceilings without a later evidence-backed configuration change.
- Treating Gemini/Gemma observations as acceptance, relevance adjudication, allocation, treatment selection, or final QA approval.


## Amendment 1

1. **Daily reset rule:** In `build/tools/lib/gemini_admission.mjs`, reset `state.dailyUsed` and each scope’s daily accounting only when the computed `America/Los_Angeles` calendar date changes. Use `state.laDate` as the stored date key. Do not reset on elapsed 24-hour intervals, UTC-date changes, offset changes, or DST transitions.

2. **Spring DST transition:** In `build/tools/test_gemini_admission.mjs`, change the spring assertion for:

   `2026-03-08T09:59:59Z → 2026-03-08T10:00:00Z`

   to require:

   - `state.laDate === "2026-03-08"` before and after the transition.
   - `dailyUsed` remains unchanged.
   - No RPD capacity is restored.
   - No reset event is recorded.

   These timestamps represent `01:59:59 PST → 03:00:00 PDT`; the Los Angeles calendar date remains March 8.

3. **Fall DST transition:** In `build/tools/test_gemini_admission.mjs`, change the fall assertion for:

   `2026-11-01T08:59:59Z → 2026-11-01T09:00:00Z`

   to require:

   - `state.laDate === "2026-11-01"` before and after the transition.
   - `dailyUsed` remains unchanged.
   - No RPD capacity is restored.
   - No reset event is recorded.

   These timestamps represent `01:59:59 PDT → 01:00:00 PST`; the Los Angeles calendar date remains November 1.

4. **Actual midnight acceptance cases:** Add calendar-date reset assertions to `build/tools/test_gemini_admission.mjs` at both DST-season midnights:

   - `2026-03-08T07:59:59Z → 2026-03-08T08:00:00Z`: Los Angeles March 7 to March 8; require `state.laDate` to change to `"2026-03-08"` and daily usage to reset.
   - `2026-11-01T06:59:59Z → 2026-11-01T07:00:00Z`: Los Angeles October 31 to November 1; require `state.laDate` to change to `"2026-11-01"` and daily usage to reset.

5. **Date calculation:** Implement the date comparison in `build/tools/lib/gemini_admission.mjs` with an `Intl.DateTimeFormat` calculation for `America/Los_Angeles`, producing an ISO `YYYY-MM-DD` value. The implementation must not derive reset timing by adding 24 hours or by comparing UTC dates.

6. **Spec correction:** Replace the DST test bullet in `plan/orders/W299/W299-DESIGN.astra.md` with:

   `DST: with fake clock, assert no RPD reset across 2026-03-08T09:59:59Z → 10:00:00Z and 2026-11-01T08:59:59Z → 09:00:00Z because the Los Angeles calendar date is unchanged; separately assert reset at Los Angeles midnight across each date boundary.`

7. **Acceptance interpretation:** The amended DST behavior is mandatory for `node build/tools/test_gemini_admission.mjs` and the shared admission implementation. W299 may resume implementation after applying these decisions.
