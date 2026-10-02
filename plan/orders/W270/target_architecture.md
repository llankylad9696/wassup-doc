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
