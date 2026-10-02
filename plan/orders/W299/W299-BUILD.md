Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W299.astra.md

Implement order W299 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W299.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W299/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W299-READY-TO-SHIP: yes|no`.

## Original order (context)
Scope: Build-time implementation of one evidence-driven Gemini review scheduler.
Decision: Implement shared admission control and streaming tiered observation; never delegate acceptance to Gemini.
Authority: CONSTRAINT_PRODUCTION_MODELS.md keeps production decisions on Opus 5.5 and bounded work on Luna.
Boundary: Astra is build-time only; every Gemini/Gemma observation carries mayAccept=false.

1. Audit and qualification
Inspect build/config/llm_routing.json and build/config/provider_rate_limits.json, including geminiPerKeyModels.
Inspect build/tools/lib/{llm_rate_tracker,host_rate_limiter,provider_rate_limits}.mjs before adding another limiter.
Inspect build/tools/lib/{gemini_live_client,gemini_live_temporal,gemini_flash_temporal}.mjs and both existing qualification tools.
Inventory the 19 configured keys from GEMINI_API_KEY and numbered variables through _23; tolerate gaps.
Identify keys by secret-safe fingerprints; never log credentials, request URLs containing keys, or raw sensitive media.
Extend build/tools/qualify_gemini_live.mjs and qualify_gemini_flash_temporal.mjs with a resumable key-by-model matrix.
Make real, tiny-payload calls for every configured key/model; record validity, availability, latency and timestamps.
Capture sanitized 429 bodies, quota metric/scope, retry-after headers, retry details and provider request IDs.
Probe RPM/TPM boundaries with bounded, explicitly authorized ramps; count qualification traffic against production budgets.
Confirm RPD from authoritative quota evidence and observed exhaustion/reset where available; do not burn daily pools blindly.
For Live, test session creation, duration, simultaneous sessions, token accounting and reconnect behavior separately.
Test Live versus flash-lite quota coupling using controlled concurrent probes plus authoritative quota dimensions.
A successful tiny call does not establish a quota; mark unproved limits or independence as unknown.
Persist a sanitized evidence artifact with per-cell status, sources, observations and unresolved questions.
Update both configs only from evidence; retain provenance and configured-versus-verified status.
Do not invent TPM, session or concurrency limits where the supplied config omits them.

2. Shared scheduler and correctness
Implement one cross-process admission authority used by every review caller, including qualification tools.
Use transactional persistent storage with atomic reservations, leases, crash recovery and idempotent request IDs.
Index state by key/project and model; enforce additional shared quota scopes whenever evidence identifies them.
Apply safetyFactor=0.8 exactly once; treat configured limits as ceilings until stronger evidence establishes safe values.
Enforce RPM/TPM with conservative rolling-window guards as well as buckets; prevent boundary bursts.
Enforce RPD as a persistent daily counter resetting at midnight America/Los_Angeles, including DST transitions.
Reserve conservative input plus maximum output tokens before dispatch; reject or resize unbounded requests.
Reconcile usage without prematurely refunding uncertain, timed-out or abandoned provider calls.
Select the least-loaded eligible key using normalized quota pressure, in-flight work and cooldown state.
On 429, classify the quota scope and honor provider retry timing; use bounded jittered backoff if absent.
Persist daily exhaustion until the next LA reset; never rotate back into an exhausted project/model scope.
Enforce qualified Live session slots and reserve/replenish session token budgets before sending more media.
All processes must use this authority; fail closed if shared state or required quota evidence is unavailable.
Guarantee no locally admitted request exceeds known configured/verified budgets; external provider throttling remains possible.

3. Routing and pipeline integration
Route stills/contact strips to qualified gemma-4-31b-it or gemma-4-26b-a4b-it.
Size frame batches by measured token estimates plus output reserve; ~700+ tokens/frame makes Gemma TPM dominant.
Route video/audio clips to qualified gemini-3.5/3.1-flash-lite; choose the available evidence-backed model.
Promote Live to a concurrent first-class temporal lane only when independent usable capacity is demonstrated.
Prefer gemini-3.8-live, then its configured fallbacks; require gemini-live-media-review-v1 throughout.
If independence remains unknown, preserve guarded fallback behavior without claiming added throughput.
Reserve gemini-3.x-flash, configured at only 16 RPD/key, exclusively for final watch-through observations.
Use embeddings for dedupe/similarity before redundant review, with their own quota admission.
Stream candidate jobs as P05 produces work; dedupe by media hash, task contract and model/version.
Set adaptive concurrency from aggregate verified capacity, observed latency, token cost and qualified session slots.
Use bounded queues, deadline-aware backpressure and final-review reservations; do not wait for a whole episode batch.
Opus receives compact observations and owns final verdicts; Opus outage pauses at a checkpoint.

4. Required 25-minute throughput artifact
Publish an explicit workload scenario: 1,500 sampled frames, 300 five-frame Gemma requests, 100 fifteen-second clips.
Add 100 embedding requests and one final watch-through request; declare extra candidate traffic separately.
Budget Gemma at 4,000 tokens/request only if measured input plus capped output fits; otherwise recalculate batching.
For one Gemma model across 19 keys: 364.8 RPM, 194,560 TPM and 175,104 RPD after safety factor.
Thus 300 requests/1.2M tokens have a theoretical TPM floor of 6.17 minutes, before latency and rolling-window effects.
For one flash-lite model across 19 keys: 182.4 RPM, 3.04M TPM and 6,080 RPD after safety factor.
At a validated 30,000-token clip budget, 100 requests consume 3M tokens; context and media limits must also fit.
Embeddings provide 1,216 RPM and 12,160 RPD; verify any additional token restrictions before admission.
Conservatively flooring flash daily budgets gives 12 requests/key, 228 total; reserve the final request in advance.
Qualify full 25-minute watch-through support and token cost; otherwise declare a bounded segmented final-review plan.
Live starts at zero credited incremental capacity; shift N of the 100 clip jobs only after qualification, without double-counting.
Do not add model-name capacities until shared scopes are resolved; report remaining quota after probes and prior work.
These are planning ceilings, not completion promises; deliver measured queue time, latency and episode makespan.

5. Errors, tests and acceptance
Provide typed auth, unavailable-model, quota-unknown, RPM/TPM/RPD, session-limit, timeout and storage-outage errors.
Export per-key/model requests, reserved/actual tokens, daily balance, cooldowns, latency, queue age and Live sessions.
Add directly runnable Node tests for atomic multi-process admission, crash recovery, retries, DST resets and token reconciliation.
Add direct Node routing tests for tier selection, final-budget preservation, mayAccept=false and no production Astra/Sol routes.
Run integration suites across P05 streaming, temporal clients, shared limiter, Live contract and Opus checkpoint behavior.
Acceptance requires evidence-backed config diffs, reproducible test commands/results and a measured 25-minute workload report.
Primary risks: guessed quotas, shared-scope double counting, media-token underestimation and duplicate dispatch; unresolved risks block affected lanes.

## Credentials and live calls (director note)
Lanes have no provider keys. Build the live qualification as a CLI tool (e.g. build/tools/qualify_gemini_keys.mjs) that loads keys through the engine env loader, prints key labels only (GEMINI_API_KEY_N), never values, and writes evidence JSON. Test it with recorded fixtures in the lane. The director runs it live at integration and commits the evidence; config updates from that evidence happen in a follow-up mechanical step.

## Published per-key free-tier limits (user, AI Studio dashboard, 2026-10-02) — authoritative input
Every key has the same table. Record it in config as `publishedLimits` with source "user AI Studio dashboard 2026-10-02".
| Model | RPM | TPM | RPD |
|---|---|---|---|
| gemma-4-31b-it, gemma-4-26b-a4b-it | 30 | 16K | 14.4K |
| gemini-3.5-flash-lite, gemini-3.1-flash-lite | 15 | 250K | 500 |
| gemini-3.8/3.7/3.6/3.5-flash, gemini-3-flash, gemini-2.5-flash | 5 | 250K | 20 |
| gemini-2.5-flash-lite | 10 | 250K | 20 |
| gemini-embedding-2, gemini-embedding-1 | 100 | 30K | 1K |
| gemini-robotics-er-2-preview | 5 | 250K | 20 |
| gemini-3.5-transcribe (Live API) | 3 | 10K | 25 |
| Live: gemini-3.8-live, gemini-3.8-live-extended-thinking, gemini-3-flash-live | unlimited | 65K | unlimited |
| Live: gemini-2.5-flash-native-audio-dialog | unlimited | 1M | unlimited |
| Live: gemini-3.5-transcribe-live | unlimited | 20K | unlimited |
| TTS models | 3 | 10K | 10 |
| Tools: Maps grounding (3.5/3.1 flash-lite, 2.5 flash/lite, robotics-er) | - | - | 500 |
| Tools: Search grounding (Gemini 2 / 2.5 / default) | - | - | 1.5K |
Zero quota (never route): 2.x Pro, 3.1 Pro, all image/Veo/Lyria/Omni models, Gemini 2 Flash(-Lite), Computer Use.

## Ceiling policy (user: "if you hard code it so keys rotate and don't hit limits you can increase the ceilings")
Replace the blanket 0.8 safety factor. The scheduler enforces the published limits exactly per key x model with sliding
windows: RPM = published, TPM = 95%, RPD = 98% (LA-midnight reset). Admission control, not hope: a request is sent only
when its key has budget; 429 still triggers cooldown and is logged as a scheduler defect.

## Capabilities to qualify and register (live probe each; integrate only if the probe proves it)
1. Live models (unlimited RPM/RPD, 65K TPM): first-class concurrent lane for video/temporal review, not only fallback.
2. gemini-2.5-flash-native-audio-dialog (1M TPM, unlimited): probe text-out audio review (narration/music/SFX mix checks).
3. gemini-3.5-transcribe-live (unlimited): probe word-level timestamps; if present it is a free word-alignment route
   for NarrationAlignmentV1 (record fields; do not replace the existing alignment unless equal or better).
4. gemini-robotics-er-2-preview: probe object localisation (points / bounding boxes) on frames; register as the
   object-localisation route for tracked-annotation anchors (20 RPD x keys).
5. Maps grounding (500 RPD/key): probe place -> coordinates/verification for map-locator/map-route data provenance.
6. Search grounding (1.5K RPD/key): probe claim verification for the script-evidence stage (observer only).
7. Embeddings (100 RPM, 1K RPD): candidate dedupe/similarity.
Each becomes a registered capability with its probe evidence; downstream use is wired by the owning stage lanes.
- Baseline evidence: plan/orders/W271/BASELINE_FINDINGS.md and baseline_summary.json.
- From the W271 baseline: semantic-frame-review truncates at maxTokens 1500 (callout/chart/diagram) and gemma-4-31b-it returned 500/503 on keys 6/14/16. The scheduler must size maxTokens per task and retry 5xx on another key, then the next model tier, before BLOCKED.
