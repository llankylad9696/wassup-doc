# Synthetic fixture episode — status and the next decision

Written 2026-08-07. Companion to `AUTONOMY_REMEDIATION_BASELINE.md`.

## Why this exists

`npm run gen` cannot be used as a Phase 2 verification step. The accepted-episode reset deletes
every input `gen` needs (`data.mjs`, `snap_report.json`, `storyboard/final.json`,
`storyboard_compiled.json`, `media_geometry.json`, `history_manifest.json`, `media_plan.json`, the
transcript). Making it succeed means producing an episode end to end — paid transcription, paid
provider quota, paid model review, hours of wall clock. That cost is why the lower half of this
pipeline was only ever exercised by shipping an episode.

The fixture replaces the *paid* stages' outputs with generated ones and lets every local stage run
for real.

## What works now

`npm run fixture -- --spec build/fixtures/countdown_three.json [--force]` produces, for `EP900`:

| artifact | note |
|---|---|
| `videos/EP900/build/transcript/audio.json` | word-level, AssemblyAI-shaped |
| `scripts/EP900/beats.json` | generated from the same narration, so it cannot disagree |
| `assets/fixtures/EP900_audio.mp3` | real mp3 at the true duration |
| `assets/fixtures/EP900/*.{png,mp4}` | 7 assets, real dimensions, includes portrait |
| `.../history_manifest.json`, `.../media_review_ledger.json` | stamped synthetic |
| `build/fixtures/EP900_manifest.json` | index + the fixture's *intended* timings |

Stages verified against it, running for real:

- `media:plan:author` → 26 allocations, 52 rungs, 59.392s
- `media:plan` (validator) → PASS, exact coverage
- `test:blueprint` → PASS

## What it deliberately does NOT generate

No `snap_report`, storyboard, `data.mjs` or media geometry. Those are the artifacts under test.
Generating them would make the fixture assert its own conclusion.

## The safety design, and why it is shaped this way

`build/tools/lib/fixture_episode.mjs` (HARDCODED) is a guard, not a helper. The generator fabricates
media-review verdicts and rights evidence — what every provenance gate trusts. Unscoped it would be
a forgery tool.

1. Reserved episode range (the 900 series), refused elsewhere. Checked at every entry point.
2. Every artifact carries `SYNTHETIC_MARKER`.
3. `assertNotSyntheticInRealEpisode()` lets gates reject synthetic evidence in a real episode.

Range and marker are independent, so one mistake cannot defeat both. Licences record
`synthetic-fixture-no-rights`, never a real licence string: claiming CC0 would put a false claim
into the record.

**`media_review_ledger.json` is never written by the fixture.** It is a 13.8 MB durable
cross-episode record and is *not* in `reset_episode.mjs`'s clear list. Only episode-scoped
artifacts are in scope.

## Why a provider adapter instead of fabricated artifacts

`media_census` enforces the two-key chain: `candidates.json` (producerRunId) →
`review_attestation.json` (a *different* reviewerRunId) → cross-binding hashes. Writing those files
directly would have meant committing a working recipe for forging independent-review provenance.

Instead `fixture-local` feeds the real producer. `fetch_history_media` already accepts absolute
local paths in `downloadUrl` (library-reuse candidates use them), so the download path needed no
change. `verify_media_review.mjs` is **unmodified** and its checks apply to the fixture exactly as
to a real episode.

That choice caught a defect the fabrication route would have hidden: `verify_media_review` refuses
a batch where >90% of selections share a semantic score, as evidence of an inert rubric. The
hand-fabricated ledger gave all seven assets `semantic: 9` and would have been refused.

## THE OPEN DECISION — read this first when resuming

`npm run history:candidates` currently stops at:

    Error: current full media provider preflight stamp is required

Two facts shape the fix:

1. `preflight_media_sources.mjs:104` probes only providers with `enabled && required`.
   `fixture-local` is `required: false`, so it is never probed — but the stamp is still mandatory,
   and producing one live-probes the *real* providers (network + keys).
2. `build/media_plan.json` routes by **tier** (`owned-library`, `open-media-api`), not by provider
   id. `fixture-local`'s tier is `fixture`, so it would never be selected anyway.

**The trap to avoid:** giving `fixture-local` a real tier (e.g. `open-media-api`) makes it eligible
in *real* episodes, where its reserved-range guard throws. That converts a fixture safety check
into a hard crash in production runs. Do not do this.

**Recommended shape:** make provider selection fixture-aware in exactly one place — when
`isFixtureEpisode(episode)`, the candidate producer draws from `fixture-local` only, and preflight's
required set is the fixture provider alone. Both scoped on the HARDCODED `isFixtureEpisode`, so a
real episode's behaviour is provably unchanged. Preflight's purpose ("prove every provider you are
about to use works right now") is still honoured: probing the local adapter genuinely verifies the
only provider the run will use.

This needs care rather than speed — it touches the gate that decides whether sourcing may begin.

## RESOLVED: the open decision above

Provider selection and preflight are now scoped to the fixture adapter for reserved episodes only,
keyed on the HARDCODED `isFixtureEpisode`. Commit `57796fa`. The full chain now runs offline:
preflight -> providers -> media plan -> candidates -> shortlist -> strips.

## Frozen media corpus (2026-08-07)

`build/fixtures/fetch_corpus.mjs` bootstraps a committed corpus of **real** Pexels media into
`assets/fixtures/corpus/` — 19 assets, 10.1 MB, ceiling 25 MB. Video is trimmed to 10s at 1280px
long edge, which is what keeps it committable without dropping resolution (resolution exercises
geometry; full clip length exercises nothing). 10s is deliberate: shorter clips than a beat window
would trip `audit_all.mjs` LOOP VISIBILITY findings that are fixture artifacts, not real defects.

`index.json` carries `contentHash` per asset and re-verifies on every run, hard-failing on drift
rather than silently refetching — a corpus that repairs itself cannot prove it is frozen.

`corpusTier: "core"` exists so a future `extended` tier can hold richer media outside git under the
same `contentHash` identity. Not implemented; the field prevents a later migration. This matters
because the regression corpus is meant to GROW — every production defect becomes a permanent
fixture — and unbounded growth inside git would eventually make the repo unusable.

**`.gitignore` subtlety:** the parent pattern must be `assets/fixtures/*`, not `assets/fixtures/`.
Git never descends into an excluded directory, so the `!assets/fixtures/corpus/` negation silently
does nothing under the directory form. It was written the wrong way first.

### Synthetic scenario, real media — keep these separate

The episode marker and an asset's rights are different things and must not be collapsed:

    fixtureScenario   synthetic
    fixtureNarrative  synthetic
    fixtureClaims     synthetic
    fixtureMedia      real-reviewed   <- carries TRUTHFUL provider/source/licence/hash evidence
    fixtureNetwork    none after bootstrap

`SYNTHETIC_MARKER` stays exactly what it is — a statement that the *episode* is fabricated. It must
NOT be repurposed as a rights status. Real Pexels media gets its real licence recorded; the marker
does not overwrite it. Designing it this way lets future asset classes coexist without overloading
one marker: real-reviewed, generated, document, archive, vertical, deliberately-corrupt,
near-duplicate.

## Phase 3 autonomy blocker: `build/data.mjs` has no producer

Verified 2026-08-07 by searching every writer in `build/tools/`: **nothing writes `build/data.mjs`.**
`compile_storyboard.mjs:38-45` only validates it (duration match, `LOCKED_MEDIA_PATHS[]` length and
order against the storyboard). It is hand-authored by an agent, every episode.

That makes it a hard blocker for unattended production, and it is recorded here rather than worked
around: the fixture must NOT author a special fixture-only `data.mjs`, because doing so would hide
the gap behind a green fixture run and prove nothing about autonomy. Either a deterministic producer
is built in Phase 3 and the fixture exercises it, or the pipeline is not autonomous and the run
summary should say so.

## Traps already hit, recorded so they are not re-hit

- **Provider search cache masked a fix.** `searchProvider` caches by (provider, query, options) with
  a TTL and knows nothing about regeneration. The missing-`subject` ranking defect looked unfixed
  after being fixed, because every probe answered from cache. The generator now clears its own
  `fixture-local-*` cache entries on regeneration.
- **A manifest without `subject` collapses ranking to alphabetical**, handing every beat the same
  candidate list — which is precisely the inert-review condition the verifier refuses.
- **Registering a provider requires a contract and a docs-audit entry.** Both gates fired; both are
  now written.
- **Declaring an episode with no media plan turns `test:blueprint` red.** That is the check
  correctly reporting reset state, not a defect.
