## Decision

**Approve the sourcing-first architecture as the final design, with a migration rather than a rewrite.** Restart Hoover Dam after the retained S01-S08 outputs, but only after three qualification blockers are closed:

1. The retained narration must have validated word **and phoneme** alignment. Current evidence proves word-derived transcript timing in S05, but not a durable phoneme artifact.
2. Every provider contract used by the run must declare its request, response, rights, media, and technical fields. The inventory currently marks several codec, size, and query details as unknown.
3. The channel profile must expose an executable 3D capability. W258 confirms that S09 generated zero `model3d` slots, while the current treatment registry still marks `object-3d` disabled. Fetching Poly Haven or NASA models without a supported render treatment would only create unusable inventory.

The current flow has structural evidence of waste and fragility: S09 had 32 failures out of 45 records, S12 had 19 failures and 5 interruptions, and W249 reports 14,112 provider/query jobs producing only 406 unique IDs. The target architecture’s 26–93 minute estimate is a planning estimate, not a measured SLA, but the artifact DAG should remove most duplicate searches and global waits.

## A. New execution stages

The new stages use content-addressed artifacts and an append-only artifact journal. Every schema is versioned. A stage is complete only when its declared output manifest validates against the schema and all referenced artifact hashes exist.

The common error vocabulary is:

`SCHEMA_MISMATCH`, `MISSING_FIELD`, `AUTH_UNAVAILABLE`, `RATE_LIMIT`, `TRANSPORT_FAILURE`, `PROVIDER_SHAPE_ERROR`, `UNKNOWN_RIGHTS`, `TECHNICAL_REJECT`, `RELEVANCE_REJECT`, `NO_COVERAGE`, `CAPABILITY_UNAVAILABLE`, `QUOTA_EXHAUSTED`, `RENDER_FAILURE`, `QA_FAILURE`, and `STALE_CHECKPOINT`.

Each error contains `code`, `stageId`, `unitId`, `providerId` where applicable, `retryClass`, `attempt`, `inputHashes`, and `recoveryAction`. Unknown data is never converted to a guessed value.

| ID and name | Exact inputs and outputs | Model/provider use and concurrency | Checkpoint and failure handling | Current mapping |
|---|---|---|---|---|
| **P00 Bind and qualify** | Inputs: job manifest, retained S01-S08 evidence, channel profile, capability registry, provider registry/contracts, policy files, engine commit, tool manifests. Outputs: `RunConfigV1` with `runId`, `episodeId`, `channelId`, profile hash, policy hash, capability snapshot, provider contract hashes, delivery profile, and input hashes; `ProviderQualificationV1`; `LibraryIndexV1`; `ToolCapabilitySnapshotV1`. | Deterministic code. Provider probes, owned-library indexing, template checks, ffmpeg/ffprobe checks, and HyperFrames checks run concurrently. Unit: provider, library root, tool, or template. | Checkpoint each probe/root/tool. Retry transport and rate limits with bounded backoff. Missing credentials become `AUTH_UNAVAILABLE`; a missing provider set for a required kind blocks the run. No provider is removed. | Reuses S01-S04 and S08. S07 becomes an internal acknowledgement, not a stage. S10 indexing moves here. |
| **P01 Establish script and evidence** | Inputs: retained `scripts/EP001/script.md`, narration text, transcript source, research files, domain strategy, channel profile, standards, claims/sources. Outputs: `ScriptPackageV2`: `scriptHash`, ordered `chapters`, narrative `beats`, `claims`, `entities`, `entityAliases`, `era/place/action context`, source references, pronunciations, negative context, and standards status. | Opus may write or revise script prose and structured script fields. Opus may not select assets, treatments, providers, or allocations. Astra may perform a structured completeness/ambiguity review. | Unit: chapter or script revision. A schema or evidence failure returns to the script producer. Existing valid script is reused by hash; no Opus call is made. | Splits S06. Reuses S06’s evidence workflow and validators after converting them to `ScriptPackageV2`. |
| **P02 Produce narration and alignment** | Inputs: `ScriptPackageV2`, retained narration audio, pronunciation dictionary, audio policy. Outputs: `NarrationAlignmentV1`: audio hash, duration, sample rate, word records with `wordId`, text, start/end, confidence, phoneme records with `phonemeId`, symbol, word ID, start/end, confidence, chapter boundaries, and alignment provenance. | Existing AssemblyAI output may be reused for word timing. A local phoneme aligner or an explicitly qualified free alignment route produces phonemes. No downstream timing artifact may be created until this validates. | Unit: audio hash plus chapter/word frontier. Retry transport. Missing phoneme timing is `MISSING_FIELD` and blocks timing-dependent work; it cannot fall back silently to word timing. | Moves S05 after S06. For Hoover, validate and augment the retained S05 transcript rather than retranscribing. |
| **P03 Derive contextual requirements** | Inputs: `ScriptPackageV2`, `NarrationAlignmentV1`, capability snapshot, visual policy. Outputs: `VisualRequirementSetV1`, `AudioRequirementSetV1`, and `RequirementDerivationReceiptV1`. | Deterministic extraction uses structured entities, claims, dates, places, actions, and negative context. Astra resolves genuinely ambiguous context by selecting fields from the script/evidence options. It may not invent an entity, era, place, or asset ID. | Unit: requirement. Ambiguity becomes `BLOCKED_CONTEXT`; affected requirements can be repaired without rebuilding unrelated requirements. | New stage. Replaces the keyword-driven portion of S09. |
| **P04 Discover candidates and executable options** | Inputs: requirements, `RunConfigV1`, provider qualification, provider contracts, library index, capability snapshot, audio requirements. Outputs: append-only `QueryLedgerV2`, `CandidateLedgerV2`, `MotionOptionLedgerV1`, `DataSourceLedgerV1`, and `DiscoveryFrontierV1`. Candidate kinds include video, still, document, archival, map, 3D model, chart/data source, music, SFX, HyperFrames option, owned asset, and eligible generated capability/cache. | Routing and query construction are code. Providers run concurrently within provider limits; units are requirement-provider-query-page and candidate download/normalization. Music/SFX discovery runs beside visual discovery. No storyboard allocation occurs here. | Checkpoint each query variant, page, candidate, and download. Completed pages are never re-searched. Rate limits defer only the affected provider frontier. An empty normalized result is a typed provider failure, as required by the current contract behavior. | Replaces S12. Reuses adapter dispatch in `build/tools/lib/provider_clients.mjs`, but replaces its batch orchestration and query construction. S17’s generation capability discovery moves here; expensive generation waits for P08. |
| **P05 Validate and commit inventory** | Inputs: `CandidateLedgerV2`, requirements, provider contracts, media policy, channel technical profile, downloaded originals/proxies, `ToolCapabilitySnapshotV1`. Outputs: immutable `UsableInventoryV2`, `RejectionLedgerV2`, `UncertaintyLedgerV1`, and `CandidateCheckV1` records. | Deterministic rights/provenance/technical checks run in parallel with media downloads. Gemini may observe supplied images/video/audio; Astra adjudicates complex relevance cases. Neither model may create fields or select unprovided IDs. | Unit: candidate ID plus check type. Rights unknown is `UNKNOWN_RIGHTS` and unusable. Technical failure rejects only that candidate. Vision timeout is retryable; repeated ambiguity remains `BLOCKED`, never accepted by default. | Merges S11, S13, S14, S15, and S16. Reuses current review policy and provider adapters, but removes the shortlist/apply global barriers. |
| **P06 Summarize real inventory** | Inputs: `UsableInventoryV2`, requirements, rejection/uncertainty ledgers, capability snapshot. Outputs: `InventorySummaryV1`, `CoverageMatrixV1`, and `InventoryGateV1`. Key fields: per-requirement usable IDs by kind, duration/coverage, rights state, technical state, relevance score, provider, treatment options, and unresolved gaps. | Deterministic. Runs per chapter and streams summaries as candidate validation completes. It cannot report coverage from rejected, pending, or proxy-only records. | Unit: requirement/chapter inventory frontier. A stale candidate invalidates only affected summary rows. The inventory gate fails closed if a required kind has no usable route. | New stage. Replaces S18’s media census and becomes the mandatory predecessor of storyboard allocation. |
| **P07 Allocate storyboard from inventory** | Inputs: `ScriptPackageV2`, `NarrationAlignmentV1`, `InventorySummaryV1`, `CoverageMatrixV1`, channel profile, capability snapshot, visual policy. Outputs: `StoryboardAllocationV1`, `BeatAllocationV1`, `AllocationGapV1`, and `StoryboardDraftV1`. Each allocation contains `beatId`, `start/end`, `sourceCandidateId` or executable treatment ID, modality, evidence role, treatment parameters, and rationale. | Astra makes complex allocation decisions only among validated candidate IDs and registered treatment IDs. Code enforces timing, references, capabilities, and no fabricated IDs. Chapter allocation streams independently after its inventory summary is complete. | Unit: beat allocation. A failed beat is retried independently. No lock is possible with an unresolved required gap. | Replaces S21’s pre-sourcing storyboard and absorbs the allocation part of S09. |
| **P08 Resolve targeted gaps** | Inputs: `AllocationGapV1`, unmet requirements, current inventory, query ledger, provider capabilities, free-tier generation profile, treatment registry. Outputs: inventory delta, `GapResolutionV1`, patched allocations, and `TerminalGapLedgerV1`. | Code widens provider queries. Astra selects among newly validated candidates/options. Generation is allowed only through an enabled free route and only for eligible residuals. No Opus or Luna decision calls. | Unit: gap. Widening is bounded; prior successful queries are not repeated. Provider exhaustion becomes terminal for that provider/query frontier. Free quota exhaustion is explicit `QUOTA_EXHAUSTED`. Evidence/action gaps cannot be silently generated. | Replaces S15 recovery, S17 generated residuals, and the old re-search behavior in S12. |
| **P09 Plan and apply music/SFX** | Inputs: script, alignment, audio candidate inventory from P04/P05, final beat allocations, music/SFX policy, owned audio libraries. Outputs: `MusicPlanV2`, `SfxPlanV2`, `AudioCuePlanV1`, music/SFX manifests, and rights receipts. | Candidate discovery runs alongside P04. Final cue placement runs after P07/P08. Astra selects existing IDs/options; deterministic code applies fades, levels, cue timing, and provenance. AI33 remains unavailable unless a free qualified route is explicitly enabled. | Unit: cue or track. Missing audio is allowed only where policy says silence is valid. Rights or timing mismatch blocks that cue, not the full episode. | Splits S19 and S20. Their early discovery work moves to P04; final timing and application move here. |
| **P10 Lock and compile** | Inputs: patched `StoryboardAllocationV1`, `UsableInventoryV2`, terminal gap ledger, `NarrationAlignmentV1`, audio plans, render capabilities, delivery profile. Outputs: `StoryboardLockV2`, `RenderGraphV2`, `MixPlanV1`, `AssetClosureV1`, compiled data, geometry, and render inputs. | Deterministic compiler. It validates every foreign key, timing range, MIME, rights receipt, treatment capability, and 3D renderer dependency. | Unit: chapter and render-graph node. A bad reference returns to its owning allocation or gap producer. Hand edits to generated data are prohibited. | Reuses and hardens S22. S23’s composition generation becomes part of this compiler. |
| **P11 Render chapters and inspect** | Inputs: `RenderGraphV2`, locked assets, narration, mix plan, HyperFrames options, renderer/tool snapshot. Outputs: chapter MP4s, `ChapterRenderManifestV1`, structural QA, semantic frame observations, and chapter verdicts. | Chapters, shots, HyperFrames blocks, and independent checks run concurrently. HyperFrames and ffmpeg remain the current render providers. Gemini performs bounded visual observation; Astra handles complex verdicts where needed. | Unit: render node or chapter. Retry only failed nodes. A render or QA failure invalidates dependent nodes and the affected chapter, not the entire episode. | Merges S23-S25 and the chapter portion of S27. |
| **P12 Assemble, final QA, and verify delivery** | Inputs: passing chapter manifests, locked graph, mix plan, delivery profile, QA results. Outputs: final 1080p MP4, 1440p upload master, `FinalQaV1`, `DeliveryVerificationV2`, audio metrics, standards audit, YouTube metadata, thumbnails, and chapter manifest. | ffmpeg/ffprobe and deterministic delivery checks run concurrently with packaging where dependencies permit. Final watch-through uses post-concat pixels. | Unit: final artifact or QA assertion. Any failed final check blocks delivery; repair invalidates only affected downstream artifacts. | Merges S26-S28. Reuses final-media checks in `build/tools/audit_final_media.mjs`. |
| **P13 Finalize and close** | Inputs: current delivery verification, all manifests, retained evidence policy. Outputs: `DeliveryCompleteV1`, `ProjectCloseV1`, retained artifact index, and cleanup receipt. | Deterministic filesystem/hash work. | Unit: artifact retention group. Cleanup occurs only after the delivery receipt is valid. | Merges S29-S30. |

For Hoover Dam, P00–P03 should validate the retained S01-S08 evidence. P01 must reuse the retained script, and P02 must reuse the retained voice-over and transcript where their hashes match. Only missing or invalid alignment work should run before P04.

## B. Context-aware requirement model

`VisualRequirementV1` should contain:

```json
{
  "requirementId": "req-...",
  "chapterId": "ch-...",
  "beatId": "beat-...",
  "sourceSpan": {
    "claimIds": ["claim-..."],
    "wordIds": ["w-101", "w-102"],
    "phonemeStart": 8800,
    "phonemeEnd": 14300
  },
  "entity": {
    "entityId": "entity-workers-hoover-1930s",
    "label": "construction workers",
    "type": "people",
    "aliases": ["laborers"],
    "era": {"from": 1931, "to": 1936},
    "place": {
      "name": "Hoover Dam construction site",
      "country": "US",
      "coordinates": null
    },
    "actions": ["excavate", "pour concrete"],
    "state": ["construction phase"]
  },
  "claimContext": {
    "claimIds": ["claim-diversion-tunnels"],
    "evidenceRole": "illustration",
    "mustShow": ["workers performing dam construction"],
    "mustAvoid": [
      "office workers",
      "modern construction equipment",
      "unrelated dam"
    ]
  },
  "visualIntent": "show scale and working conditions",
  "allowedKinds": [
    "archival-photo",
    "archival-video",
    "still-motion",
    "model3d",
    "designed-scene"
  ],
  "allowedTreatments": [
    "still-motion",
    "object-3d",
    "camera-rig-depth-stack"
  ],
  "requiredEvidence": false,
  "priority": "high",
  "minimumCoverageMs": 4200,
  "substitutions": [
    "period construction still",
    "validated 3D reconstruction"
  ],
  "rightsPolicy": "commercial-editorial-cleared",
  "technicalConstraints": {
    "minimumWidth": 1920,
    "minimumDurationMs": 4200
  }
}
```

Derivation is:

1. P01 creates explicit claims, entities, aliases, dates, places, actions, and negative context in the script package.
2. P02 binds the narrative unit to exact word and phoneme ranges.
3. P03 expands each narrative unit into one or more requirements using those structured fields.
4. Astra resolves ambiguity only by selecting from known script evidence and registered context options.
5. The validator rejects a requirement lacking an entity, source span, context, or negative context where ambiguity is possible.

The system must reject a requirement such as `{ "keyword": "workers" }`. The Hoover requirement must carry the period, place, action, and exclusions. Keyword search can be one provider-query input, but it cannot be the semantic requirement.

## C. Provider query strategy

The query builder contract is:

```text
buildQuery(
  providerContract,
  requirement,
  providerCapability,
  wideningLevel,
  pageCursor
) -> QueryVariantV1
```

`QueryVariantV1` contains:

- `providerId`
- `requirementId`
- `variantId`
- `endpoint`
- structured `params`
- `queryText`, if the provider uses free text
- provider-specific filters
- `mediaKinds`
- `rightsFilters`
- `era/place/date filters`
- `pageSize`
- `cursor`
- `effectiveMaxQueryChars`
- `contractHash`

The provider contract must contain `documentedMaxQueryChars`, supported filters, accepted media kinds, pagination style, rights filter syntax, and query serialization. The effective limit is:

```text
min(documentedMaxQueryChars, engineSafetyCap)
```

If the documented limit is missing, the provider cannot enter production routing until its adapter and live probe establish it. The inventory explicitly says several query details are currently only known in adapter code, so this is a required contract migration.

Initial engine safety caps are:

| Provider group | Providers | Query policy |
|---|---|---|
| Archival and institutional search | wikimedia, commons-agency, loc, europeana, smithsonian, internet-archive, dpla, nara, noaa-photo, usgs, nasa, nasa-svs | 3–8 intentional terms, maximum 96 characters, structured date/place/rights filters where supported |
| Contemporary stock | pexels, pixabay, unsplash | 2–5 terms, maximum 80 characters; media kind and orientation remain structured filters |
| 3D catalogs | polyhaven | 1–3 canonical nouns, maximum 48 characters; resolve selected slugs through `/info/{id}` and `/files/{id}` |
| 3D repository | nasa-3d | path/category terms, maximum 64 characters; select only manifest-listed model files |
| Audio | openverse, freesound | 2–4 terms, maximum 80 characters; duration, pitch, brightness, license, and format are structured filters |
| Maps and terrain | usgs-3dep | no general text query; use coordinates, geometry, requested resolution, and product filters |
| Logos | logo-dev, brandfetch | exact verified domain or brand identifier, maximum 253 characters |
| Video and GIF | youtube, klipy | 2–5 terms, maximum 80 characters, with duration and policy filters |
| Generated media | configured generated-image route | no provider search; receives a gap-bound prompt only after P08 authorizes generation |

Routing is requirement-driven:

| Requirement type | Preferred provider set |
|---|---|
| 1930s construction photograph | loc, nara, commons-agency, wikimedia, dpla, internet-archive, smithsonian, noaa-photo |
| Archival film | internet-archive, loc, nara, nasa-svs, youtube only under its explicit transformative-use policy |
| Modern construction b-roll | pexels, pixabay, unsplash |
| Map or terrain | usgs, usgs-3dep, noaa-photo, loc, nasa, nasa-svs, wikimedia |
| 3D model or reconstruction source | polyhaven, nasa-3d, smithsonian model records |
| Chart/data | authoritative source records such as usgs, nara, loc, NASA, DPLA, plus deterministic chart templates |
| Music | owned library, openverse, qualified free music sources |
| SFX/ambience | owned SFX library, freesound, openverse |
| HyperFrames/motion | registered local HyperFrames blocks and channel capability registry |
| Brand asset | logo-dev, brandfetch, exact official-domain review |
| Generated residual | only an enabled free route after P08; never for evidence or action proof |

Variants are generated in this order:

1. Exact entity plus place plus era.
2. Entity plus era plus action.
3. Entity plus place plus action.
4. Entity plus era.
5. A controlled synonym from `entityAliases`.

Widening may remove one low-priority constraint per round. It must preserve the entity, place where essential, time period where evidence requires it, and every negative-context exclusion. Finished variants are content-addressed and never rerun.

## D. Provider contract layer

Every adapter must produce:

```text
CandidateV2 {
  candidateId,
  contentHash,
  providerId,
  providerRecordId,
  requirementIds[],
  kind,
  sourcePageUrl,
  directMediaUrl,
  mediaType,
  mime,
  bytes,
  width,
  height,
  durationMs,
  frameRate,
  codec,
  colorSpace,
  audioChannels,
  license,
  rightsUri,
  rightsEvidence,
  creator,
  credit,
  retrievedAt,
  queryVariantId,
  rawResponseHash,
  normalizedFromSchemaVersion
}
```

The normalizer must distinguish:

- `ABSENT`: provider did not return the field.
- `UNKNOWN`: the field exists conceptually but cannot be established.
- `NOT_APPLICABLE`: the field does not apply to the media kind.
- `INVALID`: the provider returned malformed data.
- `VALUE`: a validated value.

`UNKNOWN` rights, MIME, direct media URL, or technical fields never become publishable values. A malformed item becomes a typed `PROVIDER_SHAPE_ERROR` record and is quarantined. It does not disappear into an empty result.

The contract layer should be generated from the existing entries in `build/config/provider_contracts.json` and the adapter implementations in `build/tools/lib/provider_clients.mjs` and `build/tools/lib/providers/archival_sources.mjs`.

Required live-probe coverage is:

- `wikimedia`: `query.search[]`, `query.pages[].imageinfo[]`, direct URL, rights metadata.
- `commons-agency`: agency template evidence and Commons file URL.
- `loc`: `results[]`, pagination, `image_url`, rights statement.
- `europeana`: `items[]`, cursor, `edmIsShownBy`, open reusability.
- `smithsonian`: `response.rows[]`, online media, CC0 handling.
- `internet-archive`: `response.docs[]`, `metadata.files[]`, resolvable download path.
- `dpla`: `docs[]`, `mediaMaster[]`, rights URI and provenance.
- `nara`: both documented hit paths, digital objects, ARC ID and rights fields.
- `noaa-photo`: item direct image URL and record page.
- `usgs`: catalog item and multimedia link.
- `usgs-3dep`: geodata artifact or DEM record, resolution and datum fields.
- `trove`: disabled route must return `INELIGIBLE_UNQUALIFIED`; it is retained and not dispatched.
- `openverse`: image/audio result, license, original URL, landing page.
- `freesound`: result license, preview URL, descriptors, and explicit original-download behavior.
- `nasa`: search item, asset manifest, selected real derivative.
- `nasa-svs`: search result, item detail, media group, frame-sequence handling.
- `nasa-3d`: Git tree, model file manifest, raw file URL, provenance.
- `polyhaven`: search slug, `/info`, `/files`, CC0 record, GLB/glTF URL.
- `pexels`: photo/video result and direct media URL.
- `pixabay`: `hits[]`, selected image/video URL and license provenance.
- `unsplash`: result URLs, photographer, attribution, download trigger.
- `logo-dev`: verified-domain match and `fallback=404`.
- `brandfetch`: exact domain and selected logo format.
- `klipy`: selected `media_formats` URL and attribution.
- `youtube`: yt-dlp search entry, duration, detail metadata, and policy evidence.
- `fixture-local`: reserved synthetic manifest only; rights must remain `synthetic-fixture-no-rights`.
- Disabled or unknown routes such as `gpt-image-2-codex`, `ai33`, `deepseek`, and `alibaba` must have explicit `INELIGIBLE` states. They remain in the registry.

The inventory recorded zero new live requests. Therefore these probes must be a qualification task, using free endpoints and small responses only. A probe failure blocks only that provider, unless it leaves a required media kind without a route.

## E. Inventory and allocation

Candidate checking has four independent branches:

1. **Rights and provenance:** verify the provider’s item rights field, source page, license URI, attribution, restrictions, and any provider-specific rule. NARA provenance is not automatically public domain; NASA records require item-level review; Poly Haven must retain the CC0 record.
2. **Technical quality:** resolve the real media URL, then use ffprobe or equivalent checks for MIME, bytes, duration, dimensions, codec, frame rate, color, and audio. Search thumbnails remain review-only.
3. **Context relevance:** deterministic metadata narrows candidates. Gemini observes supplied media. Astra makes difficult semantic decisions against the full requirement context, including era, place, action, and negative context.
4. **Capability compatibility:** verify that the channel can execute the proposed treatment, including map, 3D, HyperFrames, chart, and generated-media dependencies.

The inventory summary sent to P07 contains only validated records. For every requirement it reports:

- usable candidate IDs by kind;
- provider and provenance;
- rights status;
- technical status;
- relevance and confidence;
- usable duration and coverage;
- executable treatments;
- source and asset hashes;
- unresolved or blocked alternatives.

A beat does not receive a fake reservation such as “three footage slots.” It receives a real allocation such as:

```text
beat-14
  candidateId: loc-1934-dam-workers-778
  kind: archival-photo
  treatmentId: still-motion
  time: 00:08:12.400–00:08:17.100
```

If a beat is thin, P08 creates a gap containing the original requirement, failed variants, providers tried, rejection reasons, and allowable widening. It then searches only the affected requirement frontier. Widening never restarts the episode-wide search.

For Hoover Dam, P04 must query archival workers using the period and construction context, contemporary b-roll separately, maps and terrain separately, and Poly Haven/NASA 3D separately. The current W258 condition that S09 planned zero 3D slots must be eliminated at P03/P04: the profile can require discovery of 3D assets even if the final allocation later chooses footage or a still-motion treatment.

## F. Concurrency DAG and timing

```text
P00 Bind/qualify
  ├── provider probes ───────────────┐
  ├── owned-library indexing         │
  ├── renderer/template checks       │
  └── capability snapshot            │
                                     │
P01 Script/evidence ──> P02 Narration + word/phoneme alignment
                              │
                              v
                    P03 Contextual requirements
                              │
               ┌──────────────┴────────────────┐
               v                               v
       P04 Visual/data/3D discovery       P04 Audio discovery
               │                               │
               v                               v
       P05 Candidate validation          P05 Audio validation
               └──────────────┬────────────────┘
                              v
                    P06 Real inventory summary
                              │
                              v
                    P07 Real beat allocation
                              │
                              v
                    P08 Targeted gap resolution
                              │
               ┌──────────────┴────────────────┐
               v                               v
       P09 Final music/SFX cues          P10 Lock and compile
                                               │
                                               v
                               P11 Chapter render and QA
                                  ├── chapter 1
                                  ├── chapter 2
                                  └── chapter N
                                               │
                                               v
                              P12 Assemble/final QA/delivery
                                               │
                                               v
                                      P13 Close
```

Provider pages, candidate checks, beat allocations, audio cues, render nodes, and QA assertions are the streaming units. No stage waits for unrelated units.

The approved target architecture estimates, from approved script through delivery:

- narration and sufficient inventory: 10–25 minutes;
- allocation and compile: 3–8 minutes;
- gap resolution: 0–20 minutes;
- parallel render and QA: 8–25 minutes;
- assembly and delivery: 5–15 minutes;
- total: **26–93 minutes**, excluding provider cooldowns and bespoke work.

That is the expected planning envelope for a 20–25 minute episode. It is not a measured guarantee. The current evidence is worse on the sourcing path: W249 models a 36–40 minute rerun for S12 alone, with 14,112 jobs and heavy duplication. The current inventory also reports a 30–55 minute shipping path, but it lacks complete S16-S30 timing, so a precise end-to-end comparison is not defensible yet. The first Hoover qualification run must record actual per-provider, per-chapter, and render timings.

## G. Enforcement

The following become executable checks:

- Every stage input and output validates against a versioned JSON schema.
- Every artifact has a content hash, producer stage, schema version, run ID, and source hashes.
- Every reference to a candidate or treatment must resolve to an inventory or capability record.
- `P03` rejects keyword-only requirements and requires entity, era/date, place, action, claim/source span, and negative context where applicable.
- No timing-dependent stage can run without `NarrationAlignmentV1`, including phoneme timing.
- P07 cannot run before `InventoryGateV1`.
- P07 cannot allocate pending, rejected, proxy-only, rights-unknown, or technically invalid candidates.
- Every provider query must be emitted through its provider-specific builder.
- Query builders enforce provider limits and forbid the same long string being sent to unrelated providers.
- Query widening must preserve protected context and must not repeat completed query variants.
- Empty normalization is a provider failure, never successful coverage.
- Unknown rights are never publishable.
- Search thumbnails cannot be rendered as final media.
- Models may return only schema-defined IDs, enum values, and options supplied in their prompt.
- Astra cannot invent candidate IDs, providers, treatments, claims, or context.
- Opus routes exist only for script authoring/revision and orchestration. Existing Opus routes for media plans, music, SFX, storyboard, and final creative decisions must be removed or reassigned.
- Luna has no decision route. It may not author allocations, treatments, queries, relevance verdicts, or gap decisions.
- Provider fallback is allowed only when the explicit route policy lists that provider/model and the fallback emits a new typed provenance record.
- Every work unit has an idempotency key and checkpoint.
- A crash-resume test must prove that completed query pages, candidate checks, allocations, and render nodes are not repeated.
- S29’s completion equivalent must require both final QA and delivery verification, addressing the target architecture’s warning about the old S29 dependency.
- 3D allocation requires both `model3d` inventory and an enabled executable 3D treatment. The current `object-3d: false` state must not be bypassed.

## H. Implementation plan

These are lane-sized units, each intended to take one to three hours.

| Order | Work unit | Dependencies | Parallel lane |
|---:|---|---|---|
| 1 | Add `RunConfigV1`, artifact manifest, content-addressed work-unit key, and common error schemas. | None | Contracts |
| 2 | Add `NarrationAlignmentV1`, including phoneme fields, validator, and retained-artifact adapter. | 1 | Contracts/audio |
| 3 | Add the alignment gate and move script-before-alignment ordering into the execution map. | 1–2 | Execution |
| 4 | Convert S06 outputs into `ScriptPackageV2` without changing retained script content. | 1 | Editorial |
| 5 | Add structured entity, claim, era, place, action, negative-context fields and the no-keyword-only test. | 4 | Editorial |
| 6 | Add `VisualRequirementV1` derivation from script spans and alignment ranges. | 2, 4, 5 | Editorial |
| 7 | Extend provider contracts with query limits, filter maps, response paths, rights paths, MIME/media fields, and error classes. | 1 | Provider |
| 8 | Implement provider-specific query builders and the routing matrix for every retained provider. | 6–7 | Provider |
| 9 | Replace S12 batch orchestration with page/candidate checkpoints and canonical query keys. | 1, 7–8 | Execution |
| 10 | Normalize every adapter into `CandidateV2`; quarantine malformed and unknown-field records. | 7 | Provider |
| 11 | Add rights, technical, relevance, and capability check workers with per-candidate checkpoints. | 10 | Inventory |
| 12 | Add the real inventory summary and coverage gate. | 11 | Inventory/editorial |
| 13 | Add Astra allocation schema, ID-only prompt options, per-beat streaming, and allocation validators. | 2, 6, 12 | Editorial |
| 14 | Add bounded widening and gap-resolution receipts. | 8, 12, 13 | Execution/editorial |
| 15 | Split music/SFX discovery from final cue placement and remove their S18 global dependency. | 2, 9, 13 | Audio |
| 16 | Add the 3D capability contract, Poly Haven/NASA 3D inventory route, and an executable `object-3d` or approved 3D cutaway treatment. | 7, 10 | Capability/render |
| 17 | Merge lock/compile and render-input generation around `RenderGraphV2`. | 13–16 | Render |
| 18 | Add chapter-level render, QA, invalidation, and retry frontiers. | 17 | Render |
| 19 | Merge final QA, delivery verification, run-summary routing, finalization, and close with typed gates. | 18 | Delivery |
| 20 | Add crash-resume, malformed provider, missing-rights, unavailable-provider, context-disambiguation, no-fabricated-ID, and 3D reachability tests. | 1–19 | Acceptance |

Existing code to reuse:

- `build/tools/lib/stage_input_fingerprint.mjs` for the starting identity model, extended to artifact/work-unit identity.
- `build/tools/lib/autopilot_supervisor.mjs` for persisted dispatch and recovery, replacing large mutable stage payloads with indexed artifact references.
- `build/tools/lib/provider_clients.mjs` and `build/tools/lib/providers/archival_sources.mjs` for adapter transport and provider-specific parsing.
- `build/config/provider_contracts.json` as the source for the contract migration.
- Existing S15 rights/review policy and S22 aggregate validation as logic to harden and relocate.
- Existing ffmpeg/ffprobe delivery validation and HyperFrames wrapper.
- Existing `build/config/llm_routing.json` only after removing non-script Opus routes and all Luna decision routes.

The qualification run before restarting Hoover is:

1. Run schema and contract tests against `fixture-local`; confirm synthetic rights never pass.
2. Run provider live probes with one small request per enabled provider and no paid route.
3. Run the context test: “workers” with 1930s Hoover construction context must exclude office-worker candidates.
4. Run the 3D reachability test: a profile requiring 3D must produce Poly Haven/NASA 3D query variants and either a valid executable treatment or a typed capability block.
5. Run a crash during provider pagination; resume and verify no completed page is queried again.
6. Run malformed rights, missing MIME, invalid direct URL, empty normalized response, and provider timeout fixtures.
7. Run the complete synthetic pipeline through allocation and compile.
8. Validate retained Hoover script, narration, word alignment, phoneme alignment, and S01-S08 hashes.
9. Run one Hoover chapter through P04-P12 as a canary.
10. Run the full episode from the retained post-voice-over boundary and record actual wall-clock, provider, quota, render, and retry metrics.

## I. Risks and cuts

The largest risk is the missing phoneme proof. Current S05 writes word-derived segments, but the inventory does not identify a phoneme artifact or validator. If the retained episode cannot produce valid phoneme timing with a free qualified tool, the run must stop at P02 rather than silently treating word timing as phoneme timing.

The second risk is 3D execution. W258 establishes that the old planner never reached Poly Haven or NASA 3D because S09 planned zero slots. The capability inventory also marks `object-3d` disabled. The new planner will discover 3D assets, but Hoover cannot claim a 3D allocation until the render treatment is enabled and tested.

The other material risks are free-tier rate limits, ambiguous institutional rights, provider schema drift, Astra quota, and local render throughput. The current inventory records no fresh live probes, so provider timing and current response behavior remain uncertain.

If time becomes short, cut in this order:

1. Bespoke generated imagery, bespoke 3D modeling, YouTube excerpts, and optional animated SFX.
2. Extra query widening after the first bounded repair cycle.
3. Nonessential music generation; use silence or a validated owned/free track where policy permits.
4. Broad candidate counts after every requirement has one valid allocation or an explicit terminal gap.

Do not cut script-before-alignment, phoneme validation, provider-specific queries, all-kind discovery, rights/technical/relevance checks, real inventory, real beat allocations, content-addressed checkpoints, typed boundary validation, or final QA. Those are the acceptance conditions for this architecture.
