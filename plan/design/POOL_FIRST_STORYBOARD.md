# Pool-first media sourcing and placement (Video 2+)

**Status:** revised design only; no runtime, provider, or production-state changes.
**Scope:** Video 2 opts into pool-first with an explicit flow identity. Video 1 stays on the existing route.
**Decision:** adopt the approved simpler path. Keep S09’s schema-v3 timed slot plan and add deterministic coverageEntities; make S12 topic-pool-first while preserving slot aliases and lineage; make S13 publish the compact pool index and bounded shortlist. Preserve S15 exact-use review/global assignment, S16 apply, conditional S17 generation, S18 census, and the existing S21/S22 storyboard gates.

A descriptive pool tag or creative placement suggestion is never evidence that an asset is suitable for a specific beat. Rights, factual support, independent exact-use review, current final assignment, and gap-free census remain authoritative.

## 1. Current flow and stage disposition

Keep W90's 10-phase map and S01–S30 IDs. Implement the pool behavior inside the existing stages and workflow identities; do not merge S15–S18 or move final apply into S17.

| Stage | Current implementation / contract | Video 2 pool-first disposition |
| --- | --- | --- |
| **S08 provider preflight** | production/EXECUTION_MAP.json; provider capability lease and build/tools/lib/provider_essentiality.mjs evaluate the schema-v3 plan. | Keep the lease and freshness rules. W104-B makes provider requirements account for the selected flow and pool media classes while still checking the retained S09 slots. Bind the flow and plan/projection hashes into the capability fingerprint. |
| **S09 media plan** | build/tools/validate_media_plan.mjs:44-108, build/tools/bind_media_plan_intent.mjs, and engine/stages/S09/media-plan/media_plan_stage.mjs enforce schema-v3 items[], allocationId, rung chains, query families, fallback ladders, exact intervals, and full-duration coverage. | Keep those exact slot items and their current consumers. Add coverageEntities[], deterministically projected from beats plus the verified research/claim ledger, with entity IDs, type, normalized label, priority, evidence class, source/claim IDs, and referenced allocation/beat IDs. This is a sidecar projection and does not replace or reinterpret an item. Deterministic extraction is primary; at most one bounded Astra call may resolve a genuine ambiguity through the authorized route. No Opus coverage-extraction call and no Luna creative-author route. This does not change S21 storyboard routing. |
| **S10 library inventory** | build/tools/media_library_census.mjs inventories configured roots; build/tools/media_library.mjs currently has a binary MEDIA_DIR and local-path index. | Retain the stage, but Video 2 pool eligibility reads only the reconciled metadata-only channel index and current rights snapshot. W103 must contain/replace the binary writer and reader before cutover. |
| **S11 library review** | build/tools/author_library_review.mjs, build/tools/verify_library_review.mjs, and engine/stages/S11/owned-library-review/library_review_stage.mjs bind inventory and independent review. | Keep independent review. It establishes reuse eligibility, content identity, and current rights status; it does not declare exact beat suitability. Unknown, stale, expired, withdrawn, or unreachable rights are unavailable. |
| **S12 candidate acquisition** | build/tools/fetch_history_media.mjs:781-789,1094-1177 combines the additive entity inventory with per-allocation searches; the producer owns provider/pass coverage, rights, checkpoints, and complete-batch publication. | Make the primary route topic/entity-first using deduplicated S09 coverageEntities. Query the required provider/pass matrix by entity and media class. Preserve each candidate’s allocation aliases and source/query lineage so downstream slots can use it. Ordinary per-slot acquisition is removed; only a current, explicit bounded S15 gap frontier may request exact follow-up sourcing. Provider failure remains typed defer/diagnostics and cannot publish a usable partial batch. |
| **S13 pool index and shortlist** | build/tools/author_media_shortlist.mjs:159-198 runs deterministic bounded assignment with eligibility, reuse/spacing constraints, and optional hints. | Publish the compact hash-bound pool index and bounded candidate-per-slot shortlist. Descriptive tags may be reused only for identical content/tag-contract identity. An authorized visual triage may emit tags with mayAccept=false; tags cannot satisfy a beat. A placement-advisory artifact can only guide deterministic ranking/shortlisting here and exact-use review at S15. |
| **S14 review artifacts** | The S12–S14 workflow materializes current previews/contact strips/waveforms and reuses unchanged artifact hashes. | Keep the stage. Materialize only changed/missing artifacts required by the bounded shortlist and exact-use comparison. Preview/attachment bytes are transient; do not put them in the channel library, pool JSON, or author text. |
| **S15 media review** | engine/stages/S15/media-review/media_review_stage.mjs, build/tools/llm_review_media.mjs:708-722, and build/tools/verify_media_review.mjs:77-81,235-260 require independent exact selection review and globally valid assignment. | Keep exact-use review and global assignment. Review binds beat/allocation, candidate content hash, proposed usable interval, must-show/must-avoid and evidence intent, current rights, reviewer/model/prompt contract, artifacts, and run identities. Placement advice is context only. Producer, placement author, reviewer, and deterministic verifier identities remain distinct where required. Keep typed sparse recovery, conflict-core limits, and consumed-frontier stop behavior. |
| **S16 apply** | build/tools/fetch_history_media.mjs:1741-1750,1989-2006 rejects provisional/incomplete assignments and applies only the current final attestation. | Keep mandatory. Apply only S15’s current final globally valid assignment. Register metadata references; keep selected bytes episode-scoped and transient under existing retention rules. Never convert tags or placement proposals into acceptance. |
| **S17 generated residuals** | engine/stages/S17/generated-residuals/generated_residuals_stage.mjs:10-14; map S17 is conditional on terminal-attested eligible misses. | Keep optional and separate. Generate/register/independently review only explicitly eligible terminal residuals after source exhaustion. Preserve factual/evidence fail-closed rules and current review separation. |
| **S18 census** | build/tools/media_census.mjs closes media coverage and gates downstream creative work. | Keep deterministic, gap-free, hash-bound census. Bind the current plan, pool, overflow/gap ledger, rights snapshot, S15 assignment, S16 manifest, and S17 evidence when present. |
| **S19–S20 audio** | Current map runs music/SFX after S18; P7 concurrency is recorded as not implemented. | Leave contracts and order unchanged. Do not claim runtime parallelism with S12–S18. |
| **S21–S22 storyboard** | S21 owns bounded creative revisions/independent review; S22 owns lock, compile, geometry, render input, serialization, and verification. | S21 may receive census-bound placement hints but still binds every current census allocation exactly once and passes its existing review. S22 remains deterministic. Carry pool/rights/placement identity through storyboard lock and render input; never hand-edit build/data.mjs. |
| **S23–S30** | Existing composition, audit, guarded assembly, QA, delivery, and non-destructive close. | No pool-first authority change. Downstream render/delivery must remain bound to S18/S21/S22 current hashes. |

### Stage boundary rules

- S13 produces candidate facts, reusable tags, the compact pool index, and a bounded shortlist. None is a final selection.
- The placement advisory is a schema-checked hint artifact. It may rank/filter S13 options and focus S15 attention; it cannot assert rights, factual truth, acceptance, final assignment, or census coverage.
- S15 remains the only exact-use review/global assignment boundary. S16 remains the only final selection apply boundary.
- S17 is conditional generation; S18 is the deterministic coverage close. The census cannot pass from pool size or tags alone.
- A recovery loop re-enters only its exact authorized frontier. Rights, transport/defer, overflow, semantic miss, action-window deficit, and assignment conflict remain different typed states.

## 2. Identity and artifact contracts

### Flow and hash bindings

Use one explicit flowId per episode, such as legacy-per-slot-v1 or pool-first-v1. It binds episode, channel/strategy, profile, schema version, and the selected flow contract. No artifact from one flow can be mixed with the other.

Bind these identities through existing artifacts rather than adding a second approval authority:

- **S09 plan:** flowId, slot-plan hash, deterministic coverageEntities hash, verified-ledger/source hashes, and projection version.
- **S08 capability/preflight:** flowId, plan/projection hashes, required media classes/providers, and lease/fingerprint identity.
- **S12 batch and checkpoint:** flowId, S09 plan/projection hashes, ordered candidate content hashes, provider/pass completion matrix, source/query lineage, rights snapshot hash, and every allocation alias. Extend computeBatchHash; partial checkpoints remain non-usable.
- **S13 index/shortlist and S14 artifacts:** flowId, complete pool hash, per-entity slice hashes, rights snapshot, tag contract/attestation hashes, shortlist hash, and placement hash.
- **S15 attestation:** above identities plus exact beat/candidate/use interval, reviewer/model/prompt and artifact hashes, producer/reviewer run IDs, episode and purpose, and the required transmission-authorization evidence.
- **S16 manifest, S17 generated record, and S18 census:** exact current assignment/apply/generation lineage plus pool, rights, placement, overflow, and slot-plan identities. Missing S17 is explicit when the eligible residual set is empty.
- **S21 lock and S22 render input:** current census, pool, rights, placement, and storyboard lock/compile hashes. Downstream evidence cannot silently adopt a newer pool.

Always bind a placementHash: hash the current canonical advisory, or hash the canonical empty advisory when none exists. Rights hash and pool hash are separate fields and checks; neither substitutes for the other. Include these fields in recovery fingerprints and stage-journal input/output identities so changed bytes or rights invalidate only dependent work.

### Pool index and overflow contract

Draft schema name: pool-index.v1. Set additionalProperties:false at the top level and every nested object. The index is metadata only.

Required top-level fields:

- schemaVersion, flowId, episode, channelId, strategyId
- sourcePlanSha256, coverageEntitiesSha256, libraryIndexSha256
- tagContractSha256, tagAttestationSetSha256, rightsSnapshotSha256
- poolHash, slices[], overflowGaps[], createdAt

Each slice binds entityId, sliceId, stable deterministic ordering, items[], itemCount, and sliceSha256. A slice contains no more than 250 unique items. A larger result is paged into additional per-entity slices; a prompt receives at most 250 IDs/items per request. No producer may silently truncate an array to meet a cap.

Each item binds:

- stable poolItemId, candidateId, contentSha256, media type, duration, provider/catalog identity, and source record identity;
- one or more coverageEntityId values and allocationAliases[] carrying allocationId, entity/beat reference, and acquisition/query lineage. Aliases establish discoverability and traceability only, not placement acceptance;
- descriptive tags and their content hash, tag-contract hash, producer/reviewer/run IDs, model identity, attestation hash, and mayAccept:false;
- current rightsStatus, use scope, territory/attribution conditions, expiry/recheck time, evidence hash, and rights-snapshot reference;
- a safe re-fetch recipe containing a registered adapter ID, stable provider item ID, and canonical record URL. It must not contain signed/expiring media URLs, credentials, cookies, arbitrary fetch instructions, or binary data.

Every omitted candidate must be accounted for in a typed overflowGaps[] record with entity, media class, complete input-pool hash, included/omitted candidate IDs or a verifiable omitted-set hash, deterministic ordering/rule, omission reason, and next bounded frontier. Distinguish omitted-by-cap from true-empty, rights-blocked, transport-deferred, semantic miss, and unavailable source. poolHash binds all ordered slice hashes and the overflow ledger; sliceSha256 binds the ordered item/content/rights references.

Use positive durationSec and positive usable spans with outSec > inSec and outSec <= durationSec. Validate with code, not prose alone. Canonical record URLs must be HTTPS and must reject userinfo, query strings, and fragments; a generic URI format alone is insufficient. Re-fetch still rechecks bytes and current use rights. A changed content hash creates a new version and invalidates dependent tags, placement, exact-use review, and assignment.

Only the exact authorized Gemini vision task may receive transient image/frame attachments, with episode, purpose, provider, and transmission authority checked immediately before dispatch. Durable index/review JSON and creative-author text contain IDs, hashes, short descriptions, and rights references only; never binary data, thumbnails, contact strips, or signed URLs.

### Placement-advisory contract

Draft artifact name: placement-advisory.v1. It binds flowId, source plan/projection hashes, poolHash, rightsSnapshotSha256, and placementHash. Each proposal names an existing allocationId, candidate ID, requested interval, referenced coverage entity, and concise narrative-fit rationale. Each gap names an allocation, needed media/action/type, and a typed reason. The deterministic verifier rejects unknown IDs, stale hashes, out-of-range spans, missing rights, unsupported evidence claims, and over-cap output. A proposal or gap is advisory input; only S15 can accept an exact beat use and only S16 can apply it.

## 3. Metadata-only library and cutover gate

W103 is a **hard prerequisite to any Video 2 pool-first cutover**. A passing fixture or a design approval is not enough. The current conflict is concrete: build/tools/media_library.mjs copies applied bytes into build/media_library/media and indexes local paths; S16 calls registration after apply; build/tools/media_library_census.mjs reads the binary index. This conflicts with the zero-local-media retention rule in plan/orders/W22/W22-R.md and the lifecycle in build/config/disk_budget.json.

W103 must reconcile the writer and reader, define an atomic metadata pointer with a compare-and-swap/lock rule for concurrent updates, and prove these cutover conditions:

1. The persistent channel library contains only small metadata, hashes, rights receipts, tag attestations, and safe re-fetch recipes. User-owned originals may stay in their configured roots; episode downloads/previews/applied selections remain transient and follow existing eviction timing.
2. S10 can rebuild/validate its index from immutable metadata records and current eligible owned roots; it does not require a binary cache or stale local path.
3. S16 registration updates metadata only for pool-first. It does not create a cross-episode binary copy.
4. An unreachable publisher/rights record, expired/withdrawn licence, changed source bytes, or unknown rights status makes that item unavailable until revalidated. No old pointer implies permission.
5. Concurrent writers cannot lose entries or publish a pointer to incomplete records. Index replacement is atomic; orphan records are harmless and recoverable.
6. Tests prove the lifecycle retains no downloaded candidate binary in the persistent library and proves channel isolation, revalidation, hash drift invalidation, and index rebuild.

Until all six checks and the canonical S10/S16 gate pass, the pool-first route is not selectable for Video 2. Do not change the legacy flow’s retention behavior as an incidental part of this design; its migration is an explicit W103 scope and gate.

## 4. Replace estimates with shadow telemetry

There is no defensible cost or wall-clock estimate yet. The old table’s search/review call counts and minutes were hypotheses. Current evidence shows meaningful fanout: build/tools/fetch_history_media.mjs queries required providers/passes and may collect up to 80 candidates per item; build/tools/fetch_entity_inventory.mjs broadens image and video rungs; build/tools/llm_triage_candidates.mjs:47-54,183-197 sends one image per request. A real-plan note in build/tools/lib/llm_limits.mjs:27-33 records 119 plan items and 6,055 candidates. Four-image comparative limits belong to a separate review envelope and must not be used to price visual triage.

W110-A adds read-only shadow telemetry. Keep the current route as the production route while collecting comparable observations from the same immutable inputs/candidate evidence. Do not duplicate provider queries or reviewer judgments just to compare costs. Pool projections operate on already available plan/batch evidence; any live pool-first canary is a separately authorized later step.

Record, by episode/flow/stage/provider/model and bound input hashes:

- actual provider/search requests by entity, media type, required pass, pagination, cache hit, and completion status;
- candidate counts, bytes transferred, preview/attachment bytes, and reuse/materialization counts;
- vision/tag and exact-use request counts separately, images per request, retries, latency, and reviewer identity;
- stage and provider wall time, with p50/p95 across completed observations; do not mix typed cooldown wait with active work time;
- retry count, typed quota/transport defer, nextEligibleAt, and final disposition;
- requested/returned model and token usage; actual cost only when route telemetry provides it, otherwise unavailable;
- pool size, per-entity slice/overflow counts, exact-use acceptance/gap rates, assignment conflicts, and rights recheck outcomes.

Compare the observed legacy episode against a deterministic pool projection over the same source hashes. Label measured and projected fields separately; no inferred invoice or benchmark. Compare measured cost to the configured $2 episode ceiling in build/config/llm_routing.json:8-20,42. Shadow completion requires enough current observations to report actual p50/p95, retries, bytes, quota defers, and known/unavailable cost, with no duplicated judgment and no missed provider or rights state. W110-B cannot enable Video 2 until that report and W103’s hard gate pass.

## 5. Lane-sized implementation work orders

These are proposed, not dispatched by this design. Every order is path-bounded, works in its own .worktrees/<id> checkout through plan/tools/lane.sh, and has an offline acceptance command unless the card explicitly requires the final real-episode proof. Freeze W101’s interface before starting parallel schema work. Every Luna order declares max_output_tokens=4096, reserves at least 1536 tokens for its final response, and requires strict compact JSON only. Each report includes model/effort, protocol, authority mode, request/response IDs when available, exact usage or unavailable, status, changed paths, tests, evidence hashes, blockers, and next permitted action.

### W101 — freeze pool-flow interface and selector

**Paths:** build/contracts/pool_flow.schema.json; build/config/media_flow.json; build/tools/lib/media_flow_identity.mjs; engine/tests/pool_flow_contract.test.mjs.
**Dependencies:** none. Defines immutable flowId, the legacy/pool-first selector, common hashes, empty-placement hash, slice/overflow terms, and compatibility boundary used by W102/W103/W104.
**Acceptance:** node --test engine/tests/pool_flow_contract.test.mjs proves default legacy, explicit pool-first, no mixed-flow artifacts, and stable canonical identities.
**Output:** max 4096 tokens; reserve at least 1536; strict compact JSON.

### W102 — S09 deterministic coverage projection

**Paths:** build/tools/lib/entity_manifest.mjs; build/tools/bind_media_plan_intent.mjs; build/tools/validate_media_plan.mjs; engine/stages/S09/media-plan/media_plan_contract.mjs; engine/tests/coverage_entities.test.mjs.
**Dependencies:** W101. Runs parallel with W103 after W101 freezes the interface.
**Acceptance:** node --test engine/tests/coverage_entities.test.mjs covers verified-ledger/source references, repeated entities, deterministic IDs/priorities, missing/ambiguous inputs, preserved schema-v3 items, exact 0..duration slots, and stable projection hash. No network or Luna creative-author route.
**Output:** max 4096 tokens; reserve at least 1536; strict compact JSON.

### W103 — metadata-only library and rights reconciliation

**Paths:** build/tools/media_library.mjs; build/tools/media_library_census.mjs; engine/stages/S10/owned-library/library_stage.mjs; engine/stages/S16/apply-selections/apply_selections_stage.mjs; build/config/disk_budget.json; engine/tests/metadata_library_rights.test.mjs.
**Dependencies:** W101. Runs parallel with W102 after W101 freezes the interface. It is a hard cutover gate, not an optional follow-up.
**Acceptance:** node --test engine/tests/metadata_library_rights.test.mjs proves atomic concurrent pointer updates, no persistent candidate bytes, index rebuild, channel isolation, rights-unavailable on unreachable/expired records, and changed-hash invalidation.
**Output:** max 4096 tokens; reserve at least 1536; strict compact JSON.

### W104-A — bind pool identity into hashes and recovery

**Paths:** build/tools/lib/batch_hash.mjs; build/tools/fetch_history_media.mjs; build/tools/lib/stage_journal.mjs; build/tools/lib/autopilot_supervisor.mjs; production/EXECUTION_MAP.json; engine/tests/pool_batch_identity.test.mjs.
**Dependencies:** W101. May run alongside W102/W103 against the frozen interface.
**Acceptance:** node --test engine/tests/pool_batch_identity.test.mjs proves flow, coverage projection, pool, rights, placement, aliases, and changed candidate bytes alter only dependent identities; partial batches remain unusable.
**Output:** max 4096 tokens; reserve at least 1536; strict compact JSON.

### W104-B — S08/preflight and provider essentiality

**Paths:** build/tools/lib/provider_essentiality.mjs; build/tools/preflight_media_sources.mjs; engine/stages/S08/media-provider-preflight/media_preflight_stage.mjs; engine/stages/S08/media-provider-preflight/media_preflight_contract.mjs; engine/tests/pool_provider_preflight.test.mjs.
**Dependencies:** W101, W102, W104-A. Can proceed while W103 implements its isolated library writer.
**Acceptance:** node --test engine/tests/pool_provider_preflight.test.mjs proves required providers follow both retained slots and pool media classes, lease identity changes with flow/plan, and a defer never becomes a semantic miss.
**Output:** max 4096 tokens; reserve at least 1536; strict compact JSON.

### W104-C — S12 core topic-pool harvest

**Paths:** build/tools/fetch_entity_inventory.mjs; build/tools/fetch_history_media.mjs; build/tools/lib/media_pool_adapter.mjs; engine/stages/S12/candidates/candidates_contract.mjs; engine/tests/pool_harvest.test.mjs.
**Dependencies:** W102, W103, W104-A, W104-B. No cutover use before W103 passes.
**Acceptance:** node --test engine/tests/pool_harvest.test.mjs proves entity-first queries, stable allocation aliases/lineage, provider-order determinism, complete pass matrix, typed defer, atomic complete-batch publication, and exact checkpoint resume.
**Output:** max 4096 tokens; reserve at least 1536; strict compact JSON.

### W104-D — isolated maps/diagrams/3D catalog adapters

**Paths:** build/tools/media_adapters/maps/; build/tools/media_adapters/diagrams/; build/tools/media_adapters/three_d/; build/tools/tests/fixtures/pool_catalog/; engine/tests/pool_catalog_adapters.test.mjs.
**Dependencies:** W104-C adapter interface. May run in parallel with W105 after that interface is frozen; catalog failure cannot block independent ready S12 classes.
**Acceptance:** node --test engine/tests/pool_catalog_adapters.test.mjs proves source/type/provenance/rights normalization, deterministic IDs, and typed unavailable/defer behavior without a partial usable batch.
**Output:** max 4096 tokens; reserve at least 1536; strict compact JSON.

### W105 — S13 pool index, descriptive tags, and bounded shortlist

**Paths:** build/tools/author_media_shortlist.mjs; build/tools/llm_triage_candidates.mjs; build/contracts/pool_index.schema.json; build/contracts/pool_overflow.schema.json; engine/stages/S13/media-shortlist/shortlist_stage.mjs; engine/stages/S14/review-artifacts/review_artifacts_stage.mjs; engine/tests/pool_index_shortlist.test.mjs.
**Dependencies:** W104-C; W104-D is required before catalog adapters are enabled for cutover.
**Acceptance:** node --test engine/tests/pool_index_shortlist.test.mjs proves <=250 items per slice/request, explicit overflow, stable index under provider-order changes, no signed URL/binary persistence, mayAccept=false, and changed/missing-only S14 materialization. Also cover empty/partial pools and stale rights.
**Output:** max 4096 tokens; reserve at least 1536; strict compact JSON.

### W106 — placement-advisory artifact

**Paths:** build/contracts/placement_advisory.schema.json; build/tools/author_placement_advisory.mjs; build/tools/verify_placement_advisory.mjs; engine/stages/S13/media-shortlist/shortlist_stage.mjs; engine/stages/S15/media-review/media_review_stage.mjs; engine/tests/placement_advisory.test.mjs.
**Dependencies:** W105. Creative author routing uses only the live approved allowlist; deterministic code validates and hashes output.
**Acceptance:** node --test engine/tests/placement_advisory.test.mjs rejects invented IDs, changed pool/rights/slot hashes, invalid spans, unsupported fact claims, unknown routes, and over-cap output; a weak suggestion becomes a gap.
**Output:** max 4096 tokens; reserve at least 1536; strict compact JSON.

### W107 — preserve S15 exact-use review and global assignment

**Paths:** engine/stages/S15/media-review/media_review_stage.mjs; build/tools/llm_review_media.mjs; build/tools/verify_media_review.mjs; bounded frontier/assignment tests.
**Dependencies:** W104-C, W105, W106; W103 rights schema must be current.
**Acceptance:** node --test engine/tests/pool_exact_use_review.test.mjs covers distinct producer/placement-author/reviewer/verifier identities, exact content/use/right hashes, global conflict-core bound, reviewed-alternative reuse, provider defer, action-window/rights typing, and consumed-frontier replay refusal.
**Output:** max 4096 tokens; reserve at least 1536; strict compact JSON.

### W108-A — S16 final apply

**Paths:** build/tools/fetch_history_media.mjs; build/tools/media_library.mjs; engine/stages/S16/apply-selections/apply_selections_stage.mjs; engine/stages/S16/apply-selections/apply_selections_contract.mjs; engine/tests/pool_apply.test.mjs.
**Dependencies:** W107. S16 remains mandatory and accepts only current S15 FINAL_SELECTED assignment.
**Acceptance:** node --test engine/tests/pool_apply.test.mjs rejects provisional, self-reviewed, stale-rights, changed-byte, mixed-flow, and mismatched placement/pool identity; metadata-only registration is required for pool-first.
**Output:** max 4096 tokens; reserve at least 1536; strict compact JSON.

### W108-B — optional S17 generated residuals

**Paths:** engine/stages/S17/generated-residuals/generated_residuals_stage.mjs; engine/stages/S17/generated-residuals/generated_residuals_contract.mjs; build/tools/register_generated_media.mjs; build/tools/verify_generated_media.mjs; build/tools/llm_review_generated_media.mjs; engine/tests/pool_generated_residuals.test.mjs.
**Dependencies:** W108-A. Conditional branch only after exact terminal-attested eligible misses.
**Acceptance:** node --test engine/tests/pool_generated_residuals.test.mjs proves the zero-generation path, eligibility, registration, independent review, and refusal for factual/evidence gaps or incomplete exhaustion.
**Output:** max 4096 tokens; reserve at least 1536; strict compact JSON.

### W108-C — S18 pool-aware census

**Paths:** build/tools/media_census.mjs; engine/stages/S18/media-census/media_census_stage.mjs; engine/stages/S18/media-census/media_census_contract.mjs; engine/tests/pool_census.test.mjs.
**Dependencies:** W108-A and W108-B when generation is needed; otherwise the current explicit no-generation attestation. W103 must pass for cutover.
**Acceptance:** node --test engine/tests/pool_census.test.mjs proves gap-free current slots and rejects stale/missing pool, rights, overflow, apply, placement, or generation identity.
**Output:** max 4096 tokens; reserve at least 1536; strict compact JSON.

### W109 — S21/S22 storyboard binding

**Paths:** engine/stages/S21/storyboard-cycles/storyboard_stage.mjs; engine/stages/S21/storyboard-cycles/storyboard_contract.mjs; engine/stages/S22/storyboard-lock-compile-render-input-bridge/bridge_stage.mjs; engine/stages/S22/storyboard-lock-compile-render-input-bridge/bridge_contract.mjs; build/tools/storyboard.mjs; engine/tests/pool_storyboard_binding.test.mjs.
**Dependencies:** W108-C plus current S19/S20 prerequisites. No claim of P7 runtime concurrency.
**Acceptance:** node --test engine/tests/pool_storyboard_binding.test.mjs proves exact-once census allocations, stable lock/compile/render-input hashes, no source drift, and unchanged deterministic S22 ownership.
**Output:** max 4096 tokens; reserve at least 1536; strict compact JSON.

### W110-A — shadow telemetry and read-only comparison

**Paths:** build/contracts/pool_shadow_telemetry.schema.json; build/tools/episode_metrics.mjs; build/tools/pool_shadow_compare.mjs; engine/tests/pool_shadow_telemetry.test.mjs.
**Dependencies:** W101 identity interface. Can be implemented alongside W102–W109; it must not issue extra provider queries or duplicate reviews.
**Acceptance:** node --test engine/tests/pool_shadow_telemetry.test.mjs proves measured/projected fields stay distinct, reports p50/p95, retries, bytes, defers, cost-unavailable handling, and binds all observations to current hashes.
**Output:** max 4096 tokens; reserve at least 1536; strict compact JSON.

### W110-B — Video 2 cutover and real proof

**Paths:** build/config/media_flow.json; production/EXECUTION_MAP.json; build/audit/production_readiness_registry.json (read-only); normal supervisor-owned Video 2 runtime evidence.
**Dependencies:** W103 and W101–W110-A implementation acceptance all pass; measured shadow report has the required telemetry; W109 passes.
**Acceptance command:** npm.cmd run autopilot -- --watch for the authorized Video 2 inbox job; verify its current S01–S30 evidence, non-destructive close, and production-readiness registry record. Require no manual state/source repair in normal flow and no false completion. This is the first real-flow proof, not permission to relabel the system PRODUCTION_PROVEN.
**Output:** max 4096 tokens; reserve at least 1536; strict compact JSON.

### Work-order DAG

- **W101 → W102, W103, W104-A**: these three implementation lanes run in parallel after the schema/identity interface is frozen.
- **W102 + W104-A → W104-B**. W103 can run in parallel with W102/W104-A/W104-B.
- **W102 + W103 + W104-A + W104-B → W104-C**. **W104-C → W104-D**; W104-D can then run alongside W105 against the frozen adapter interface.
- **W104-C → W105 → W106 → W107 → W108-A → W108-B (conditional) → W108-C → W109**. W108-C uses S16 plus explicit no-generation evidence when S17 is not entered.
- **W110-A** can proceed in parallel after W101 and must not duplicate provider or review work.
- **W110-B** is the final merge/cutover: it requires W103’s hard gate, all required implementation acceptance, current telemetry, and the full S01–S30 proof for Video 2.

A pass at W110-B proves only that current Video 2 run. Production-proof promotion remains governed by build/audit/production_readiness_registry.json and its repeatability/context requirements.
