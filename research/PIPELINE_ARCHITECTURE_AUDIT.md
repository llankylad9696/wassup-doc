# Pipeline architecture audit

Date: 2026-07-18  
Scope: parent TQP pipeline diagnosis plus Grocery Verdict child-workspace redesign.

## Executive diagnosis

The prior EP021 effort was not blocked by rendering performance. It had re-entered a
new schema-v3 sourcing chain after earlier renders were rejected, and the strict chain
had not yet passed `apply-selections` and `media:census`. Rendering was downstream of
several unmet evidence and storyboard gates.

The four-day delay combined real session mistakes with structural amplification:
weak candidate relevance admitted the wrong assets, while whole-batch hashes and
attestations made one correction invalidate review work that was unrelated to it.

Grocery Verdict is now a clean child project. No EP021 episode assets or stage state
remain in this workspace. The parent repository was inspected but not reset because it
is outside the Grocery Verdict writable scope and contains independent in-flight work.

## Exact prior stage trace

The inspected parent status showed:

`media:preflight -> media:plan -> media:library -> media:library-review ->`
`history candidates -> history strips/previews -> history:review ->`
`apply-selections [active] -> media:census -> storyboard draft ->`
`storyboard factual revision -> storyboard visual revision -> independent review ->`
`lock -> compile -> gen -> audit -> user run_episode render/concat`

The active checkpoint was historical-media `--apply-selections`. Therefore the strict
chain had not reached census, storyboard lock, generation, audit, or the guarded
assembly handoff. Earlier MP4s existed but were already known to be defective and were
not evidence that the current chain had reached render.

## Root cause of repeated irrelevant croissant selection

The recurring `pixabay:1261` result was not a random provider failure.

1. Provider relevance used substring matching and accepted any one shared query term.
2. A query containing `bread` treated a croissant tagged with `bread` as relevant even
   when the required subject was baking soda.
3. Candidate balancing round-robined provider/query-role encounter order and sorted
   warning status only; it did not rank topical coverage before diversity.
4. Query validation failed to reject internal workflow tokens when they appeared in
   variants such as `item14` without an underscore or hyphen.
5. No cross-allocation reuse rule stopped one candidate being selected repeatedly.
6. Numeric/length validation of reviewer scorecards did not prove the scores were true.

This is fixed in the Grocery Verdict child implementation by exact-token term
normalization, multi-term coverage, required-intent overlap, internal-token rejection,
topical ranking before provider diversity, and one selected candidate per allocation.
A regression test recreates the croissant case.

## Structural rework amplifiers

These remain architectural improvement targets in the inherited engine:

- Candidate regeneration deletes the whole shortlist, selections, misses, and review
  attestation even when one allocation changed.
- Review attestation binds entire candidates and selections files by SHA-256.
- Census repeats whole-file hash coupling.
- The incremental candidate/download cache saves network and ffmpeg work, but does not
  make human/agent review attestation allocation-scoped.
- A candidate run that exhausts retries still discards successful partial provider
  work from that run.

Conclusion: the fragility is partly structural. The session's bad queries and picks
triggered the problem, but whole-batch invalidation multiplied the cost.

## Gate-tier and correctness findings

### Human-review required

- `build/tools/production_mode.mjs` is HARDCODED and accepts only `EP###`, while the
  documentary assembly/final path accepts `DOC###`. Grocery Verdict cannot honestly
  claim a complete guarded run until this identifier contract is unified.
- `build/approved_designed_assets.json` appears in the AUTO list although doctrine
  declares it USER-ONLY/HARDCODED. Moving a file between tiers changes the HARDCODED
  integrity mechanism and must be reviewed by the user.

Neither file was modified.

### AUTO-tier or non-gate fixes completed

- Candidate query hygiene and relevance ranking.
- Provider-result caching and right-sized rendition selection.
- Selection uniqueness.
- Grocery-specific storyboard timing, ranked payoff, re-hooks, safe-pick window, and
  final shelf-rule validation.
- Generated-image minimum aligned to the documented 1600-pixel floor instead of
  requiring native 4K for every generic generated still.

### Additional audit item

`build/tools/run_documentary.mjs` should be explicitly classified and pinned if it can
spawn or authorize final assembly. An unclassified orchestrator is a provenance gap;
classification itself should be reviewed against the integrity doctrine.

## Prioritized changes by time-to-first-render

| Priority | Change | Status | Expected effect |
|---|---|---|---|
| P0 | Reject internal/weak queries and rank by topical coverage | Implemented | Prevents large bad batches |
| P0 | Enforce candidate uniqueness across allocations | Implemented | Stops repeated filler |
| P0 | Unify `EP###`/`DOC###` production-mode contract | Human approval required | Removes hard end-to-end blocker |
| P1 | Allocation-scoped review attestations and census hashes | Designed, not yet migrated | One pick fix re-reviews one allocation |
| P1 | Persist partial candidate progress after hard provider failure | Pending | Avoids losing successful API calls |
| P1 | Low-resolution spot render immediately after storyboard lock | Planned | Catches visual defects before full audit/render |
| P2 | Explicitly classify/pin documentary orchestrator | Human review | Closes integrity ambiguity |
| P2 | Calibrate cadence from the first three published retention curves | Planned | Replaces competitor priors with channel evidence |

## Proposed allocation-scoped attestation contract

Each allocation should carry:

- normalized allocation hash;
- candidate-record hash;
- selected candidate ID and artifact hash;
- reviewer identity and stage ID;
- review time and substantive verdict;
- dependency list for uniqueness conflicts.

The file may still have a manifest hash, but apply/census should validate each
allocation independently. Changing one selection invalidates only that allocation and
any allocation selecting the same candidate—not the whole episode.

## Verification performed

- Node syntax checks for changed JavaScript.
- JSON parsing for changed configuration.
- architecture regression suite;
- provider contract suite;
- dedicated grocery sourcing regression for internal-token rejection and the
  one-term croissant false-positive.

All passed after the implementation changes.

## Final implementation status

The user approved the HARDCODED repair and EP standardization. The active workspace
now uses only the mature EP assembly path; the unreferenced DOC-only documentary
orchestrator and its private evidence/render/concat helpers were removed. The trust
boundary, package routes, schemas, intake, final acceptance, and reset are EP-only.

The originally proposed allocation-scoped attestation redesign remains a future
performance improvement; it is not falsely claimed as complete. Existing whole-batch
attestations remain strict, while candidate/strip caching and unchanged-allocation
reuse reduce most retry cost. The residual hard-failed-batch partial-progress gap is
still documented in `AGENTS.md`.
