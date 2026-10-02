# Full-system readiness pass (2026-10-02)

## Decision
On 2026-10-02 the user stopped Video 1 (EP001, Titanic Works). Their words: "do a full clean of the architechture of the system how it works end to end making sure it is COMPLETELY working end to end and THEN run episode 1".

- **Budget:** live calls are authorised. The user's words: "you can do live calls to make sure all is fixed and working exactly as intended I give you the budget to do so not synthetic tests real tests".
- **Who does what:** Astra (Agent.Space) makes the decisions and reviews, which conserves Opus quota. Lanes do the work.
- **Kept:** EP001's script, voice-over, transcript and the other outputs of S01–S08. These are not redone.
- **Will re-run:** S09 onward, once the planner fixes land.

## Gap classes found while running Video 1 today
Each gap class becomes a workstream that sweeps the whole system, not just the one instance found.

1. **Capability access.** S09 planned zero 3D slots for an engineering-megaproject channel, so Poly Haven and NASA 3D were never used. This raises the general question: what can a planning or decision stage *not see*?
2. **Unbounded state growth.** Several files hit V8's ~512 MB string limit and crashed:
   - the gate manifest (537 MB);
   - the build delegation (502 MB);
   - `tool_invocation_log.json` (527 MB);
   - the S12 batch, which overflowed `JSON.stringify`;
   - the episode cursor.
3. **Reuse and resume discarding valid work.** Each fix to how S12 assembled its batch forced a full re-search (W255). The checkpoint is deleted at publish. An engine change did not change S12's reuse identity.
4. **Stalls and deadlines.** S12 waited on a review callback with streaming disabled, then idled until the deadline. A deadline then failed the whole stage instead of degrading it.
5. **Provider correctness.** DPLA read the rights from the wrong field. NASA picked thumbnails. Poly Haven used the wrong endpoint. Queries were too long. Most jobs were never reached because of duplicate requests (14,112 jobs for about 2,363 unique requests).
6. **Consistency between producer and consumer.** S13 rejected two S12 batches: slices referenced capped-out candidates, and entity groups had no alias. Stream consumers collided, and IDs were `[object Object]`.
7. **Ship and release.** Releases ran the test suites twice. Adopt did not migrate evidence and did not commit new evidence. A flaky test failed under load. The preflight was over-broad.
8. **Observability.** A watcher printed blanks for 1.5 h. A stall went unnoticed. "Not blocking" was assumed instead of checked in the code.

## Workstreams
Each workstream is one or more lanes. Each lane ends with live evidence, not only fixture tests.

- **R1 Capability-access audit (all stages, all channels).**
  - For every planning or decision stage, list the full capability inventory the engine has and diff it against what the stage's planner, prompt, schema or rules actually expose and allow. Stages in scope:
    - S06/S09 script and media plan;
    - S17 treatments;
    - S19–S22 sound, music and motion;
    - packaging, thumbnails, titles.
  - The inventory covers:
    - every provider by media type;
    - 3D;
    - maps and geodata;
    - charts;
    - HyperFrames registry components and treatments;
    - generated media;
    - SFX, music and ambience;
    - Gemini review;
    - YouTube excerpts;
    - logos and brands;
    - GIFs.
  - Fix it so decisions consider the whole inventory, routed by fit, never hardcoded to a niche.
  - Live proof: re-plan S09 for EP001 and show the plan uses the capabilities where they help the story.
- **R2 Scale and unbounded-growth audit.** Find every persisted JSON, log or ledger that grows with episodes, invocations or approvals. Segment, stream or bound each one, and add a CI size test. This includes W256 (invocation-ledger segments).
- **R3 Reuse and resume audit.** For every stage, ask whether a crash, ship, engine change or invalidation can throw away valid work, and whether a stale input can be reused. Build on:
  - the shared reuse-identity helper (W226);
  - S12 split into search and assembly (W255);
  - checkpoint retention.
- **R4 Stall and deadline audit for every long-running stage** (S05, S08, S12, S14, S15, S17, S23–S25 renders):
  - no idle waits while work is pending;
  - deadlines degrade with typed proofs, never kill completed work;
  - progress heartbeat and ETA.
- **R5 Providers.** W253A (4 providers, done) and W257 (all other providers, running). Add an early first-pass slot for each fitting provider.
- **R6 Producer/consumer contracts.** For every stage boundary S09→S30, validate the producer's output with the consumer's validator inside the producer (fail at publish, not one stage later). This includes the closed-loop consumers (W250).
- **R7 Ship and release.** Adopt commits the evidence it writes. Ship the held patches as one integrated, fully tested release. Run one real fast ship end to end.
- **R8 Integration of every held patch** (`.tmp/held/`) into one tree, conflicts resolved, full protected suites green.
- **R9 Observability.** One status command per episode: stage, progress, ETA, last error, stalls. Watchers verified on their first sample.
- **R10 Real end-to-end proof before EP001.**
  - Run a short real test episode (2–3 minute script) through S01–S30 with live providers, models and renders.
  - Then run a shadow S09–S30 of EP001 on a copy.
  - EP001 restarts at S09 only after both pass.

## Exit criteria (100% ready)
- Every R workstream is closed with live evidence.
- All held patches are integrated.
- The full protected suites are green.
- The short real episode has completed S01–S30 unattended.
- A shadow EP001 S09–S30 has passed every stage boundary with no manual intervention.
- Astra has reviewed the readiness report and answered "go".

## Astra review (2026-10-02, adopted as the plan of record)

## Decision: **NO-GO; expand and gate the plan**

`READINESS_20261002.md` identifies genuine failures, but “100% ready” is not demonstrable. Its two happy-path runs cannot establish failure recovery or multi-channel generality. Preserve EP001 S01–S08; do not restart production yet.

Evidence warrants architectural fixes: 537 MB manifests, 14,112 requests for ~2,363 unique requests, incorrect DPLA rights, and 1.5 hours of blank monitoring. “Deadlines degrade” must not permit rights, factual, security, or delivery gates to be bypassed.

## Revised ordered workstreams: lane-sized units

**Wave 0 — establish integration discipline before coding**

1. **Integration/contracts baseline — lane A.** Inventory `.tmp/held/`, dependency-order patches, freeze boundary schemas and acceptance tests. Opus owns merge order; Astra approves gates. Record release SHA, schema versions, evidence ownership, and rollback procedure. Do not defer integration to the end.

**Wave 1 — six isolated worktrees, parallel**

2. **R1 capability reachability — lane A.** Build the audit described below; patch planner exposure and routing.
3. **State/lifecycle — lane B.** Combine R2/R3: bounded `tool_invocation_log.json`, manifests and cursors; content/version-based reuse; durable checkpoints; concurrent-writer isolation; retention, disk quotas, orphan cleanup and disk-full recovery.
4. **Execution resilience — lane C.** R4 plus quota/cost accounting, spend ceilings, reservation under concurrency, rate limits, retries, circuit breakers, model/provider fallbacks, cancellation and safe failure. Test exhausted credits and unavailable providers.
5. **Provider/security/compliance — lane D.** R5 plus secret storage/redaction/rotation; attribution and licence provenance carried to final credits; excerpt and generated-media policies; expired URLs, revoked access and takedown handling. Unknown rights block publication.
6. **Contracts/observability — lane E.** Extend R6 to **S01–S30**, including control callbacks and delivery receipts. Add version compatibility, semantic invariants, idempotency and correlation IDs. Status must distinguish active, waiting, retrying and stalled.
7. **Render/audio infrastructure — lane F.** GPU/cloud provisioning, codec/font/plugin reproducibility, resource admission, preemption recovery and artifact transfer. Validate narration/music balance, clipping, captions, frame timing and cumulative audio drift.

**Wave 2 — reassign available lanes; prerequisites below**

8. **Packaging/delivery — lane D, after compliance contracts.** Thumbnail/title/description/credits validation; channel-specific OAuth, routing and policies; resumable upload, duplicate prevention, processing confirmation and explicit publication permissions. Use private/unlisted live uploads.
9. **Release/recovery — lane B, after integrated fixes.** R7: evidence migration, rollback, clean adoption and one real ship. Test crash/restart, deployment mid-run, concurrent episodes, TTL expiry and cleanup without deleting reusable artifacts.
10. **Cross-channel creative QA — lanes A/F.** Exercise engineering, archival/history and abstract/data-heavy niches; verify narrative fit, visual legibility, factual grounding and audio quality—not merely successful rendering.
11. **Qualification — all lanes, sequential integrated gates.** Protected suites → fault/soak tests → live S01–S30 short episode → copied EP001 S09–S30 → Astra review. This is the critical path; EP001 remains untouched.

## R1: audit reachability, not inventory alone

Create a traceable matrix:

**decision stage × narrative need × niche × capability × access path**.

Discover capabilities from implementations, registries, provider adapters and schemas—not prompts alone. Trace **availability → planner exposure → eligibility → selection → execution → QA**. Record exclusions and reasons. Include research, scripting, sourcing, fallback, review and delivery decisions.

Use independent capability-led and story-led test suites, including counterfactual prompts. Require every supported capability to have an executable probe and every relevant decision a tested route. Do not force token 3D usage.

## Tightened exit criteria

Predeclare numeric limits for spend, runtime, memory/disk, heartbeat delay, drift and quality. Require:

- Zero unresolved blocking defects or unexplained capability exclusions.
- Versioned live evidence tied to release SHA.
- Recovery preserves completed work; no duplicate charges/uploads.
- Expiry, concurrency, quota and disk faults pass.
- Both integrated runs finish unattended within limits, with final playback, rights, credits and delivery receipts verified.

## Lane map
- Wave 0: W260 integration baseline.
- Wave 1: W261 R1 capability reachability (absorbs W258); W262 state/lifecycle (W255 and W256 already running); W263 execution resilience; W264 provider/security/compliance (W257 already running); W265 contracts S01-S30 and observability; W266 render/audio infrastructure.
- Wave 2: packaging/delivery, release/recovery, cross-channel creative QA, qualification.

## Target architecture: sourcing-first, inventory then storyboard (user direction 2026-10-02, approved by Astra)

User (verbatim excerpt): "fetch candidates first check them aswell and see what can be used ... then it must fetch 3D and all other assets aswell ... THEN it does the storyboard or BEAT positioning based off of what it got ... each beat is getting a REAL allocation not a beat allocation before the REAL sourcing ... Make sure that each Step has EXACTLY what it needs from the previous step and those steps that CAN happen at the same time do ... The engine code should not be guessing ever ... hard wired no escape hatches"

### Astra review
**Approve sourcing-first, with two corrections:** source against narrative requirements before assigning visual treatments, and finalize a bounded, validated inventory—not every possible asset. “Episode 1 perfectly except cooldowns” is an acceptance target, not a defensible guarantee: provider failures, ambiguous rights, and editorial defects remain possible.

The supplied `stage_map.txt` supports the diagnosis: S09 produces `build/media_plan.json` before S10–S12 discover assets; music and SFX wait until S18; S21 waits for both. Your reported 14,112 jobs for roughly 2,363 unique searches indicate about **6× duplication**. These are architectural problems, although implementation profiling is still needed.

**A. Replace the cascade with this graph.** Each arrow represents a required artifact, not a global “previous stage finished” barrier.

| Stage | Inputs → outputs | Concurrency |
|---|---|---|
| 1. Bind and validate | Intake, policy, tool capabilities → immutable run configuration and input hashes | Provider checks, library indexing, template/renderer checks run together |
| 2. Establish narrative | Outline, transcript, evidence → approved script, claim/entity ledger, visual requirements | Outline permits speculative discovery; final script reconciles it |
| 3. Produce narration | Approved narration → audio, word alignment, actual duration | Runs alongside discovery and validation |
| 4. Discover inventory | Requirements, library index, provider capabilities → deduplicated candidate records | Footage, stills, 3D, maps/data, HyperFrames components, music/SFX libraries run independently |
| 5. Validate inventory | Candidate records → immutable usable inventory plus typed rejection/uncertainty records | Incremental rights, relevance, technical, and compatibility checks |
| 6. Allocate storyboard | Usable inventory, script, aligned narration → timed allocations and explicit gap records | Draft by chapter; finalize against inventory snapshot |
| 7. Resolve gaps | Gap records → additional validated assets or explicit unsatisfied requirements | Bounded wider searches, generation, custom 3D/data work; patch affected allocations |
| 8. Lock and compile | Complete allocations, assets, audio → locked storyboard, render graph, mix/cue plan | Chapter compilation; placement-specific music/SFX preparation |
| 9. Render and inspect | Render graph → chapter renders and QA results | Chapter rendering and QA overlap; repairs invalidate affected outputs |
| 10. Assemble and deliver | Passing chapters, mix → final master, final QA, delivery receipt | Packaging/checksums overlap where possible; completion requires final QA |

Discovery includes generated-media **capabilities, templates, and cached outputs**; expensive new generation waits for identified gaps. Similarly, inventory 3D assets early but commission bespoke scenes only when needed.

Narrative requirements contain subjects, claims, locations, dates, evidence references, visual intent, priority, and acceptable substitutions. They contain **no assigned shot counts, modality quotas, or fabricated asset IDs**. `scripts/EP###/beats.json` can describe narrative units without reserving footage slots. Search batches cover shared entities across units; one candidate can satisfy multiple requirements. Approved proxies can support allocation, but originals must validate before lock.

**B. Critical path and timing.** The path is:

`script → max(narration/alignment, sufficient validated inventory) → allocation → required gap resolution → lock → slowest chapter render/QA → assembly/final QA → delivery`

Start provider checks, library indexing, rights-cache lookup, entity discovery, template checks, and music discovery from the outline. Start final narration and script-specific sourcing immediately after script approval. S19/S20 should not wait for S18 to discover assets; exact cues require allocations.

For a 20–25-minute episode, an **illustrative engineering budget**, measured from approved script, is 10–25 minutes for parallel narration/inventory, 3–8 for allocation/compile, 0–20 for gaps, 8–25 for parallel render/QA, and 5–15 for assembly/delivery: **26–93 minutes**, excluding cooldowns and bespoke work. These are planning assumptions, not measured predictions. Benchmark provider latency, generation, render throughput, and the reported 30–55-minute shipping path before promising an SLA.

**C. Hard-wired means deterministic orchestration with explicit uncertainty.**

- Versioned schemas at every boundary; stable IDs, units, hashes, provenance, license evidence, and compatibility requirements. Never infer absent values.
- Exhaustive states such as `PENDING`, `RUNNING`, `SUCCEEDED`, `RETRYABLE_FAILURE`, `REJECTED`, `BLOCKED`; typed reasons and bounded retry transitions. Unknown rights remain unusable.
- Models assess relevance, propose treatments, and judge semantic quality. They select existing IDs and schema-defined options; code validates references, duration, coverage, permissions, and transitions.
- Persist model decisions and inputs. Cached replay can be deterministic; fresh model/provider responses cannot be guaranteed identical.
- A real allocation references a validated asset or executable treatment with available dependencies. Unresolved requirements prohibit lock.

**D. Prioritize durable execution.** Replace oversized mutable state files with indexed records, immutable manifests, and blob storage. Use canonical search keys, cached results, incremental validation, idempotent jobs, provider-specific concurrency limits, and hash-based invalidation. S13 should quarantine inconsistent records with precise reasons rather than force wholesale re-search. Predeclare review policy; ambiguous cases become explicit blocked outcomes. Make S29 depend on both S27 and S28—the supplied graph does not explicitly gate delivery on semantic/visual QA.

1. **Contracts lane:** schemas, identities, state machine, delivery gates.
2. **Execution lane:** durable scheduler, deduplication, caching, bounded retries, telemetry.
3. **Inventory lane:** concurrent adapters and incremental validation.
4. **Editorial lane:** requirements, real allocation, bounded gap repair.
5. **Delivery lane:** chapter parallelism, targeted repairs, shipping profiling.
6. **Acceptance lane:** Episode 1 benchmark plus crash-resume, malformed-batch, unavailable-provider, and missing-rights tests.
