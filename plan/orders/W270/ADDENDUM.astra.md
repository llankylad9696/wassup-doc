# Decision

**Approve the addendum, with a migration and a conditional Hoover restart—not an unconditional Episode 1 release.**

The design is directionally correct, but three gates remain hard blockers:

1. **Phoneme alignment:** current S05 evidence proves word timing, not a durable `NarrationAlignmentV1` phoneme artifact. `STAGE_PLAN.astra.md` I and `SYSTEM_INVENTORY.md` both identify this gap.
2. **Provider contracts and probes:** the inventory still has unknown query limits, codecs, technical fields, and response details. No new live requests were made. `build/config/provider_contracts.json` and `build/tools/lib/provider_clients.mjs` need to become authoritative contract implementations.
3. **Executable 3D:** `object-3d` is disabled, and W258 found zero `model3d` slots plus a failed visual review. Poly Haven/NASA discovery without an executable render treatment is unusable. See `plan/orders/W258/W258.report.md`, `build/config/treatment_registry.json`, and `STAGE_PLAN.astra.md` I.

The target restart can occur Monday night **only if the qualification canary passes**. The 26–93 minute estimate remains a planning envelope, not a demonstrated SLA. W249 measured the existing sourcing problem at 14,112 provider/query jobs yielding 406 unique IDs, and S09/S12 show 32/45 and 19 failures respectively.

---

# 1. Hardened decision architecture

## Ownership

| Decision | Owner | Enforcement |
|---|---|---|
| Channel visual signature | Channel builder proposes; user approves | `ChannelProfileV2` approval and hash |
| Treatment capability status | Code and qualification harness | `TreatmentQualificationV1`; registry status |
| Semantic requirements | P01/P03 deterministic code, with Astra only resolving supplied ambiguity | `ScriptPackageV2`, `VisualRequirementSetV1` |
| Candidate and data sourcing | P04/P05 code and providers | `CandidateV2`, `DataSourceLedgerV1`, rights/technical checks |
| Treatment selection | Astra, constrained to supplied opportunity/treatment/candidate IDs | P07 schema and ID resolver |
| Frequency, spacing, density, timing | Deterministic validators | P07 allocation validator |
| Tracking success | Tracking worker against the selected real clip | `TrackingResultV1`; failed tracking means no tag |
| Gap widening and fallback | Code; Astra can rank supplied options | P08 gap receipt |
| Render execution | P10/P11 deterministic compiler and renderer | `RenderGraphV2`, render and QA manifests |
| Script prose | Opus only | Remove non-script Opus routes |
| Media/treatment decisions by Luna | Prohibited | Remove or reject those routes |

The existing `STAGE_PLAN.astra.md` G rule that Opus may not select assets, treatments, providers, or allocations should remain. The same restriction must apply to channel-builder output after user approval: the builder proposes a profile; it does not silently activate it.

---

## Channel builder

This is a **channel-level tool**, not P00–P13.

### Outputs

Add:

```text
ChannelProfileProposalV1
ChannelEvidenceV1
ChannelProfileV2
```

`ChannelProfileV2` should contain:

```json
{
  "profileId": "video-1",
  "version": 2,
  "status": "APPROVED",
  "registrySnapshotHash": "...",
  "competitorEvidenceRefs": ["evidence-..."],
  "visualSignature": {
    "essentialRules": [],
    "optionalRules": [],
    "forbiddenTreatments": [],
    "overlayStyle": {},
    "pacing": {},
    "densityLimits": {}
  },
  "providerPriorities": {},
  "rightsPolicy": {},
  "musicSfxStyle": {},
  "qualificationRefs": [],
  "fallbackPolicy": {}
}
```

Each essential rule needs more than `minCount`:

```json
{
  "ruleId": "sig-map-location-change",
  "scope": "location_change",
  "trigger": {
    "event": "place_change",
    "requiredFields": ["place", "coordinates"]
  },
  "treatmentFamily": "map",
  "candidateTreatmentIds": ["map-route", "globe-corridor"],
  "minCount": 1,
  "maxCount": 3,
  "minSpacingMs": 18000,
  "minDurationMs": 2500,
  "cooldownGroup": "map",
  "requiredDataKinds": ["coordinates"],
  "fallbackTreatmentIds": ["map-locator"],
  "mustBeMeaningful": true,
  "qualificationRequired": true
}
```

### Builder validators

The builder must reject a profile when:

- an essential treatment is disabled, unqualified, missing, or forbidden;
- an essential rule has no executable fallback;
- its required data kind cannot be produced by the registry;
- its frequency rules cannot be satisfied by the script structure;
- required treatments have no qualified render path;
- profile rights or delivery requirements conflict with the registry;
- competitor evidence is absent or unsupported;
- a proposed treatment is only a designed-scene label with no executable block/provider.

The builder may use competitor/outlier analysis to produce evidence, but must retain only observations and provenance—not competitor media as episode assets.

---

# 2. Treatment opportunity hardening

The Opus design needs four corrections.

## A. Do not infer visual facts from prose

These rules require inventory or media confirmation:

- “named object visible in footage” must first become a **tracking candidate**, not an unconditional tracked tag;
- a lower third requires a known entity identity, but does not require the entity to be visible;
- before/after requires two comparable states and compatible assets;
- a map requires verified place/coordinate data;
- a chart requires typed values, units, source, and claim linkage;
- a 3D reconstruction requires a subject, reconstruction basis, and disclosure policy.

P03 should derive opportunities from script semantics, but P05/P07 must determine whether the visual precondition exists.

## B. Add signature provenance and satisfaction state

Use a new `TreatmentOpportunityV2`:

```json
{
  "opportunityId": "opp-...",
  "ruleId": "sig-3d-per-chapter",
  "beatId": "beat-...",
  "chapterId": "ch-...",
  "sourceSpan": {
    "claimIds": [],
    "wordIds": [],
    "phonemeStart": 8800,
    "phonemeEnd": 14300
  },
  "trigger": {
    "type": "mechanism_explanation",
    "evidenceRefs": ["claim-..."]
  },
  "purpose": "explain diversion tunnel geometry",
  "dataRefs": ["claim-...", "entity-..."],
  "requiredness": "SIGNATURE_MANDATORY",
  "candidateTreatmentIds": ["object-3d", "diagram"],
  "fallbackTreatmentIds": ["designed-scene"],
  "timing": {
    "earliestMs": 8800,
    "latestMs": 14300,
    "minDurationMs": 4200
  },
  "inventoryQuery": {
    "assetKinds": ["model3d", "dem", "chart-data"],
    "protectedContext": ["Hoover Dam", "construction", "1930s"]
  },
  "status": "UNRESOLVED"
}
```

Use typed `dataRefs`; do not allow arbitrary unproven `data` blobs.

P06 must report separate satisfaction columns:

- `baseCoverage`;
- `signatureCoverage`;
- `overlayCoverage`;
- `dataCoverage`;
- `qualifiedTreatmentCoverage`;
- `terminalGap`.

A beat having usable footage must not make a mandatory signature opportunity appear satisfied.

## C. Split P07 into explicit base and overlay transactions

### P07a — Base and signature layer

Select:

- base candidate or executable designed/3D treatment;
- mandatory signature treatments;
- their source/data IDs;
- timing envelopes;
- fallback chain.

### P07b — Overlay layer

Only after the base clip is fixed, select:

- lower thirds;
- stat callouts;
- annotations;
- tracked tags;
- labels and arrows.

P07b should produce `OverlayResolutionV1`. A tracked annotation is committed only when:

```text
selectedCandidateId
+ sourceMediaHash
+ trackerVersion
+ trackingResult
+ confidence/coverage threshold
+ transform mapping
```

all validate against the chosen clip. A failed tracker is a typed treatment failure, not permission to place an untracked tag.

Tracking must run after any crop, speed change, or other transform that changes the coordinate space, or emit an explicit source-to-render transform.

## D. Add deterministic treatment validators

P07 must reject:

- an unregistered or unqualified treatment ID;
- a treatment whose capability snapshot differs from P00;
- an opportunity with no valid source span;
- mandatory signature deficits;
- repeated treatment IDs in prohibited succession;
- violations of min/max spacing or cooldown groups;
- excessive overlay density;
- unreadable duration based on word/phoneme timing;
- chart/map treatments without validated data;
- before/after without paired comparable inputs;
- tags without successful tracking;
- treatments whose parameters do not validate against their treatment schema.

Astra may rank only the enumerated `opportunityId`, `candidateId`, `treatmentId`, and parameter options supplied in its request.

---

# 3. Treatments to qualify before Episode 1

“Enabled” in the current registry is not the same as visually qualified. Existing enabled treatments such as `map-route`, `map-locator`, `chart`, `diagram`, `comparison`, `designed-scene`, and `stat-callout` still need qualification evidence if they are essential to the profile.

## Required for an engineering-megaprojects channel

| Treatment/family | Decision | Reason |
|---|---|---|
| `object-3d` | **Mandatory blocker** | Essential for structure, mechanism, scale, and cutaway explanations. Currently disabled; W258 failed visual review. |
| `camera-rig-depth-stack` | **Mandatory supporting path** | Provides the 2.5D/depth treatment for stills, diagrams, and fallback scenes. |
| `count-up` | **Mandatory** | Key measurements, quantities, dates, costs, and scale need an executable stat animation. |
| One animated chart family: `animated-bar-chart`, `mk-line-graph`, or equivalent | **Mandatory** | Static `chart` alone does not satisfy the channel signature for changing quantities or comparisons. |
| `tracked-annotation` | **Mandatory** | Engineering footage benefits from machine, structure, and component identification. |
| `map-route` and `map-locator` | **Mandatory qualification** | Already enabled, but must be rendered and visually reviewed against real coordinate data. |
| `globe-corridor` | **Recommended for Hoover; mandatory if selected by the profile** | Useful for river, supply, route, and regional-scale explanations. Not every episode requires a globe. |
| `map-choropleth` | **Conditional** | Required only when the narrative contains geographic comparison or regional values. It is not a universal signature requirement. |
| `before-after-wipe` | **Conditional but high value** | Required for construction phases and before/after comparisons if selected by the profile. `comparison` is an available fallback. |
| `comparison-split` | **Conditional** | Useful for design alternatives and old/new comparisons; qualify if the signature uses it. |

## Not Episode 1 blockers

| Treatment | Decision |
|---|---|
| `parallax-zoom`, `parallax-unzoom` | Not essential; `still-motion` can cover the base motion path. Qualify later unless the profile explicitly requires them. |
| `push-in`, `pull-back-reveal` | Not essential; useful polish, not a channel-defining capability. |
| `rack-focus`, `camera-dolly-zoom` | Not essential for the first episode. |
| `decline-chart` | Qualify only for decline/trend-specific stories. |
| `number-wheel`, `split-flap-board` | Optional signature variants, not required for the core channel. |

### Qualification artifact

Each treatment family needs:

```text
TreatmentQualificationV1 {
  treatmentId,
  registryHash,
  engineCommit,
  fixtureId,
  inputManifestHash,
  renderHash,
  outputProbe,
  timingChecks,
  dataFidelityChecks,
  visualReview,
  performanceMetrics,
  knownLimitations,
  verdict,
  qualifiedAt
}
```

Qualification must use real representative inputs, render at the delivery profile, and include structural plus visual review. For `object-3d`, test both a real Poly Haven/NASA asset and the approved procedural/designed fallback. Do not mark it qualified merely because a model file was downloaded.

---

# 4. Full ordered implementation lane list

Legend: **Now** means it can run in parallel with unrelated lanes immediately. “Keep” means retain the existing work; “redo” means its evidence is insufficient for the new contract.

| # | Lane-sized unit | Dependencies | Now | Mapping |
|---:|---|---|:---:|---|
| 1 | Freeze W260 integration baseline, branch, and retained Hoover S01–S08 hashes | None | Yes | **W260 keep** |
| 2 | Add `RunConfigV1`, artifact manifest, content hashes, work-unit keys, common errors | None | Yes | H1 |
| 3 | Convert supervisor persistence to artifact references and append-only journal | 2 | Yes | **W262 keep/merge** |
| 4 | Add idempotent page/candidate/allocation/render checkpoints and bounded retries | 2–3 | Yes | **W263 keep/merge** |
| 5 | Add capability registry status model: enabled, qualified, blocked, deprecated | None | Yes | H2 |
| 6 | Add `TreatmentQualificationV1` harness and visual-review receipt | 5; render baseline | Yes | **W261 redo/extend** |
| 7 | Qualify core treatments: 3D, depth stack, count-up, animated chart, tracking, maps | 6 | Yes | Episode 1 blocker |
| 8 | Build competitor/outlier evidence collector and `ChannelProfileProposalV1` | 5 | Yes | New channel builder |
| 9 | User approval, profile validation, profile hash, and registry snapshot | 5, 8 | After 8 | New channel builder |
| 10 | Extend all provider contracts with request, response, rights, technical, query, and error fields | 2 | Yes | **W265 keep/redo** |
| 11 | Run one-request live probes and fixture probes for every enabled provider | 10 | Yes | **W257 keep/redo** |
| 12 | Implement provider-specific query builders, limits, protected context, and canonical query keys | 10 | Yes | **W268 keep/merge** |
| 13 | Replace S12 batch orchestration with page/candidate frontiers | 3, 4, 10, 12 | After 12 | **W255 merge into P04** |
| 14 | Convert S06 into `ScriptPackageV2` with claims, entities, eras, places, actions, aliases, and exclusions | 2 | Yes | H4/H5 |
| 15 | Add `NarrationAlignmentV1` adapter and phoneme aligner | 2, retained S05 | Yes | H2 |
| 16 | Add the phoneme gate and validate retained Hoover audio/transcript | 15 | After 15 | H3 |
| 17 | Add P03 deterministic requirement and treatment-opportunity derivation | 9, 14, 16 | After 9/16 | H6 |
| 18 | Add P04 visual/data/3D/audio discovery and `MotionOptionLedgerV1` | 11–13, 17 | After 17 | P04 |
| 19 | Add `CandidateV2` normalization and malformed/unknown-field quarantine | 10 | Yes | H10 |
| 20 | Add rights, technical, relevance, capability check workers | 19 | After 19 | H11; **W264 feeds policy** |
| 21 | Add P06 inventory summary, coverage matrix, signature gate, and terminal gaps | 20 | After 20 | H12 |
| 22 | Add P07a base/signature allocation with constrained Astra options | 16, 17, 21 | After 21 | H13 |
| 23 | Add P07b overlay resolution, tracking execution, density, spacing, and readability validators | 22 | After 22 | Addendum |
| 24 | Add P08 bounded widening, generated/designed fallback, and gap receipts | 12, 21–23 | After 23 | H14 |
| 25 | Split audio discovery from final music/SFX cue placement | 16, 18, 22 | After 22 | H15; **W266 feeds** |
| 26 | Add P10 lock/compile, foreign-key checks, treatment parameter schemas, and asset closure | 22–25 | After 24/25 | H17 |
| 27 | Add chapter render, HyperFrames execution, invalidation, and chapter QA | 26 | After 26 | H18; **W266 keep/extend** |
| 28 | Add final concat, post-concat watch-through, delivery verification, and standards audit | 27 | After 27 | H19 |
| 29 | Add finalization, retention, and cleanup receipt | 28 | After 28 | P13 |
| 30 | Run synthetic, malformed-provider, rights, crash-resume, no-fabricated-ID, tracking-failure, and 3D reachability tests | 2–29 | Parallel as fixtures land | H20 |
| 31 | Run Hoover chapter canary from retained post-voice boundary | 16, 21–27 | After gates | Restart gate |
| 32 | Run full Hoover restart and record wall-clock/provider/quota/render metrics | 31 pass | Monday target | Release |

### Existing lane disposition

- **W255 S12 reassemble:** merge into P04 page/candidate frontiers. Do not retain its batch/global retry behavior.
- **W257 provider audit:** retain its audit data, but redo live probes and contract validation. The inventory says no fresh requests were made.
- **W261 capability reachability:** retain the intended coverage, but redo against `ChannelProfileV2`, opportunity generation, and actual 3D reachability. `SYSTEM_INVENTORY.md` reports no W261 report in this worktree; that artifact must be restored or regenerated.
- **W268 provider query strategies:** merge into provider-specific query builders and protected-context widening.
- **W260 integration baseline:** keep as the migration base.
- **W262 state:** keep and merge into `RunConfigV1`, artifact journal, and supervisor state.
- **W263 resilience:** keep the retry/checkpoint architecture; redo acceptance with provider pagination, tracking, and render-node crash tests.
- **W264 compliance:** keep rights and policy logic; relocate it into P05/P09/P12.
- **W265 contracts:** keep as the starting contract migration; expand to the full `CandidateV2` and `QueryVariantV1` fields.
- **W266 render/audio:** keep ffmpeg, ffprobe, HyperFrames, and audio validation; add treatment qualification and render-graph dependency checks.

The “W267-READY-TO-SHIP” statement in `SYSTEM_INVENTORY.md` is not sufficient release evidence because the same file records architecture-regression and execution-blueprint test failures, no new live probes, and missing W261 evidence.

---

# 5. Hoover restart schedule

## Friday, October 2

Run in parallel:

- L1–L13 infrastructure, state, contracts, probes, and query builders;
- L14–L16 retained script and phoneme qualification;
- L5–L8 capability registry, treatment harness, and channel-builder proposal.

No sourcing restart yet.

## Saturday, October 3

Complete:

- approved `ChannelProfileV2`;
- core treatment qualifications;
- retained Hoover phoneme alignment;
- synthetic P03–P08;
- provider pagination crash-resume test;
- malformed rights/MIME/direct-URL tests.

## Sunday, October 4

Run:

- Hoover P00–P06 validation from retained S01–S08;
- P04/P05 real inventory discovery;
- one chapter through P07–P12;
- visual review of 3D, map, chart, count-up, and tracking treatments.

## Monday, October 5

Start the full Hoover restart only if:

- `RunConfigV1` is valid;
- phoneme alignment passes;
- required provider contracts/probes pass;
- the approved channel signature is satisfiable;
- every mandatory treatment has a qualified route;
- P06 shows real inventory for base and signature opportunities;
- the chapter canary passes render and visual QA;
- no mandatory opportunity is silently downgraded.

If any of those fail, the correct action is a typed `BLOCKED`/`CAPABILITY_UNAVAILABLE`/`NO_COVERAGE` result—not a restart using old S09/S12 assumptions.

---

# Main risks

1. **Signature overconstraint:** “3D every chapter” and “map at every location change” can become impossible if the script lacks a valid subject or coordinates. Rules need triggers, semantic purpose, and approved fallback paths.
2. **False 3D compliance:** downloaded models do not equal executable 3D. W258 already demonstrated this failure mode.
3. **Tracking after transforms:** a tracker result from the source clip may be invalid after crop, speed, or resize unless the transform is recorded.
4. **Data fabrication:** charts, maps, and 3D reconstructions must carry claim/source/data provenance; P08 must not invent missing facts.
5. **Qualification inflation:** registry `enabled: true` must not be interpreted as visually approved.
6. **Monday schedule risk:** the deadline is feasible for a gated Hoover restart, not for proving every optional treatment and provider. Keep optional treatments out of the critical path.
7. **Evidence gaps:** W261 is reportedly complete but absent from this worktree, and the inventory records failed regression tests. Restore those artifacts before treating the plan as closed.
